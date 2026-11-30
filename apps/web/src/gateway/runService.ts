// 真实链路驱动（C 网关）：create_run → 轮询 get_run → 完整 Result。
// 顺序（真人 2026-11-28 要求）：
//   1) 拿到 result 先 ajv 校验，通过才交给 UI 更新任务表/指标/曲线/研究抽屉；
//   2) scene_id 或 revision 对不上 → 丢弃，不覆盖当前场景；
//   3) 校验失败 → 保留旧结果，状态条 validation_error，不白屏（保留原文展示回执）。
import type { Scene, Result, Run, Artifact } from '../contracts/types';
import type { ContractCheck } from '../contracts/fixtures';
import { checkObject } from '../contracts/fixtures';
import { gatewayCreateRun, gatewayGetRun, GatewayError } from './client';
import type { RunResponse } from './client';

export interface RemoteRunOptions {
  scene: Scene;
  requestId: string;
  signal: AbortSignal;
  pollIntervalMs?: number;
  timeoutMs?: number;
  /** 演示用：故意破坏 Result 以验证「校验失败保留旧结果」路径（研究抽屉的演示开关）。 */
  simulateBadResult?: boolean;
  onProgress: (run: Run) => void;
  onCompleted: (run: Run, result: Result, artifact: Artifact, checks: ContractCheck[]) => void;
  onMismatch: (run: Run, detail: string) => void;
  onFailed: (run: Run) => void;
}

const ERROR_HINT: Record<string, string> = {
  validation_error: '云端结果未通过契约校验，旧结果已保留。',
  stale_revision: '场景版本已过期，请刷新场景后重新发起。',
  run_not_found: '任务不存在，已清理本地任务状态。',
  rate_limited: '体验次数已用完（该会话 5 次 / 全局 30 次，2026-11-30 18:00 起生效），请稍后再试。',
  quota_exceeded: '云端额度已熔断，暂不可用。',
  cloud_error: '云端执行失败，旧结果已保留，可重试。',
  internal: '网关内部错误，请稍后重试。',
  invalid_session: '网关未通过会话校验，请稍后重试。',
  invalid_aoi: '分析范围不是合法 GeoJSON Polygon。',
  invalid_action: '端点 action 参数有误。',
  circuit_open: '云端熔断中，暂不可用。',
  missing_pat: '服务端凭据缺失——请联系 C。',
  invalid_cloud_response: 'Cloud Agents 返回异常，旧结果已保留。',
  agent_failed: '云端 Agent 执行失败，旧结果已保留。',
  scene_mismatch: '云端结果的 scene/revision 与当前场景不一致，已丢弃。',
  network: '无法连接云端网关（网络或部署不可达）。',
  bad_response: '网关返回格式异常。',
  timeout: '轮询超时，任务可能仍在后台执行。',
};

function failRun(base: Run, code: string, message?: string): Run {
  return {
    ...base,
    status: 'failed',
    ended_at: base.ended_at ?? new Date().toISOString(),
    error: { code, message: message ?? ERROR_HINT[code] ?? '云端调用失败。' },
  };
}

function toRun(base: Run, r: RunResponse, requestId: string): Run {
  const known = ['queued', 'fetching', 'computing', 'validating', 'completed', 'failed', 'cancelled'];
  return {
    ...base,
    run_id: r.run_id,
    request_id: requestId,
    status: (known.includes(r.status) ? r.status : 'computing') as Run['status'],
    started_at: r.started_at,
    ended_at: r.ended_at,
    execution_environment: r.execution_environment ?? base.execution_environment,
    error: r.error ?? null,
    missing_reasons: r.missing_reasons,
    data_kind: 'synthetic',
  };
}

// 归一化：完整 Result 直接接受；旧回执（含 text 的字符串 JSON）尝试解析；都不行返回 null。
function normalizeResult(raw: unknown): Result | null {
  if (raw === null || raw === undefined) return null;
  let candidate: unknown = raw;
  if (typeof candidate === 'string') {
    try {
      candidate = JSON.parse(candidate);
    } catch {
      return null;
    }
  }
  if (candidate && typeof candidate === 'object') {
    const obj = candidate as Record<string, unknown>;
    if (obj.input_summary && obj.preparation_tasks && obj.result_id) return candidate as Result;
    // 旧回执 {result_id, text}：text 里可能再包一层 Result JSON
    if (typeof obj.text === 'string') {
      try {
        const inner = JSON.parse(obj.text);
        if (inner && inner.input_summary && inner.preparation_tasks && inner.result_id) return inner as Result;
      } catch {
        return null;
      }
    }
  }
  return null;
}

// Run 校验：真实网关的 Cloud Agents 不提供事件时间戳（started_at/ended_at 恒 null + missing_reasons），
// 与契约「completed 必须有时间」冲突。此处按如实口径校验：除时间条件外全走 schema；
// 时间 null 时要求 missing_reasons 明确给出原因，否则判失败（不伪造时间）。
function checkRunLenient(run: Run): ContractCheck {
  const strict = checkObject('run', { ...run, started_at: run.started_at ?? '1970-01-01T00:00:00Z', ended_at: run.ended_at ?? '1970-01-01T00:00:00Z' }, 'temp');
  if (!strict.ok) return { name: 'Run', ok: false, detail: strict.detail };
  const miss = run.missing_reasons ?? {};
  const problems: string[] = [];
  if (run.status === 'completed') {
    if (run.started_at === null && !miss.started_at) problems.push('started_at 为 null 但缺少原因');
    if (run.ended_at === null && !miss.ended_at) problems.push('ended_at 为 null 但缺少原因');
  }
  return problems.length === 0
    ? { name: 'Run（completed，网关时间戳缺失已注明）', ok: true, detail: '通过 schema（时间条件按 missing_reasons 特例）' }
    : { name: 'Run', ok: false, detail: problems.join('；') };
}

// artifact 不内嵌；且网关暂未实现 get_artifact 端点，因此不给可点击地址，只保留受控引用说明，
// 避免用户点出 invalid_action。字节/摘要/有效期如实标缺失。
function artifactRefFrom(result: Result, run: Run): Artifact {
  return {
    artifact_id: result.schedule.artifact_ref.artifact_id,
    purpose: 'preparation_schedule',
    format: 'application/json',
    controlled_read_url: '',
    byte_count: null,
    checksum: { algorithm: 'sha256', value: null },
    source_run_id: run.run_id,
    valid_until: null,
    missing_reasons: {
      byte_count: '网关不内嵌 artifact；受控文件未实现，无字节数。',
      checksum_value: '受控文件未实现，未计算校验摘要。',
      valid_until: '网关未返回 artifact 有效期。',
    },
    data_kind: 'synthetic',
  };
}

export async function startRemoteRun(opts: RemoteRunOptions): Promise<void> {
  const { scene, requestId, signal } = opts;
  const pollMs = opts.pollIntervalMs ?? 1200;
  const timeoutMs = opts.timeoutMs ?? 180_000;
  const started = Date.now();
  const base: Run = {
    run_id: `remote-pending-${requestId}`,
    request_id: requestId,
    scene_id: scene.scene_id,
    revision: scene.revision,
    operation: 'plan_preparation',
    status: 'queued',
    started_at: null,
    ended_at: null,
    execution_environment: { runtime: 'qoder-cloud-agents', version: 'api-v1' },
    error: null,
    data_kind: 'synthetic',
  };
  let run: Run = base;

  try {
    const dataset: 'b01-yudong' | 'fixture' = scene.scene_id === 'fixture-three-fields' ? 'fixture' : 'b01-yudong';
    const created = await gatewayCreateRun(scene, requestId, dataset, signal);
    run = { ...base, run_id: created.run_id, status: 'fetching' };
    opts.onProgress(run);

    while (Date.now() - started <= timeoutMs) {
      await new Promise((r) => setTimeout(r, pollMs));
      if (signal.aborted) return;
      const resp = await gatewayGetRun(created.run_id, signal);
      if (resp.run_id !== created.run_id) {
        opts.onFailed(failRun(run, 'request_mismatch', '云端回执的运行编号与已提交的任务不一致。'));
        return;
      }
      run = toRun(base, resp, requestId);
      opts.onProgress(run);

      if (resp.status === 'failed') {
        const code = String(resp.error?.code ?? 'agent_failed');
        opts.onFailed(failRun({ ...run, status: 'computing' }, code, resp.error?.message));
        return;
      }
      if (resp.status !== 'completed') continue;

      const result = normalizeResult(resp.result);
      if (!result) {
        opts.onFailed(failRun({ ...run, status: 'computing' }, 'validation_error', '云端未返回完整 Result（可能仍是验收回执）。旧结果已保留。'));
        return;
      }
      if (opts.simulateBadResult) {
        delete (result as unknown as Record<string, unknown>).result_id;
      }
      // 2) 场景一致性：scene_id / revision 必须与当前提交一致，否则丢弃。
      const sum = result.input_summary;
      if (sum?.scene_id !== scene.scene_id || sum?.revision !== scene.revision) {
        opts.onMismatch(run, `返回 ${sum?.scene_id ?? '?'} · r${sum?.revision ?? '?'}，当前 ${scene.scene_id} · r${scene.revision}`);
        return;
      }
      // 正式网关的杭州固定样例使用 placeholder-<run_id>。仅在已绑定的合成运行上接受这个别名。
      const placeholderAlias = dataset === 'fixture' && result.data_kind === 'synthetic' &&
        result.run_id === created.run_id && sum.request_id === `placeholder-${created.run_id}`;
      if (sum.request_id !== requestId && !placeholderAlias) {
        opts.onFailed(failRun(run, 'request_mismatch', '云端结果的请求编号与本次提交不一致。'));
        return;
      }
      // 1) ajv 校验：scene / result / run 全通过才落地。
      const checks: ContractCheck[] = [
        checkObject('scene', scene, `r${scene.revision} Scene`),
        checkObject('result', result, `r${scene.revision} Result`),
        checkRunLenient(run),
      ];
      const failed = checks.filter((c) => !c.ok);
      if (failed.length > 0) {
        // 3) 校验失败：保留旧结果（reducer 不改 history），状态条 validation_error。
        opts.onFailed(failRun({ ...run, status: 'computing' }, 'validation_error', `契约校验未通过：${failed.map((c) => `${c.name}: ${c.detail}`).join(' | ')}`));
        return;
      }
      const fieldIds = new Set(scene.field_refs.map((field) => field.field_id));
      const taskIds = new Set(result.preparation_tasks.map((task) => task.field_id));
      if (
        result.run_id !== run.run_id ||
        result.metrics.team_count !== scene.constraints.team_count ||
        result.preparation_tasks.length !== fieldIds.size ||
        taskIds.size !== fieldIds.size ||
        result.preparation_tasks.some((task) => !fieldIds.has(task.field_id) ||
          Date.parse(task.deadline) !== Date.parse(scene.constraints.task_deadlines[task.field_id]) ||
          (task.status === 'completed_locked') !== scene.constraints.completed_tasks.includes(task.field_id) ||
          (task.planned_start !== null && Date.parse(task.planned_start) < Date.parse(scene.constraints.departure_time)),
        )
      ) {
        opts.onMismatch(run, '返回的班组、田块或作业时限与当前方案不一致');
        return;
      }
      const applied = placeholderAlias
        ? { ...result, input_summary: { ...sum, request_id: requestId } }
        : result;
      if (placeholderAlias) checks.push({
        name: '云端请求关联', ok: true,
        detail: `网关原始编号 ${sum.request_id}，用已校验的 run_id 绑定本次请求。`,
      });
      opts.onCompleted(run, applied, artifactRefFrom(applied, run), checks);
      return;
    }
    opts.onFailed(failRun({ ...run, status: 'computing' }, 'timeout'));
  } catch (e) {
    if (signal.aborted) return;
    const ge = e as GatewayError;
    opts.onFailed(failRun({ ...run, status: 'computing' }, ge.code ?? 'internal', ge.message));
  }
}

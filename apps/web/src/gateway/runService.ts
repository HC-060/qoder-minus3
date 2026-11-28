// 真实链路驱动：create_run → 轮询 get_run → 终态 ajv 校验 → 落地。
// 状态机、过期保护（request_id 比对在 store reducer）与失败降级沿用原逻辑；本文件只换数据来源。
// failure.code 见 client.ts 的 GatewayErrorCode 枚举，UI 按 code 给出可操作提示。
import type { Scene, Result, Run, Artifact } from '../contracts/types';
import type { ContractCheck } from '../contracts/fixtures';
import { checkObject } from '../contracts/fixtures';
import { gatewayCreateRun, gatewayGetRun, GatewayError } from './client';

export interface RemoteRunOptions {
  scene: Scene;
  baseResultId: string | null;
  requestId: string;
  signal: AbortSignal;
  pollIntervalMs?: number;
  timeoutMs?: number;
  onProgress: (run: Run) => void;
  onCompleted: (run: Run, result: Result, artifact: Artifact, checks: ContractCheck[]) => void;
  onFailed: (run: Run) => void;
}

const TERMINAL = new Set(['completed', 'failed', 'cancelled']);

// 失败提示：code → 可操作说明（C 2026-11-28 枚举）
const ERROR_HINT: Record<string, string> = {
  validation_error: '参数校验未通过，请调整参数后重新提交。',
  stale_revision: '场景版本已过期，请刷新场景后重新发起。',
  run_not_found: '任务不存在，已清理本地任务状态。',
  rate_limited: '体验次数已用完或被限流；若提示 invalid_session，说明网关未识别本次会话（需 C 提供会话标识）。',
  quota_exceeded: '云端额度已熔断，当前显示预置结果。',
  cloud_error: '云端执行失败，旧结果已保留，可重试。',
  internal: '网关内部错误，请稍后重试。',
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

// artifact 不内嵌：以 result.schedule.artifact_ref 的受控引用表达，字节/摘要/有效期标缺失。
function artifactRefFrom(result: Result, run: Run): Artifact {
  return {
    artifact_id: result.schedule.artifact_ref.artifact_id,
    purpose: 'preparation_schedule',
    format: 'application/json',
    controlled_read_url: `https://minus3-app-rnbqqpcb1da.qoder.zone/functions/v1/app?action=get_artifact&artifact_id=${encodeURIComponent(result.schedule.artifact_ref.artifact_id)}`,
    byte_count: null,
    checksum: { algorithm: 'sha256', value: null },
    source_run_id: run.run_id,
    valid_until: null,
    missing_reasons: {
      byte_count: '网关不内嵌 artifact；按受控读取地址按需获取。',
      checksum_value: '未拉取受控文件，未计算校验摘要。',
      valid_until: '网关未返回 artifact 有效期。',
    },
    data_kind: 'synthetic',
  };
}

export async function startRemoteRun(opts: RemoteRunOptions): Promise<void> {
  const { scene, requestId, signal } = opts;
  const pollMs = opts.pollIntervalMs ?? 1200;
  const timeoutMs = opts.timeoutMs ?? 180_000;
  let run: Run | null = null;
  const started = Date.now();

  try {
    const created = await gatewayCreateRun({ scene, baseResultId: opts.baseResultId }, requestId, signal);
    if (!created.run) throw new GatewayError('bad_response', 'create_run 未返回 run 对象。');
    run = created.run;
    opts.onProgress(run);

    while (!TERMINAL.has(run.status)) {
      if (Date.now() - started > timeoutMs) {
        opts.onFailed(failRun(run, 'timeout'));
        return;
      }
      await new Promise((r) => setTimeout(r, pollMs));
      if (signal.aborted) return;
      const polled = await gatewayGetRun(run.run_id, signal);
      if (polled.run) {
        run = polled.run;
        opts.onProgress(run);
      }
      if (run.status === 'completed') {
        const result = polled.result;
        if (!result) {
          opts.onFailed(failRun(run, 'bad_response', 'completed 但未返回 result 对象。'));
          return;
        }
        const artifact = artifactRefFrom(result, run);
        const checks: ContractCheck[] = [
          checkObject('scene', scene, `r${scene.revision} Scene`),
          checkObject('result', result, `r${scene.revision} Result`),
          checkObject('run', run, `r${scene.revision} Run（completed）`),
        ];
        const failed = checks.filter((c) => !c.ok);
        if (failed.length > 0) {
          opts.onFailed(failRun(run, 'validation_error', `契约校验未通过：${failed.map((c) => `${c.name}: ${c.detail}`).join(' | ')}`));
          return;
        }
        opts.onCompleted(run, result, artifact, checks);
        return;
      }
    }
    if (run.status === 'failed' || run.status === 'cancelled') {
      const code = String((run.error as { code?: string } | null)?.code ?? 'cloud_error');
      opts.onFailed(failRun(run, code));
    }
  } catch (e) {
    if (signal.aborted) return;
    const ge = e as GatewayError;
    const base: Run =
      run ??
      {
        run_id: `remote-pending-${requestId}`,
        request_id: requestId,
        scene_id: scene.scene_id,
        revision: scene.revision,
        operation: 'plan_preparation',
        status: 'queued',
        started_at: null,
        ended_at: null,
        execution_environment: { runtime: 'sites_functions', version: '0.1.0' },
        error: null,
        data_kind: 'synthetic',
      };
    opts.onFailed(failRun(base, ge.code ?? 'internal', ge.message));
  }
}
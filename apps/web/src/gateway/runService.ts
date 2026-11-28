// 真实链路驱动（C 网关 2026-11-28）：create_run → 轮询 get_run → 三态。
// 重要：当前 result.text 是"验收回执"，不是温度/排程推演结果——
//   因此云端成功不替换地图结果，旧结果与地图保持，回执作为独立状态展示（gatewayAck）。
//   待 C 的 GW-AGENT-001 换成真计算后，再改这里把结果落到 Result。
// 状态机、过期保护（request_id 比对在 store reducer）、失败降级沿用原逻辑。
import type { Scene, Run } from '../contracts/types';
import { gatewayCreateRun, gatewayGetRun, GatewayError } from './client';
import type { RunResponse } from './client';
import type { GatewayAck } from '../state/store';

export interface RemoteRunOptions {
  scene: Scene;
  baseResultId: string | null;
  requestId: string;
  signal: AbortSignal;
  pollIntervalMs?: number;
  timeoutMs?: number;
  onProgress: (run: Run) => void;
  onAck: (ack: GatewayAck) => void;
  onFailed: (run: Run) => void;
}

const TERMINAL = new Set(['completed', 'failed', 'cancelled']);

// 失败 code → 可操作说明（C 文档 §五）
const ERROR_HINT: Record<string, string> = {
  invalid_session: '会话校验未通过（三个会话头缺失/格式错/过期）。已尝试重建会话，请重试。',
  rate_limited: '体验次数已用完（该会话 1 次 / 全局 20 次），请稍后再试。',
  invalid_aoi: '分析范围不是合法 GeoJSON Polygon。',
  invalid_action: '端点 action 参数有误。',
  circuit_open: '云端熔断中，暂不可用。',
  missing_pat: '服务端凭据缺失——请联系 C。',
  invalid_cloud_response: 'Cloud Agents 返回异常，旧结果已保留。',
  invalid_cloud_request: '云端请求异常，请调整参数后重试。',
  agent_failed: '云端 Agent 执行失败，旧结果已保留。',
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
  return {
    ...base,
    run_id: r.run_id,
    request_id: requestId,
    status: (TERMINAL.has(r.status) || ['queued', 'fetching', 'computing', 'validating'].includes(r.status) ? r.status : 'computing') as Run['status'],
    started_at: r.started_at,
    ended_at: r.ended_at,
    execution_environment: r.execution_environment ?? base.execution_environment,
    error: r.error ?? null,
    missing_reasons: r.missing_reasons,
    data_kind: 'synthetic',
  };
}

function parseAckText(text: string): { parsed: Record<string, unknown> | null; parseError: boolean } {
  try {
    const v = JSON.parse(text);
    return { parsed: v && typeof v === 'object' ? (v as Record<string, unknown>) : null, parseError: false };
  } catch {
    return { parsed: null, parseError: true };
  }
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
    const created = await gatewayCreateRun(scene, requestId, signal);
    run = { ...base, run_id: created.run_id, status: 'fetching' };
    opts.onProgress(run);

    while (Date.now() - started <= timeoutMs) {
      await new Promise((r) => setTimeout(r, pollMs));
      if (signal.aborted) return;
      const resp = await gatewayGetRun(run.run_id, signal);
      run = toRun(base, resp, requestId);
      opts.onProgress(run);
      if (resp.status === 'failed') {
        const code = String(resp.error?.code ?? 'agent_failed');
        opts.onFailed(failRun({ ...run, status: 'computing' }, code, resp.error?.message));
        return;
      }
      if (resp.status === 'completed') {
        const text = resp.result?.text ?? '';
        const { parsed, parseError } = parseAckText(text);
        opts.onAck({
          runId: run.run_id,
          status: 'completed',
          text,
          parsed,
          parseError,
          missingReasons: resp.missing_reasons ?? {},
          executionEnvironment: resp.execution_environment,
        });
        return;
      }
    }
    opts.onFailed(failRun({ ...run, status: 'computing' }, 'timeout'));
  } catch (e) {
    if (signal.aborted) return;
    const ge = e as GatewayError;
    opts.onFailed(failRun({ ...run, status: 'computing' }, ge.code ?? 'internal', ge.message));
  }
}

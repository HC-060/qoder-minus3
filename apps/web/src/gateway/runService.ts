// 真实链路驱动：create_run → 轮询 get_run → 终态 ajv 校验 → 落地。
// 状态机、过期保护（request_id 比对在 store reducer）与失败降级沿用原逻辑；本文件只换数据来源。
import type { Scene, Result, Run, Artifact } from '../contracts/types';
import type { ContractCheck } from '../contracts/fixtures';
import { checkObject } from '../contracts/fixtures';
import { gatewayCreateRun, gatewayGetRun, GatewayError } from './client';

export interface RemoteRunOptions {
  scene: Scene;
  baseResult: Result | null;
  priorityFieldIds: string[];
  requestId: string;
  signal: AbortSignal;
  pollIntervalMs?: number;
  timeoutMs?: number;
  onProgress: (run: Run) => void;
  onCompleted: (run: Run, result: Result, artifact: Artifact, checks: ContractCheck[]) => void;
  onFailed: (run: Run) => void;
}

const TERMINAL = new Set(['completed', 'failed', 'cancelled']);

function failRun(base: Run, code: string, message: string): Run {
  return {
    ...base,
    status: 'failed',
    ended_at: new Date().toISOString(),
    error: { code, message },
  };
}

export async function startRemoteRun(opts: RemoteRunOptions): Promise<void> {
  const { scene, requestId, signal } = opts;
  const pollMs = opts.pollIntervalMs ?? 1200;
  const timeoutMs = opts.timeoutMs ?? 180_000;
  let run: Run | null = null;
  const started = Date.now();

  try {
    const created = await gatewayCreateRun(
      { scene, baseResult: opts.baseResult, priorityFieldIds: opts.priorityFieldIds },
      requestId,
      signal,
    );
    if (!created.run) {
      throw new GatewayError('BAD_RESPONSE', 'create_run 未返回 run 对象。');
    }
    run = created.run;
    opts.onProgress(run);

    while (!TERMINAL.has(run.status)) {
      if (Date.now() - started > timeoutMs) {
        opts.onFailed(failRun(run, 'TIMEOUT', `轮询超时（${Math.round(timeoutMs / 1000)} 秒）仍未结束。`));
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
        const artifact: Artifact | undefined = polled.artifact;
        if (!result) {
          opts.onFailed(failRun(run, 'MISSING_RESULT', 'completed 但未返回 result 对象。'));
          return;
        }
        const checks: ContractCheck[] = [
          checkObject('scene', scene, `r${scene.revision} Scene`),
          checkObject('result', result, `r${scene.revision} Result`),
          checkObject('run', run, `r${scene.revision} Run（completed）`),
        ];
        if (artifact) checks.push(checkObject('artifact', artifact, `r${scene.revision} Artifact`));
        const failed = checks.filter((c) => !c.ok);
        if (failed.length > 0) {
          run = failRun(run, 'CONTRACT_INVALID', `契约校验未通过：${failed.map((c) => `${c.name}: ${c.detail}`).join(' | ')}`);
          opts.onFailed(run);
          return;
        }
        const finalArtifact: Artifact = artifact ?? {
          artifact_id: result.schedule.artifact_ref.artifact_id,
          purpose: 'preparation_schedule',
          format: 'application/json',
          controlled_read_url: `https://example.invalid/artifacts/${result.schedule.artifact_ref.artifact_id}`,
          byte_count: null,
          checksum: { algorithm: 'sha256', value: null },
          source_run_id: run.run_id,
          valid_until: null,
          missing_reasons: {
            byte_count: '网关未返回 Artifact 对象；仅来自 result.schedule.artifact_ref 引用。',
            checksum_value: '网关未返回 Artifact 对象，无法提供校验摘要。',
            valid_until: '网关未返回 Artifact 对象，未提供有效期。',
          },
          data_kind: 'synthetic',
        };
        opts.onCompleted(run, result, finalArtifact, checks);
        return;
      }
    }
    if (run.status === 'failed' || run.status === 'cancelled') {
      opts.onFailed(run);
    }
  } catch (e) {
    if (signal.aborted) return;
    const ge = e as GatewayError;
    const base: Run = run ?? {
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
    opts.onFailed(failRun(base, ge.code ?? 'GATEWAY_ERROR', ge.message ?? '网关调用失败。'));
  }
}
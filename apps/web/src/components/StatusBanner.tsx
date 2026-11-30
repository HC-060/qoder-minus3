// 状态条：处理中保留旧结果并显示真实演示任务阶段；失败说明原因并可重试；过期返回丢弃有提示。
import { useStore } from '../state/store';
import type { RunStatus } from '../contracts/types';
import type { RunSource } from '../gateway/config';

const STAGES: { key: RunStatus; label: string }[] = [
  { key: 'queued', label: '排队' },
  { key: 'fetching', label: '取数' },
  { key: 'computing', label: '计算' },
  { key: 'validating', label: '校验' },
];

// 失败 code → 主操作（C 2026-11-28 枚举）
const FAIL_ACTION: Record<string, { label: string; retry: boolean }> = {
  validation_error: { label: '调整参数后重试', retry: true },
  stale_revision: { label: '重新选择场景后提交', retry: false },
  unsupported_scene_change: { label: '固定样例的条件已锁定', retry: false },
  scene_mismatch: { label: '刷新场景后重新提交', retry: false },
  request_mismatch: { label: '重新提交', retry: false },
  run_not_found: { label: '重试', retry: true },
  rate_limited: { label: '稍后重试', retry: true },
  invalid_session: { label: '稍后重试', retry: true },
  quota_exceeded: { label: '重试', retry: true },
  cloud_error: { label: '重试', retry: true },
  internal: { label: '重试', retry: true },
};

export function failActionForCode(code: string): { label: string; retry: boolean } {
  return FAIL_ACTION[code] ?? { label: '重试', retry: true };
}

export function StatusBanner({ source }: { source?: RunSource } = {}) {
  const { state, dispatch, current, retry } = useStore();
  const runSource = state.activeRequest?.source ?? state.lastFailed?.source;
  const run = !source || source === runSource ? state.activeRun : null;
  const inFlight = run !== null && run.status !== 'failed' && run.status !== 'completed' && run.status !== 'cancelled';
  const failed = run !== null && run.status === 'failed';
  const failCode = failed ? String((run?.error as { code?: string } | null)?.code ?? '') : '';
  const action = failActionForCode(failCode);

  return (
    <div className="status-banner" aria-live="polite">
      {inFlight && run && (
        <span className="run-status">
          <span>{state.activeRequest?.source === 'demo' ? '生成演练方案' : '等待云端网关'}</span>
          {STAGES.map((s) => (
            <span key={s.key} className={`run-stage ${run.status === s.key ? 'current' : ''}`}>{s.label}</span>
          ))}
          <span className="keep-old">处理中，保留 r{current.scene.revision} 旧结果</span>
        </span>
      )}
      {failed && run && (
        <span className="run-failed" role="alert">
          计算失败 · {String((run.error as { message?: string } | null)?.message ?? '未知错误')}
          {failCode && <span className="mono fail-code">{failCode}</span>}
          {action.retry && <button type="button" onClick={retry}>{action.label}</button>}
          <span className="keep-old">旧结果 r{current.scene.revision} 仍可查看</span>
        </span>
      )}
      {state.gatewayAck && (
        <details className="run-status ack">
          <summary>
            云端推演结果 <span className="mono">{state.gatewayAck.runId}</span>
          </summary>
          <div className="ack-body">
            <div className="demo-note">
              运行时 {state.gatewayAck.executionEnvironment?.runtime ?? 'qoder-cloud-agents'} ·{' '}
              {state.gatewayAck.executionEnvironment?.version ?? 'api-v1'}；已通过契约校验后落地。
            </div>
            {state.gatewayAck.parseError ? (
              <pre className="ack-pre">{state.gatewayAck.text || '（空）'}</pre>
            ) : (
              <pre className="ack-pre">{JSON.stringify(state.gatewayAck.parsed, null, 2)}</pre>
            )}
            {Object.keys(state.gatewayAck.missingReasons).length > 0 && (
              <ul className="ack-missing">
                {Object.entries(state.gatewayAck.missingReasons).map(([k, v]) => (
                  <li key={k}>{k}：{v}</li>
                ))}
              </ul>
            )}
            <button type="button" onClick={() => dispatch({ type: 'clear_ack' })}>知道了</button>
          </div>
        </details>
      )}
      {state.loadError && (
        <span className="run-failed" role="alert">
          场景加载失败：{state.loadError}
          <button type="button" onClick={() => dispatch({ type: 'dataset_load_error', message: '' })}>关闭</button>
        </span>
      )}
      {state.pendingDataset && <span className="run-status">正在加载{state.pendingDataset === 'yudong' ? '豫东回放' : '杭州演练'}…</span>}
      {state.staleNotice && (
        <span className="stale-notice" role="status">
          {state.staleNotice}
          <button type="button" aria-label="关闭提示" onClick={() => dispatch({ type: 'dismiss_stale' })}>✕</button>
        </span>
      )}
    </div>
  );
}

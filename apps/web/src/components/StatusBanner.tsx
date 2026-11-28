// 状态条：处理中保留旧结果并显示真实演示任务阶段；失败说明原因并可重试；过期返回丢弃有提示。
import { useStore } from '../state/store';
import type { RunStatus } from '../contracts/types';

const STAGES: { key: RunStatus; label: string }[] = [
  { key: 'queued', label: '排队' },
  { key: 'fetching', label: '取数' },
  { key: 'computing', label: '计算' },
  { key: 'validating', label: '校验' },
];

export function StatusBanner() {
  const { state, dispatch, current, retry } = useStore();
  const run = state.activeRun;
  const inFlight = run !== null && run.status !== 'failed' && run.status !== 'completed' && run.status !== 'cancelled';
  const failed = run !== null && run.status === 'failed';

  return (
    <div className="status-banner" aria-live="polite">
      {inFlight && run && (
        <span className="run-status">
          请求 <span className="mono">{run.request_id}</span>：
          {STAGES.map((s) => (
            <span key={s.key} className={`stage ${run.status === s.key ? 'current' : ''}`}>{s.label}</span>
          ))}
          <span className="keep-old">处理中，保留 r{current.scene.revision} 旧结果</span>
        </span>
      )}
      {failed && run && (
        <span className="run-failed" role="alert">
          请求 {run.request_id} 失败：{String((run.error as { message?: string } | null)?.message ?? '未知错误')}
          <button type="button" onClick={retry}>重试</button>
          <span className="keep-old">旧结果 r{current.scene.revision} 仍可查看</span>
        </span>
      )}
      {state.staleNotice && (
        <span className="stale-notice" role="status">
          {state.staleNotice}
          <button type="button" aria-label="关闭提示" onClick={() => dispatch({ type: 'dismiss_stale' })}>✕</button>
        </span>
      )}
    </div>
  );
}
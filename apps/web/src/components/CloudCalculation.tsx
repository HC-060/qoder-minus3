import { useStore } from '../state/store';
import { fixtureScene } from '../contracts/fixtures';
import { hhmmIn8, ms } from '../demo/demoData';
import type { ConstraintChanges } from '../demo/demoData';
import { CAN_SUBMIT_CLOUD, DEFAULT_REMOTE_ORIGIN } from '../gateway/config';
import { StatusBanner } from './StatusBanner';

export function CloudCalculation({ onInspect }: { onInspect: () => void }) {
  const { state, current, cloudResult, submit } = useStore();
  const enabled = state.runSource === 'remote';
  const busy = state.activeRequest !== null || state.pendingDataset !== null;
  const baseline = fixtureScene.constraints;
  const constraints = current.scene.constraints;
  const changes: ConstraintChanges = {};
  if (constraints.team_count !== baseline.team_count) changes.team_count = baseline.team_count;
  if (ms(constraints.departure_time) !== ms(baseline.departure_time)) changes.departure_time = baseline.departure_time;
  if (constraints.blocked_edges.length > 0) changes.blocked_edges = [];
  if (constraints.completed_tasks.length > 0) changes.completed_tasks = [];
  const changed = Object.keys(changes).length > 0;

  return (
    <div className="cloud-calculation">
      <p>杭州固定样例 · {baseline.team_count} 支队伍 · 北京时间 {hhmmIn8(ms(baseline.departure_time))} 出发。</p>
      <p>云端运行返回合成气温指标和演示排程。队伍、道路和任务改动可在「调整方案」中本地重算。</p>
      {changed && <p>发起后使用杭州基线参数，当前方案可在版本历史中查看。</p>}
      {!enabled && <p role="status">此构建采用本地演练配置，云端计算暂不可提交。</p>}
      {enabled && !CAN_SUBMIT_CLOUD && <p role="status">正式网关要求同站提交。当前在本地预览，可到正式站运行。</p>}
      <div className="cloud-calculation-actions">
        {enabled && !CAN_SUBMIT_CLOUD ? (
          <a className="cloud-site-link" href={DEFAULT_REMOTE_ORIGIN} target="_blank" rel="noreferrer">打开正式站</a>
        ) : (
          <button type="button" className="compare-teams" disabled={!enabled || busy}
            onClick={() => submit(changes, '杭州基线 · 云端计算', 'user_edit', [], 'remote')}>
            {changed ? '用杭州基线发起云端计算' : '发起云端计算'}
          </button>
        )}
        {cloudResult && <button type="button" onClick={onInspect}>查看云端结果</button>}
      </div>
      <StatusBanner source="remote" />
    </div>
  );
}

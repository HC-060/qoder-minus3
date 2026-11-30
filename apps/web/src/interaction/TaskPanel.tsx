// 任务表：紧凑五列（田块/作业窗口/截止/余量/状态），task_id 与队伍作副行，避免窄 dock 裁切。
// 对照变化以整行副行呈现，不增加列宽。ID/时间/余量与地图、研究视图同源。
import { useStore } from '../state/store';
import { hhmmIn8, ms } from '../demo/demoData';
import { fieldName, STATE_LABEL, taskStateAt, teamName } from '../map/mapUtils';
import { plannedTravelS, fmtMinutes } from './metrics';
import type { PreparationTask } from '../contracts/types';
import type { RunSource } from '../gateway/config';

function fmt(iso: string | null): string {
  return iso ? hhmmIn8(ms(iso)) : '缺失';
}

function windowLabel(t: PreparationTask): string {
  if (!t.planned_start || !t.planned_end) return '未排程';
  return `${fmt(t.planned_start)}–${fmt(t.planned_end)}`;
}

function slackLabel(t: PreparationTask): string {
  if (t.slack_s === null) return '缺失';
  return `${t.slack_s / 60} 分`;
}

export function TaskPanel({ source }: { source: RunSource }) {
  const { state, dispatch, current, compareBase, submit } = useStore();
  const tasks = current.result.preparation_tasks;
  const busy = state.activeRequest !== null || state.pendingDataset !== null;
  const editable = state.dataset === 'demo';
  const lockedFields = current.scene.constraints.completed_tasks;

  const lock = (fieldId: string) =>
    submit({ completed_tasks: [...lockedFields, fieldId] }, `锁定 ${fieldId} 已完成`, 'user_edit', [], source);
  const unlock = (fieldId: string) =>
    submit({ completed_tasks: lockedFields.filter((f) => f !== fieldId) }, `解除锁定 ${fieldId}`, 'user_edit', [], source);

  return (
    <section className="task-panel" aria-label="准备任务表">
      <div className="metrics-row">
        <span>{current.result.metrics.team_count} 支队伍</span>
        <span className="ontime">预计按时 {current.result.metrics.on_time_task_count}/{tasks.length} 块</span>
        <span title="由作业开始/结束时间推导的计划转场，不是实测行驶时间">
          计划转场 {fmtMinutes(plannedTravelS(current.result, current.scene))}
          {compareBase && `（对照 ${fmtMinutes(plannedTravelS(compareBase.result, compareBase.scene))}）`}
        </span>
        {compareBase && (
          <span className="delta">对照 r{compareBase.scene.revision}：{compareBase.result.metrics.on_time_task_count}→{current.result.metrics.on_time_task_count}</span>
        )}
      </div>
      <table>
        <caption className="sr-only">准备任务表，时间为北京时间（+08:00），余量存储单位为秒</caption>
        <thead>
          <tr>
            <th scope="col">田块</th>
            <th scope="col">作业窗口</th>
            <th scope="col">截止</th>
            <th scope="col">余量</th>
            <th scope="col">状态</th>
          </tr>
        </thead>
        <tbody>
          {tasks.map((t) => {
            const st = taskStateAt(t, state.timeMs);
            const selected = state.selectedFieldIds.includes(t.field_id);
            const baseTask = compareBase?.result.preparation_tasks.find((b) => b.field_id === t.field_id);
            let delta = '';
            if (compareBase && baseTask) {
              const parts: string[] = [];
              if (baseTask.status === 'unscheduled' && t.status === 'scheduled') parts.push('未排程 → 已排程');
              if (baseTask.status === 'scheduled' && t.status === 'unscheduled') parts.push('已排程 → 未排程');
              if (t.planned_end !== null && baseTask.planned_end !== t.planned_end) parts.push(`预计 ${fmt(t.planned_end)} 完工`);
              if (baseTask.slack_s !== t.slack_s && t.slack_s !== null) parts.push(`余量 ${slackLabel(t)}`);
              delta = parts.join(' · ');
            }
            return (
              <FragmentRow key={t.task_id} selected={selected} delta={delta}>
                <td>
                  <button
                    type="button"
                    className="field-link"
                    title={t.field_id}
                    aria-pressed={selected}
                    onClick={(e) => dispatch({ type: 'toggle_field', fieldId: t.field_id, additive: e.shiftKey })}
                  >
                    {fieldName(state.presentation, t.field_id)}
                  </button>
                  <div className="sub">{t.team_id ? teamName(t.team_id) : '待分配'}</div>
                </td>
                <td className="mono">{windowLabel(t)}</td>
                <td className="mono">{fmt(t.deadline)}</td>
                <td title={t.slack_s === null ? '缺失' : `${t.slack_s} s`}>{slackLabel(t)}</td>
                <td>
                  <span className={`state-tag state-${st}`}>{STATE_LABEL[st]}</span>
                  {editable && t.status === 'scheduled' && (
                    <button type="button" className="mini-btn" disabled={busy} onClick={() => lock(t.field_id)} title="标记该田块已完成并锁定；重算只安排未完成部分">
                      锁定
                    </button>
                  )}
                  {editable && t.status === 'completed_locked' && (
                    <button type="button" className="mini-btn" disabled={busy} onClick={() => unlock(t.field_id)} title="解除锁定并重新排程">
                      解除
                    </button>
                  )}
                </td>
              </FragmentRow>
            );
          })}
        </tbody>
      </table>
      {tasks.filter((t) => t.status === 'unscheduled').map((t) => (
        <p key={t.task_id} className="task-reason"><b>{fieldName(state.presentation, t.field_id)} 未排程</b> · {t.reason}</p>
      ))}
      <p className="demo-note">表中时间均为北京时间。按时数量表示演示方案里的准备任务。</p>
    </section>
  );
}

function FragmentRow({ selected, delta, children }: { selected: boolean; delta: string; children: React.ReactNode }) {
  return (
    <>
      <tr className={selected ? 'selected' : ''}>{children}</tr>
      {delta && <tr className="delta-row"><td colSpan={5}>{delta}</td></tr>}
    </>
  );
}

// 目标输入栏：本地演示解析 → 可修正约束 → 提交创建新 revision。非云端 Agent。
import { useState } from 'react';
import { useStore } from '../state/store';
import { parseGoal } from '../demo/goalParser';
import type { GoalProposal, Scene } from '../contracts/types';
import type { RunSource } from '../gateway/config';
import { hhmmIn8, isoIn8, ms } from '../demo/demoData';
import { fieldName } from '../map/mapUtils';

export function GoalBar({ source }: { source: RunSource }) {
  const { state, dispatch, current, submit } = useStore();
  const [text, setText] = useState('');
  const [parsed, setParsed] = useState<{ scene: Scene; selection: string[]; proposal: GoalProposal } | null>(null);
  const proposal = parsed?.scene === current.scene && parsed.selection === state.selectedFieldIds ? parsed.proposal : null;
  const busy = state.activeRequest !== null || state.pendingDataset !== null;
  const sceneDate = isoIn8(ms(current.scene.constraints.departure_time)).slice(0, 10);
  const currentDepartHHMM = hhmmIn8(ms(current.scene.constraints.departure_time));
  const departure = proposal?.constraints.departure_time;
  const outsideWindow = departure !== undefined && (
    ms(departure) < ms(current.scene.time_window.start_at) || ms(departure) >= ms(current.scene.time_window.end_at)
  );
  const canSubmit = !busy && proposal !== null && !outsideWindow &&
    proposal.needs_clarification.length === 0 &&
    (proposal.constraints.team_count !== undefined || departure !== undefined || proposal.priority_field_ids.length > 0);

  const setProposal = (next: GoalProposal) =>
    setParsed({ scene: current.scene, selection: state.selectedFieldIds, proposal: next });

  const doParse = () => {
    if (busy || !text.trim()) return;
    setProposal(parseGoal(text, state.selectedFieldIds, sceneDate));
  };

  const updateTeam = (n: number) => {
    if (!proposal) return;
    const next: GoalProposal = {
      ...proposal,
      constraints: { ...proposal.constraints, team_count: n },
      needs_clarification: proposal.needs_clarification.filter((c) => !c.includes('队伍')),
      changes: [...proposal.changes.filter((c) => !c.startsWith('队伍')), `队伍上限 ${n} 支（已调整）`],
    };
    setProposal(next);
  };

  const updateDepart = (hhmm: string) => {
    if (!proposal) return;
    const valid = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(hhmm);
    const clarifications = proposal.needs_clarification.filter((c) => !c.includes('出发时间'));
    const changes = proposal.changes.filter((c) => !c.startsWith('出发时间'));
    const next: GoalProposal = {
      ...proposal,
      constraints: { ...proposal.constraints, departure_time: valid ? `${sceneDate}T${hhmm}:00+08:00` : undefined },
      needs_clarification: valid ? clarifications : [...clarifications, '请填写有效的出发时间。'],
      changes: valid ? [...changes, `出发时间 ${hhmm}（北京时间，已调整）`] : changes,
    };
    setProposal(next);
  };

  const doSubmit = () => {
    if (!proposal || !canSubmit) return;
    const changes: { team_count?: number; departure_time?: string } = {};
    if (proposal.constraints.team_count !== undefined) changes.team_count = proposal.constraints.team_count;
    if (proposal.constraints.departure_time !== undefined) changes.departure_time = proposal.constraints.departure_time;
    submit(changes, `目标：${text.trim().slice(0, 24) || '优先目标'}`, 'goal', proposal.priority_field_ids, source);
    setParsed(null);
    dispatch({ type: 'set_playing', playing: false });
  };

  if (state.dataset === 'yudong') {
    return <p className="fixed-scene-note" role="status">豫东固定样例 · 历史气温与演示排程</p>;
  }

  return (
    <section className="goal-bar" aria-label="目标输入">
      <div className="goal-row">
        <input
          type="text"
          value={text}
          placeholder="输入目标，如：优先完成这里的准备，最多两支小队"
          aria-label="自然语言目标"
          onChange={(e) => { setText(e.target.value); setParsed(null); }}
          onKeyDown={(e) => { if (e.key === 'Enter') doParse(); }}
        />
        <button type="button" onClick={doParse} disabled={busy || text.trim() === ''}>解析</button>
        <button type="button" className="primary" onClick={doSubmit} disabled={!canSubmit}>提交计算</button>
      </div>
      {proposal && (
        <div className="goal-proposal">
          <p className="demo-note">
            请确认解析出的约束。提交后{source === 'remote' ? '调用云端占位网关' : '在浏览器生成演练方案'}。
          </p>
          {proposal.changes.length > 0 && (
            <ul className="chips">{proposal.changes.map((c) => <li key={c}>{c}</li>)}</ul>
          )}
          {proposal.needs_clarification.map((c) => (
            <p key={c} className="warn" role="alert">{c}</p>
          ))}
          {outsideWindow && <p className="warn" role="alert">出发时间超出本案例的时间范围。</p>}
          <div className="goal-edit">
            <label>
              队伍数
              <select
                value={proposal.constraints.team_count ?? current.scene.constraints.team_count}
                onChange={(e) => updateTeam(Number(e.target.value))}
              >
                <option value={1}>1</option>
                <option value={2}>2</option>
              </select>
            </label>
            <label>
              出发时间（北京时间）
              <input
                type="time"
                value={
                  proposal.constraints.departure_time
                    ? hhmmIn8(ms(proposal.constraints.departure_time))
                    : proposal.needs_clarification.some((message) => message.includes('出发时间')) ? '' : currentDepartHHMM
                }
                onChange={(e) => updateDepart(e.target.value)}
              />
            </label>
            <span className="priority-note">
              优先田块：{proposal.priority_field_ids.map((id) => fieldName(state.presentation, id)).join('、') || '无'}
            </span>
          </div>
        </div>
      )}
    </section>
  );
}

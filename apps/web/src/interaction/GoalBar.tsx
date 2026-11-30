// 目标输入栏：本地演示解析 → 可修正约束 → 提交创建新 revision。非云端 Agent。
import { useState } from 'react';
import { useStore } from '../state/store';
import { parseGoal } from '../demo/goalParser';
import type { GoalProposal } from '../contracts/types';
import { hhmmIn8, ms } from '../demo/demoData';

export function GoalBar() {
  const { state, dispatch, current, submit, fixedSample } = useStore();
  const [text, setText] = useState('');
  const [proposal, setProposal] = useState<GoalProposal | null>(null);
  const busy = state.activeRequest !== null;
  const sceneDate = current.scene.constraints.departure_time.slice(0, 10);
  const currentDepartHHMM = hhmmIn8(ms(current.scene.constraints.departure_time));

  const doParse = () => {
    setProposal(parseGoal(text, state.selectedFieldIds, sceneDate));
  };

  const updateTeam = (n: number) => {
    if (!proposal) return;
    const next: GoalProposal = {
      ...proposal,
      constraints: { ...proposal.constraints, team_count: n },
      needs_clarification: proposal.needs_clarification.filter((c) => !c.includes('队伍')),
      changes: [...proposal.changes.filter((c) => !c.startsWith('team_count')), `team_count = ${n}（用户修正）`],
    };
    setProposal(next);
  };

  const updateDepart = (hhmm: string) => {
    if (!proposal || !hhmm) return;
    const next: GoalProposal = {
      ...proposal,
      constraints: { ...proposal.constraints, departure_time: `${sceneDate}T${hhmm}:00+08:00` },
      changes: [...proposal.changes.filter((c) => !c.startsWith('departure_time')), `departure_time = ${hhmm}（用户修正，北京时间）`],
    };
    setProposal(next);
  };

  const doSubmit = () => {
    if (!proposal || proposal.needs_clarification.length > 0) return;
    const changes: { team_count?: number; departure_time?: string } = {};
    if (proposal.constraints.team_count !== undefined) changes.team_count = proposal.constraints.team_count;
    if (proposal.constraints.departure_time !== undefined) changes.departure_time = proposal.constraints.departure_time;
    if (Object.keys(changes).length === 0 && proposal.priority_field_ids.length === 0) return;
    submit(changes, `目标：${text.trim().slice(0, 24) || '优先目标'}`, 'goal', proposal.priority_field_ids);
    dispatch({ type: 'set_playing', playing: false });
  };

  const canSubmit =
    proposal !== null &&
    proposal.needs_clarification.length === 0 &&
    (Object.keys(proposal.constraints).length > 0 || proposal.priority_field_ids.length > 0) &&
    !busy;

  return (
    <section className="goal-bar" aria-label="目标输入">
      <div className="goal-row">
        <input
          type="text"
          value={text}
          placeholder="输入目标，如：优先完成这里的准备，最多两支小队"
          aria-label="自然语言目标"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') doParse(); }}
        />
        <button type="button" onClick={doParse} disabled={fixedSample || busy || text.trim() === ''}>解析</button>
        {!fixedSample && <button type="button" className="primary" onClick={doSubmit} disabled={!canSubmit}>提交计算</button>}
      </div>
      {fixedSample && <p className="demo-note" role="status">固定样例，不支持改条件</p>}
      {proposal && (
        <div className="goal-proposal">
          <p className="demo-note">
            目标解析为前端确定性规则（非云端 Agent）；提交后经
            {state.runSource === 'remote' ? '云端网关计算' : '本地演示推算'}
            ，约束可修正，将创建新 revision。
          </p>
          {proposal.changes.length > 0 && (
            <ul className="chips">{proposal.changes.map((c) => <li key={c}>{c}</li>)}</ul>
          )}
          {proposal.needs_clarification.map((c) => (
            <p key={c} className="warn" role="alert">{c}</p>
          ))}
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
                    : currentDepartHHMM
                }
                onChange={(e) => updateDepart(e.target.value)}
              />
            </label>
            <span className="priority-note">
              优先田块：{state.selectedFieldIds.length > 0 ? state.selectedFieldIds.join('、') : '未选择（地图/任务表点选）'}
            </span>
          </div>
        </div>
      )}
    </section>
  );
}
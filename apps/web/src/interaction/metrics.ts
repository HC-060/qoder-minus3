// 由 Result 的作业时间确定性推导的计划转场时长（秒）。不新增契约字段，不编造资源数据。
import type { Result, Scene } from '../contracts/types';
import { ms } from '../demo/demoData';

export function plannedTravelS(result: Result, scene: Scene): number {
  const depart = ms(scene.constraints.departure_time);
  const byTeam = new Map<string, { s: number; e: number }[]>();
  for (const t of result.preparation_tasks) {
    if (t.status !== 'scheduled' || !t.team_id || !t.planned_start || !t.planned_end) continue;
    const arr = byTeam.get(t.team_id) ?? [];
    arr.push({ s: ms(t.planned_start), e: ms(t.planned_end) });
    byTeam.set(t.team_id, arr);
  }
  let total = 0;
  for (const arr of byTeam.values()) {
    arr.sort((a, b) => a.s - b.s);
    total += Math.max(0, arr[0].s - depart);
    for (let i = 1; i < arr.length; i += 1) total += Math.max(0, arr[i].s - arr[i - 1].e);
  }
  return Math.round(total / 1000);
}

export function fmtMinutes(s: number): string {
  return `${Math.round(s / 60)} 分`;
}
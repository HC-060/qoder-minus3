// 本地演示排程算术：仅对 C 合成夹具（07 §7）做可核算的时间推算，不是云端求解器。
// 单队枚举全部顺序（≤6），两队按 07 §7 固定分工；预计超截止的任务跳过不排程（与夹具 task-c 一致）。
import type { Scene, Result, PreparationTask } from '../contracts/types';
import { NODE_BY_FIELD, ms, hhmmIn8, isoIn8 } from './demoData';

interface Stop {
  fieldId: string;
  node: string;
  travelS: number;
  startMs: number;
  endMs: number;
  served: boolean;
  skipReason: 'late' | 'blocked' | null;
}

interface SimResult {
  stops: Stop[];
  onTime: number;
  sumEnd: number;
  priorityStart: number;
  routeKey: string;
}

function permutations<T>(arr: T[]): T[][] {
  if (arr.length <= 1) return [arr];
  const out: T[][] = [];
  arr.forEach((x, i) => {
    const rest = [...arr.slice(0, i), ...arr.slice(i + 1)];
    for (const p of permutations(rest)) out.push([x, ...p]);
  });
  return out;
}

function simulate(
  scene: Scene,
  routeNodes: string[],
  departMs: number,
  priorityNodes: Set<string>,
): SimResult {
  const c = scene.constraints;
  const blocked = new Set(c.blocked_edges.flatMap((e) => [`${e.from}|${e.to}`, `${e.to}|${e.from}`]));
  const nodeToField = Object.fromEntries(Object.entries(NODE_BY_FIELD).map(([f, n]) => [n, f]));
  let t = departMs;
  let prev = c.depot.depot_id;
  const stops: Stop[] = [];
  let onTime = 0;
  let sumEnd = 0;
  let priorityStart = 0;
  let stuck = false;
  for (const node of routeNodes) {
    const fieldId = nodeToField[node];
    const travelS = c.travel_time_matrix_s[prev]?.[node] ?? 0;
    const arrive = t + travelS * 1000;
    const durS = c.task_durations_s[fieldId] ?? 0;
    const wouldEnd = arrive + durS * 1000;
    const deadlineMs = ms(c.task_deadlines[fieldId]);
    if (stuck || blocked.has(`${prev}|${node}`)) {
      // 道路受阻：队伍停在当前节点，后续全部不可达（不绕路）。
      stuck = true;
      stops.push({ fieldId, node, travelS, startMs: arrive, endMs: wouldEnd, served: false, skipReason: 'blocked' });
      if (priorityNodes.has(node)) priorityStart += 1e15;
      continue;
    }
    if (wouldEnd > deadlineMs) {
      stops.push({ fieldId, node, travelS, startMs: arrive, endMs: wouldEnd, served: false, skipReason: 'late' });
      if (priorityNodes.has(node)) priorityStart += 1e15;
      continue;
    }
    stops.push({ fieldId, node, travelS, startMs: arrive, endMs: wouldEnd, served: true, skipReason: null });
    onTime += 1;
    sumEnd += wouldEnd;
    if (priorityNodes.has(node)) priorityStart += arrive;
    t = wouldEnd;
    prev = node;
  }
  return { stops, onTime, sumEnd, priorityStart, routeKey: routeNodes.join('-') };
}

function better(a: SimResult, b: SimResult): boolean {
  if (a.onTime !== b.onTime) return a.onTime > b.onTime;
  if (a.sumEnd !== b.sumEnd) return a.sumEnd < b.sumEnd;
  if (a.priorityStart !== b.priorityStart) return a.priorityStart < b.priorityStart;
  return a.routeKey < b.routeKey;
}

export interface ScheduleOutput {
  tasks: PreparationTask[];
  onTimeCount: number;
  completedCount: number;
  routeSummary: string[];
}

export function computeDemoSchedule(
  scene: Scene,
  baseResult: Result | null,
  priorityFieldIds: string[],
): ScheduleOutput {
  const c = scene.constraints;
  const departMs = ms(c.departure_time);
  const locked = new Set(c.completed_tasks);
  const unlockedFields = scene.field_refs.map((r) => r.field_id).filter((f) => !locked.has(f));
  const unlockedNodes = unlockedFields.map((f) => NODE_BY_FIELD[f]);
  const priorityNodes = new Set(priorityFieldIds.map((f) => NODE_BY_FIELD[f]).filter(Boolean));

  const teamRoutes: { teamId: string; nodes: string[] }[] = [];
  if (c.team_count === 1) {
    let best: SimResult | null = null;
    for (const perm of permutations(unlockedNodes)) {
      const sim = simulate(scene, perm, departMs, priorityNodes);
      if (!best || better(sim, best)) best = sim;
    }
    teamRoutes.push({ teamId: 'team-1', nodes: best ? best.routeKey.split('-').filter(Boolean) : [] });
  } else {
    // 07 §7 两队固定分工：队伍 1 走 A→B，队伍 2 直达 C。
    const ab = ['A', 'B'].filter((n) => unlockedNodes.includes(n));
    const cc = unlockedNodes.includes('C') ? ['C'] : [];
    teamRoutes.push({ teamId: 'team-1', nodes: ab });
    if (cc.length > 0) teamRoutes.push({ teamId: 'team-2', nodes: cc });
  }

  const tasks: PreparationTask[] = [];
  const routeSummary: string[] = [];
  let onTimeCount = 0;
  let completedCount = 0;

  for (const { teamId, nodes } of teamRoutes) {
    if (nodes.length === 0) continue;
    const sim = simulate(scene, nodes, departMs, priorityNodes);
    routeSummary.push(`${teamId}: ${c.depot.depot_id}→${nodes.join('→')}（${hhmmIn8(departMs)} 出发）`);
    for (const stop of sim.stops) {
      const deadlineIso = c.task_deadlines[stop.fieldId];
      const taskId = `task-${stop.node.toLowerCase()}`;
      if (stop.served) {
        const slackS = Math.round((ms(deadlineIso) - stop.endMs) / 1000);
        tasks.push({
          task_id: taskId,
          field_id: stop.fieldId,
          team_id: teamId,
          planned_start: isoIn8(stop.startMs),
          planned_end: isoIn8(stop.endMs),
          deadline: deadlineIso,
          slack_s: slackS,
          status: 'scheduled',
          reason: `演示推算：${teamId} ${hhmmIn8(departMs)} 出发，行驶 ${stop.travelS / 60} 分，服务 ${(c.task_durations_s[stop.fieldId] ?? 0) / 60} 分；${hhmmIn8(stop.endMs)} 完成（本地算术，非云端求解）。`,
        });
        onTimeCount += 1;
        completedCount += 1;
      } else {
        const why =
          stop.skipReason === 'blocked'
            ? `道路受阻（${c.blocked_edges.map((e) => `${e.from}–${e.to}`).join('、')}）：队伍不绕路，该田块不可达，未排程。`
            : `按当前路线最早 ${hhmmIn8(stop.endMs)} 完成，超过截止 ${hhmmIn8(ms(deadlineIso))}；演示约定超时任务不排程（与 C 夹具 task-c 一致）。`;
        tasks.push({
          task_id: taskId,
          field_id: stop.fieldId,
          team_id: null,
          planned_start: null,
          planned_end: null,
          deadline: deadlineIso,
          slack_s: null,
          status: 'unscheduled',
          reason: `演示推算：${why}`,
        });
      }
    }
  }

  for (const fieldId of locked) {
    const baseTask = baseResult?.preparation_tasks.find((t) => t.field_id === fieldId);
    const node = NODE_BY_FIELD[fieldId];
    tasks.push({
      task_id: baseTask?.task_id ?? `task-${node.toLowerCase()}`,
      field_id: fieldId,
      team_id: baseTask?.team_id ?? null,
      planned_start: baseTask?.planned_start ?? null,
      planned_end: baseTask?.planned_end ?? null,
      deadline: c.task_deadlines[fieldId],
      slack_s: baseTask?.slack_s ?? null,
      status: 'completed_locked',
      reason: '已完成锁定（user_input）；重算只安排未完成部分。',
    });
    completedCount += 1;
    if (baseTask && baseTask.slack_s !== null && baseTask.slack_s >= 0) onTimeCount += 1;
  }

  const order = Object.keys(NODE_BY_FIELD);
  tasks.sort((a, b) => order.indexOf(a.field_id) - order.indexOf(b.field_id));
  return { tasks, onTimeCount, completedCount, routeSummary };
}
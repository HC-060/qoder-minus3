import type { FeatureCollection, Feature, LineString } from 'geojson';
import type { Map as MLMap } from 'maplibre-gl';
import type { Field, Result, PreparationTask, WeatherSeries, Position, Scene } from '../contracts/types';
import { fieldCentroid, ms } from '../demo/demoData';
import type { ScenePresentation } from '../demo/datasets';

export type FieldState = 'pending' | 'active' | 'done' | 'late' | 'unscheduled' | 'locked' | 'unknown';

export const STATE_LABEL: Record<FieldState, string> = {
  pending: '待执行',
  active: '作业中',
  done: '按时完成',
  late: '超时完成',
  unscheduled: '未排程',
  locked: '已完成锁定',
  unknown: '未知',
};

const WEBGL_UNAVAILABLE_MESSAGE = 'WebGL 不可用：地图初始化失败。页面框架与任务面板仍可使用。';

export function tryInitializeMap(create: () => MLMap): { map: MLMap | null; error: string | null } {
  try {
    return { map: create(), error: null };
  } catch {
    return { map: null, error: WEBGL_UNAVAILABLE_MESSAGE };
  }
}

const HOUR_MS = 3_600_000;

export function taskStateAt(task: PreparationTask | undefined, timeMs: number): FieldState {
  if (!task) return 'unknown';
  if (task.status === 'unscheduled') return 'unscheduled';
  if (task.status === 'completed_locked') return 'locked';
  if (!task.planned_start || !task.planned_end) return 'unknown';
  if (timeMs < ms(task.planned_start)) return 'pending';
  if (timeMs < ms(task.planned_end)) return 'active';
  return ms(task.planned_end) <= ms(task.deadline) ? 'done' : 'late';
}

// 采用 B02 的逐小时阶梯显示。超出一小时、未覆盖或显式缺测时保留未知。
export function weatherFrameAt(weather: Pick<WeatherSeries, 'temperatures'>, timeMs: number) {
  let frame: { sampleAt: number; temperature: number | null } | null = null;
  for (const sample of weather.temperatures) {
    const at = ms(sample.valid_at);
    if (at <= timeMs && timeMs < at + HOUR_MS && (!frame || at > frame.sampleAt)) {
      frame = { sampleAt: at, temperature: sample.temperature_c };
    }
  }
  return frame;
}

export function playbackDomain(scene: Scene, weather: WeatherSeries, result: Result) {
  const windowStart = ms(scene.time_window.start_at);
  const windowEnd = ms(scene.time_window.end_at);
  const departure = ms(scene.constraints.departure_time);
  const samples = weather.temperatures.map((sample) => ms(sample.valid_at))
    .filter((at) => Number.isFinite(at) && at < windowEnd && at + HOUR_MS > windowStart);
  const taskEnds = result.preparation_tasks.flatMap((task) =>
    [ms(task.deadline), ...(task.planned_end ? [ms(task.planned_end)] : [])],
  );
  const start = Math.max(windowStart, Math.min(departure, ...samples));
  const end = Math.min(windowEnd, Math.max(departure, ...samples.map((at) => at + HOUR_MS), ...taskEnds));
  return start < end ? { start, end } : { start: windowStart, end: windowEnd };
}

export function fieldsFC(
  fields: Field[], result: Result, temperature: number | null, timeMs: number, selectedIds: string[],
): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: fields.map((field) => {
      const task = result.preparation_tasks.find((item) => item.field_id === field.field_id);
      return {
        type: 'Feature',
        properties: {
          field_id: field.field_id,
          state: taskStateAt(task, timeMs),
          selected: selectedIds.includes(field.field_id),
          temperature,
        },
        geometry: { type: 'Polygon', coordinates: field.geometry.coordinates },
      };
    }),
  };
}

type ScheduledTask = PreparationTask & { planned_start: string; planned_end: string };

function teamTasks(result: Result, fieldIds?: ReadonlySet<string>): Map<string, ScheduledTask[]> {
  const teams = new Map<string, ScheduledTask[]>();
  for (const task of result.preparation_tasks) {
    if (task.status !== 'scheduled' || !task.team_id || !task.planned_start || !task.planned_end) continue;
    if (fieldIds && !fieldIds.has(task.field_id)) continue;
    const tasks = teams.get(task.team_id) ?? [];
    tasks.push({ ...task, planned_start: task.planned_start, planned_end: task.planned_end });
    teams.set(task.team_id, tasks);
  }
  for (const tasks of teams.values()) tasks.sort((a, b) => ms(a.planned_start) - ms(b.planned_start));
  return teams;
}

export function fieldName(presentation: ScenePresentation, id: string): string {
  return presentation.fieldNodes[id] ?? id;
}

export function teamName(id: string): string {
  return /^team-\d+$/.test(id) ? `队 ${id.slice(5)}` : id;
}

export const EMPTY_FC: FeatureCollection = { type: 'FeatureCollection', features: [] };

export function routesFC(result: Result, fields: Field[], depot: Position | null): FeatureCollection {
  if (!depot) return EMPTY_FC;
  const byId = new Map(fields.map((field) => [field.field_id, fieldCentroid(field)]));
  const features: Feature<LineString>[] = [];
  for (const [teamId, tasks] of teamTasks(result)) {
    const stops = tasks.map((task) => byId.get(task.field_id)).filter((point) => point !== undefined);
    if (stops.length !== tasks.length) continue;
    features.push({
      type: 'Feature', properties: { team_id: teamId },
      geometry: { type: 'LineString', coordinates: [depot, ...stops] },
    });
  }
  return { type: 'FeatureCollection', features };
}

export function blockedEdgesFC(scene: Scene, fields: Field[], presentation: ScenePresentation): FeatureCollection {
  const coordinates = new Map<string, Position>();
  if (presentation.depot) coordinates.set(scene.constraints.depot.depot_id, presentation.depot);
  for (const field of fields) {
    const node = presentation.fieldNodes[field.field_id];
    if (node) coordinates.set(node, fieldCentroid(field));
  }
  const features: Feature<LineString>[] = [];
  for (const edge of scene.constraints.blocked_edges) {
    const from = coordinates.get(edge.from);
    const to = coordinates.get(edge.to);
    if (from && to) {
      features.push({ type: 'Feature', properties: { label: `${edge.from}–${edge.to}` }, geometry: { type: 'LineString', coordinates: [from, to] } });
    }
  }
  return { type: 'FeatureCollection', features };
}

export function teamSteps(result: Result, departureMs: number, timeMs: number, fieldIds?: ReadonlySet<string>) {
  return Array.from(teamTasks(result, fieldIds), ([teamId, tasks]) => {
    const nextIndex = tasks.findIndex((task) => timeMs < ms(task.planned_end));
    const index = nextIndex < 0 ? tasks.length - 1 : nextIndex;
    const task = tasks[index];
    const beforeTask = tasks[index - 1];
    const phase = timeMs < departureMs ? '待出发'
      : nextIndex < 0 ? '计划完成'
      : timeMs < ms(task.planned_start) ? '转场' : '作业中';
    return { teamId, task, beforeTask, phase };
  });
}

export function teamPositions(result: Result, fields: Field[], scene: Scene, depot: Position | null, timeMs: number) {
  if (!depot) return [];
  const byId = new Map(fields.map((field) => [field.field_id, fieldCentroid(field)]));
  const departMs = ms(scene.constraints.departure_time);
  return teamSteps(result, departMs, timeMs, new Set(byId.keys())).flatMap((step) => {
    const target = byId.get(step.task.field_id);
    const from = step.beforeTask ? byId.get(step.beforeTask.field_id) : depot;
    if (!target || !from) return [];
    let pos = target;
    if (step.phase === '待出发') pos = depot;
    if (step.phase === '转场') {
      const fromMs = step.beforeTask ? ms(step.beforeTask.planned_end) : departMs;
      const ratio = (timeMs - fromMs) / Math.max(1, ms(step.task.planned_start) - fromMs);
      const k = Math.max(0, Math.min(1, ratio));
      pos = [from[0] + (target[0] - from[0]) * k, from[1] + (target[1] - from[1]) * k];
    }
    return [{ ...step, pos }];
  });
}

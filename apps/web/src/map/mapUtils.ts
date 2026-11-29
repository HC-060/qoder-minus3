// 地图派生数据：田块状态、路线、队伍位置。全部由契约对象确定性推导，不引入新数值。
import type { FeatureCollection, Feature, LineString } from 'geojson';
import type { Map as MLMap } from 'maplibre-gl';
import type { Field, Result, PreparationTask, WeatherSeries, Position, Scene } from '../contracts/types';
import { fieldCentroid, DEPOT_COORD, NODE_BY_FIELD, ms } from '../demo/demoData';

export type FieldState = 'pending' | 'active' | 'done' | 'late' | 'unscheduled' | 'locked' | 'unknown';

export const STATE_LABEL: Record<FieldState, string> = {
  pending: '待执行',
  active: '进行中',
  done: '按时完成',
  late: '超时完成',
  unscheduled: '未排程',
  locked: '已完成锁定',
  unknown: '未知',
};

export const STATE_COLOR: Record<FieldState, string> = {
  pending: '#0072B2',
  active: '#E69F00',
  done: '#009E73',
  late: '#CC79A7',
  unscheduled: '#8C8C8C',
  locked: '#009E73',
  unknown: '#BDBDBD',
};

export const WEBGL_UNAVAILABLE_MESSAGE = 'WebGL 不可用：地图初始化失败。页面框架与任务面板仍可使用。';

export function tryInitializeMap(create: () => MLMap): { map: MLMap | null; error: string | null } {
  try {
    return { map: create(), error: null };
  } catch {
    return { map: null, error: WEBGL_UNAVAILABLE_MESSAGE };
  }
}

export function taskStateAt(task: PreparationTask | undefined, timeMs: number): FieldState {
  if (!task) return 'unknown';
  if (task.status === 'unscheduled') return 'unscheduled';
  if (task.status === 'completed_locked') return 'locked';
  if (!task.planned_start || !task.planned_end) return 'unknown';
  const s = ms(task.planned_start);
  const e = ms(task.planned_end);
  const d = ms(task.deadline);
  if (timeMs < s) return 'pending';
  if (timeMs < e) return 'active';
  return e <= d ? 'done' : 'late';
}

export function tempAt(weather: WeatherSeries, timeMs: number): number | null {
  const hit = weather.temperatures.find((t) => ms(t.valid_at) === timeMs);
  return hit ? hit.temperature_c : null;
}

export function fieldsFC(
  fields: Field[],
  result: Result,
  weather: WeatherSeries,
  timeMs: number,
  selectedIds: string[],
): FeatureCollection {
  const features: Feature[] = fields.map((f) => {
    const task = result.preparation_tasks.find((t) => t.field_id === f.field_id);
    const state = taskStateAt(task, timeMs);
    const temp = tempAt(weather, timeMs);
    return {
      type: 'Feature',
      properties: {
        field_id: f.field_id,
        label: NODE_BY_FIELD[f.field_id] ?? '?',
        state,
        selected: selectedIds.includes(f.field_id),
        tempLabel: temp === null ? '温度未知' : `${temp}°C`,
      },
      geometry: { type: 'Polygon', coordinates: f.geometry.coordinates },
    };
  });
  return { type: 'FeatureCollection', features };
}

function teamTasks(result: Result): Map<string, PreparationTask[]> {
  const teams = new Map<string, PreparationTask[]>();
  for (const t of result.preparation_tasks) {
    if (t.status !== 'scheduled' || !t.team_id || !t.planned_start) continue;
    const arr = teams.get(t.team_id) ?? [];
    arr.push(t);
    teams.set(t.team_id, arr);
  }
  for (const arr of teams.values()) arr.sort((a, b) => ms(a.planned_start!) - ms(b.planned_start!));
  return teams;
}

export function routesFC(result: Result, fields: Field[]): FeatureCollection {
  const byId = new Map(fields.map((f) => [f.field_id, f]));
  const features: Feature<LineString>[] = [];
  for (const [teamId, tasks] of teamTasks(result)) {
    const coords: Position[] = [DEPOT_COORD];
    for (const t of tasks) {
      const f = byId.get(t.field_id);
      if (f) coords.push(fieldCentroid(f));
    }
    if (coords.length >= 2) {
      features.push({
        type: 'Feature',
        properties: { team_id: teamId },
        geometry: { type: 'LineString', coordinates: coords },
      });
    }
  }
  return { type: 'FeatureCollection', features };
}

export interface TeamPosition {
  teamId: string;
  pos: Position;
  phase: string;
}

export function nodeCoords(fields: Field[]): Record<string, Position> {
  const out: Record<string, Position> = { O: DEPOT_COORD };
  for (const f of fields) {
    const node = NODE_BY_FIELD[f.field_id];
    if (node) out[node] = fieldCentroid(f);
  }
  return out;
}

export function blockedEdgesFC(scene: Scene, fields: Field[]): FeatureCollection {
  const coords = nodeCoords(fields);
  const features: Feature<LineString>[] = [];
  for (const e of scene.constraints.blocked_edges) {
    const a = coords[e.from];
    const b = coords[e.to];
    if (a && b) {
      features.push({ type: 'Feature', properties: { label: `${e.from}–${e.to}` }, geometry: { type: 'LineString', coordinates: [a, b] } });
    }
  }
  return { type: 'FeatureCollection', features };
}

export function teamPositions(result: Result, fields: Field[], scene: Scene, timeMs: number): TeamPosition[] {
  const byId = new Map(fields.map((f) => [f.field_id, f]));
  const departMs = ms(scene.constraints.departure_time);
  const out: TeamPosition[] = [];
  for (const [teamId, tasks] of teamTasks(result)) {
    const locatedTasks = tasks.flatMap((task) => {
      const field = byId.get(task.field_id);
      return field ? [{ task, centroid: fieldCentroid(field) }] : [];
    });
    if (locatedTasks.length === 0) continue;
    const centroids = locatedTasks.map((item) => item.centroid);
    const starts = locatedTasks.map((item) => ms(item.task.planned_start!));
    const ends = locatedTasks.map((item) => ms(item.task.planned_end!));
    let pos: Position = DEPOT_COORD;
    let phase = '待出发';
    if (timeMs >= departMs && timeMs < starts[0]) {
      const k = (timeMs - departMs) / Math.max(1, starts[0] - departMs);
      pos = lerpPos(DEPOT_COORD, centroids[0], k);
      phase = '转场';
    } else if (timeMs >= starts[0]) {
      let i = 0;
      while (i < locatedTasks.length - 1 && timeMs >= ends[i]) i += 1;
      if (timeMs < ends[i]) {
        if (timeMs < starts[i]) {
          const from = i === 0 ? DEPOT_COORD : centroids[i - 1];
          const k = (timeMs - (i === 0 ? departMs : ends[i - 1])) / Math.max(1, starts[i] - (i === 0 ? departMs : ends[i - 1]));
          pos = lerpPos(from, centroids[i], k);
          phase = '转场';
        } else {
          pos = centroids[i];
          phase = '作业中';
        }
      } else {
        pos = centroids[locatedTasks.length - 1];
        phase = '已完成';
      }
    }
    out.push({ teamId, pos, phase });
  }
  return out;
}

function lerpPos(a: Position, b: Position, k: number): Position {
  const t = Math.max(0, Math.min(1, k));
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

export const EMPTY_FC: FeatureCollection = { type: 'FeatureCollection', features: [] };

// 时间轴域：优先用当前 WeatherSeries 的有效时刻；无序列则回退演示窗口。
export function weatherDomain(weather: WeatherSeries): { start: number; end: number } {
  const ts = weather.temperatures.map((p) => ms(p.valid_at)).filter((n) => Number.isFinite(n));
  if (ts.length >= 2) {
    const min = Math.min(...ts);
    const max = Math.max(...ts);
    return { start: min, end: max > min ? max : min + 3600_000 };
  }
  return { start: ms('2026-11-25T17:00:00+08:00'), end: ms('2026-11-25T21:00:00+08:00') };
}
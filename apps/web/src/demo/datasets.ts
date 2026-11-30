import type { Artifact, Field, Position, Result, Run, Scene, WeatherSeries } from '../contracts/types';
import {
  baselineReport, checkObject, fixtureArtifact, fixtureResult, fixtureRun, fixtureScene, fixtureWeather,
} from '../contracts/fixtures';
import type { ContractCheck } from '../contracts/fixtures';
import { demoFields, DEPOT_COORD, NODE_BY_FIELD } from './demoData';
import b02YudongInput from '../../../../data/catalog/b01/b02-yudong-input.json' with { type: 'json' };

export type DatasetId = 'demo' | 'yudong';

export interface ScenePresentation {
  depot: Position | null;
  fieldNodes: Readonly<Record<string, string>>;
}

interface SceneBundle {
  scene: Scene;
  fields: Field[];
  weather_series: WeatherSeries;
  terrain: B01Terrain | null;
  presentation?: { depot_id: string; depot_coordinates: Position; field_nodes: Record<string, string> };
}

export interface B01Terrain {
  tile: string;
  vertical_datum: string;
  min_m: number;
  p05_m: number;
  median_m: number;
  p95_m: number;
  max_m: number;
  p95_minus_p05_m: number;
}

export interface LoadedDataset {
  scene: Scene;
  fields: Field[];
  weather: WeatherSeries;
  terrain: B01Terrain | null;
  presentation: ScenePresentation;
  base: { result: Result; run: Run; artifact: Artifact; checks: ContractCheck[]; label: string };
}

export const DEMO_DATASET: LoadedDataset = {
  scene: fixtureScene,
  fields: demoFields,
  weather: fixtureWeather,
  terrain: null,
  presentation: { depot: DEPOT_COORD, fieldNodes: NODE_BY_FIELD },
  base: { result: fixtureResult, run: fixtureRun, artifact: fixtureArtifact, checks: baselineReport, label: '杭州基线 · 合成演练' },
};

function sceneInputFingerprint(scene: Scene) {
  return {
    departure_time: scene.constraints.departure_time,
    time_window: scene.time_window,
    team_count: scene.constraints.team_count,
    blocked_edges: scene.constraints.blocked_edges,
    completed_tasks: scene.constraints.completed_tasks,
  };
}

export function b02ResultMatchesScene(result: Result, scene: Scene): boolean {
  const baseline = b02YudongInput.scene as unknown as Scene;
  const locked = result.preparation_tasks.filter((task) => task.status === 'completed_locked').map((task) => task.field_id).sort();
  return result.input_summary.scene_id === scene.scene_id &&
    result.input_summary.revision === scene.revision &&
    JSON.stringify(sceneInputFingerprint(scene)) === JSON.stringify(sceneInputFingerprint(baseline)) &&
    result.metrics.team_count === baseline.constraints.team_count &&
    JSON.stringify(locked) === JSON.stringify([...baseline.constraints.completed_tasks].sort());
}

async function fetchJson<T>(path: string): Promise<T> {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`历史回放文件暂不可用（HTTP ${response.status}）`);
  return (await response.json()) as T;
}

export async function loadDataset(id: DatasetId): Promise<LoadedDataset> {
  if (id === 'demo') return DEMO_DATASET;
  const [bundle, result] = await Promise.all([
    fetchJson<SceneBundle>('/scenes/b01-yudong.json'),
    fetchJson<Result>('/scenes/b02-yudong-result.json'),
  ]);
  const { scene, fields, weather_series: weather, terrain } = bundle;
  const checks = [
    checkObject('scene', scene, 'B02 回放场景'),
    checkObject('weather-series', weather, 'ERA5-Land 格点序列'),
    checkObject('result', result, 'B02 回放结果'),
    ...fields.map((field) => checkObject('field', field)),
  ];
  const problem = checks.find((check) => !check.ok);
  if (problem) throw new Error(`豫东数据校验失败（${problem.name}）`);
  const ids = new Set(fields.map((field) => field.field_id));
  const taskIds = new Set(result.preparation_tasks.map((task) => task.field_id));
  if (
    !b02ResultMatchesScene(result, scene) ||
    ids.size !== scene.field_refs.length ||
    ids.size !== taskIds.size ||
    result.preparation_tasks.length !== ids.size ||
    scene.field_refs.some(({ field_id }) => !ids.has(field_id) || !taskIds.has(field_id)) ||
    result.preparation_tasks.some((task) =>
      Date.parse(task.deadline) !== Date.parse(scene.constraints.task_deadlines[task.field_id]) ||
      (task.planned_start !== null && Date.parse(task.planned_start) < Date.parse(scene.constraints.departure_time)),
    )
  ) {
    throw new Error('豫东场景、田块或排程版本不一致');
  }

  const run: Run = {
    run_id: result.run_id,
    request_id: result.input_summary.request_id,
    scene_id: scene.scene_id,
    revision: scene.revision,
    operation: result.input_summary.operation,
    status: 'completed',
    started_at: null,
    ended_at: null,
    execution_environment: { runtime: 'b02-compute', version: '0.1.0' },
    missing_reasons: { started_at: '离线回放未附执行时间。', ended_at: '离线回放未附执行时间。' },
    error: null,
    data_kind: result.data_kind,
  };
  const artifact: Artifact = {
    artifact_id: result.schedule.artifact_ref.artifact_id,
    purpose: 'preparation_schedule',
    format: 'application/json',
    controlled_read_url: '',
    byte_count: null,
    checksum: { algorithm: 'sha256', value: null },
    source_run_id: run.run_id,
    valid_until: null,
    missing_reasons: { byte_count: '离线结果未附受控文件。', checksum_value: '无文件可校验。', valid_until: '无有效期。' },
    data_kind: result.data_kind,
  };
  const presentation = bundle.presentation;
  if (!presentation?.field_nodes || fields.some((field) => !presentation.field_nodes[field.field_id])) {
    throw new Error('豫东回放文件与当前前端版本不一致');
  }
  const bounds = aoiBounds(scene);
  const coordinates = presentation.depot_coordinates;
  const depot = presentation.depot_id === scene.constraints.depot.depot_id &&
    coordinates?.length === 2 &&
    coordinates.every((coordinate, i) => Number.isFinite(coordinate) && coordinate >= bounds[0][i] && coordinate <= bounds[1][i])
    ? coordinates
    : null;
  return {
    scene, fields, weather, terrain,
    presentation: { depot, fieldNodes: presentation.field_nodes },
    base: { result, run, artifact, checks, label: '豫东 · B02 历史回放' },
  };
}

type Bounds = [Position, Position];

function coordinateBounds(points: Position[]): Bounds {
  return points.reduce<Bounds>(([[west, south], [east, north]], [lon, lat]) => [
    [Math.min(west, lon), Math.min(south, lat)],
    [Math.max(east, lon), Math.max(north, lat)],
  ], [[Infinity, Infinity], [-Infinity, -Infinity]]);
}

export function aoiBounds(scene: Scene): Bounds {
  return coordinateBounds(scene.aoi.coordinates[0]);
}

export function fieldsBounds(fields: Field[], depot: Position | null = null): Bounds | null {
  const points = fields.flatMap((field) => field.geometry.coordinates.flat());
  if (depot) points.push(depot);
  return points.length > 0 ? coordinateBounds(points) : null;
}

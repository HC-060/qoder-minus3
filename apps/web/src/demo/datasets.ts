// 场景数据：从 public/scenes/*.json 异步加载（运行时可替换，不必重新打包）。
// 杭州（演示）：保持原有合成夹具，不打包变化；豫东：B01 真实数据包 + 可选 B02 结果。
import type { Field, WeatherSeries, Scene, Result, Run, Artifact } from '../contracts/types';
import { fixtureScene, fixtureResult, fixtureRun, fixtureArtifact, baselineReport, fixtureWeather } from '../contracts/fixtures';
import type { ContractCheck } from '../contracts/fixtures';
import { demoFields, ms, nowIsoLocal } from './demoData';
import b02YudongInput from '../../../../data/catalog/b01/b02-yudong-input.json' with { type: 'json' };

export type DatasetId = 'demo' | 'yudong';

export interface SceneBundle {
  scene: Scene;
  fields: Field[];
  weather_series: WeatherSeries;
  result: Result | null;
  terrain: B01Terrain | null;
  meta: Record<string, unknown>;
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
  base: { result: Result; run: Run; artifact: Artifact; checks: ContractCheck[]; label: string };
}

export function sceneInputFingerprint(scene: Scene) {
  return {
    departure_time: scene.constraints.departure_time,
    time_window: scene.time_window,
    team_count: scene.constraints.team_count,
    blocked_edges: scene.constraints.blocked_edges,
    completed_tasks: scene.constraints.completed_tasks,
  };
}

export function b02ResultMatchesScene(result: Result, scene: Scene): boolean {
  const sample = b02YudongInput.scene as unknown as Scene;
  return result.input_summary?.scene_id === scene.scene_id &&
    result.input_summary?.revision === scene.revision &&
    JSON.stringify(sceneInputFingerprint(scene)) === JSON.stringify(sceneInputFingerprint(sample)) &&
    result.metrics?.team_count === sample.constraints.team_count &&
    JSON.stringify(
      result.preparation_tasks
        .filter((task) => task.status === 'completed_locked')
        .map((task) => task.field_id)
        .sort(),
    ) === JSON.stringify([...sample.constraints.completed_tasks].sort());
}

async function fetchJson<T>(path: string): Promise<T> {
  const resp = await fetch(path);
  if (!resp.ok) throw new Error(`加载场景失败 ${path}：HTTP ${resp.status}`);
  return (await resp.json()) as T;
}

// 豫东基线：若 public/scenes 中存在 b02-yudong-result.json，则用它；否则构造"数据包预览"Result。
async function yudongBaseline(bundle: SceneBundle): Promise<LoadedDataset['base']> {
  let result: Result | null = bundle.result && b02ResultMatchesScene(bundle.result, bundle.scene)
    ? bundle.result
    : null;
  let run: Run | null = null;
  let artifact: Artifact | null = null;
  let checks: ContractCheck[] = [];

  if (!result) {
    try {
      // B02 结果文件顶层即 Result（或包在 {result} 里），两者都兼容。
      const raw = await fetchJson<Result | { result?: Result }>('/scenes/b02-yudong-result.json');
      const candidate = (raw as { result?: Result }).result ?? (raw as Result);
      // scene_id 必须与当前场景一致，否则不采用（避免 scene_mismatch）。
      if (candidate && candidate.result_id && b02ResultMatchesScene(candidate, bundle.scene)) {
        result = candidate;
        run = null;
        artifact = null;
      }
    } catch {
      // 尚无 B02 结果：正常回落
    }
  }

  if (result) {
    const runOk: Run = run ?? {
      run_id: result.run_id,
      request_id: result.input_summary?.request_id ?? 'b02',
      scene_id: result.input_summary?.scene_id ?? 'b02-yudong-replay-20240122',
      revision: result.input_summary?.revision ?? 1,
      operation: result.input_summary?.operation ?? 'plan_preparation',
      status: 'completed',
      started_at: null,
      ended_at: null,
      execution_environment: { runtime: 'b02-compute', version: '0.1.0' },
      error: null,
      missing_reasons: { started_at: '离线结果，无运行时间戳。', ended_at: '离线结果，无运行时间戳。' },
      data_kind: result.data_kind,
    };
    const art: Artifact = artifact ?? {
      artifact_id: result.schedule?.artifact_ref?.artifact_id ?? 'b02-artifact',
      purpose: 'preparation_schedule',
      format: 'application/json',
      controlled_read_url: '',
      byte_count: null,
      checksum: { algorithm: 'sha256', value: null },
      source_run_id: runOk.run_id,
      valid_until: null,
      missing_reasons: { byte_count: '离线结果未附文件。', checksum_value: '无文件可校验。', valid_until: '无有效期。' },
      data_kind: result.data_kind,
    };
    return { result, run: runOk, artifact: art, checks, label: `r${bundle.scene.revision} 基线 · 豫东 B02 结果` };
  }

  // 无结果：数据包预览（全未排程，如实标注）
  const scene = bundle.scene;
  const now = nowIsoLocal();
  const tasks = bundle.fields.map((f, i) => ({
    task_id: `task-${String.fromCharCode(97 + i)}`,
    field_id: f.field_id,
    team_id: null as string | null,
    planned_start: null as string | null,
    planned_end: null as string | null,
    deadline: scene.constraints.task_deadlines[f.field_id],
    slack_s: null as number | null,
    status: 'unscheduled' as const,
    reason: '数据包不含排程结果（等待 b02-yudong-result.json）。',
  }));
  const missingReasons: Record<string, string> = {
    temperature_variable: '数据包仅有格点序列，未做田块级温度评估。',
    elevation_m: '未执行高度统计。',
    t_min_c: '未执行温度评估。',
    threshold_c: '未提供有依据阈值，不用 0 代替缺失。',
    threshold_source: '阈值为 null，因此无阈值依据。',
    below_threshold_duration_s: '阈值与温度评估缺失，不计算积分。',
    missing_fraction: '未执行温度评估，不编造完整率。',
    spatial_representativeness: '未执行空间温度评估。',
    solver_version: '无排程，未运行求解器。',
    proof_reference: '无求解器证明。',
  };
  for (const t of tasks) {
    missingReasons[`${t.task_id}.planned_start`] = '数据包不含排程。';
    missingReasons[`${t.task_id}.planned_end`] = '数据包不含排程。';
    missingReasons[`${t.task_id}.slack_s`] = '数据包不含排程。';
  }
  const preview: Result = {
    result_id: 'b01-yudong-result-absent',
    run_id: 'b01-yudong-data-only',
    input_summary: { request_id: 'b01-data-package', scene_id: scene.scene_id, revision: 1, operation: 'data_package_preview' },
    spatial_layers: [],
    curves: [],
    schedule: { artifact_ref: { artifact_id: 'b01-yudong-schedule-absent' } },
    preparation_tasks: tasks,
    metrics: {
      team_count: scene.constraints.team_count,
      completed_task_count: 0,
      on_time_task_count: 0,
      temperature_variable: null,
      elevation_m: null,
      t_min_c: null,
      threshold_c: null,
      threshold_source: null,
      below_threshold_duration_s: null,
      intervals: [],
      missing_fraction: null,
      spatial_representativeness: null,
    },
    quality: {
      quality_status: 'insufficient_data',
      quality_note: 'B01 豫东数据包预览：FTW 2024 遥感推断田块 + ERA5-Land 24 小时气温 + Copernicus DEM 统计；不含排程/温度评估。占位算法，待 B 替换。',
    },
    solver: { solver_status: 'not_run', solver_version: null, objective_value: null, limitations: ['数据包不含排程结果。'], proof_reference: null },
    assumptions: scene.assumptions,
    sources: [
      { data_kind: 'remote_sensing_inference', processing_type: 'b01_ftw_2024_probe', version: String(bundle.meta.collection ?? 'ftw-s2-2024'), retrieved_at: String(bundle.meta.retrieved_at ?? now) },
      { data_kind: 'reanalysis', processing_type: 'b01_era5_land_hourly', version: bundle.weather_series.method_version ?? '1.0.0', retrieved_at: bundle.weather_series.retrieved_at ?? now },
    ],
    missing_reasons: missingReasons,
    data_kind: 'remote_sensing_inference',
  };
  const previewRun: Run = {
    run_id: 'b01-yudong-data-only',
    request_id: 'b01-data-package',
    scene_id: scene.scene_id,
    revision: 1,
    operation: 'data_package_preview',
    status: 'completed',
    started_at: null,
    ended_at: null,
    execution_environment: { runtime: 'b01_data_package', version: '0.1.0' },
    error: null,
    missing_reasons: { started_at: '数据包预览，未运行任务。', ended_at: '数据包预览，未运行任务。' },
    data_kind: 'remote_sensing_inference',
  };
  const previewArtifact: Artifact = {
    artifact_id: 'b01-yudong-schedule-absent',
    purpose: 'preparation_schedule',
    format: 'application/json',
    controlled_read_url: '',
    byte_count: null,
    checksum: { algorithm: 'sha256', value: null },
    source_run_id: previewRun.run_id,
    valid_until: null,
    missing_reasons: { byte_count: '数据包不含排程文件。', checksum_value: '无文件可校验。', valid_until: '无有效期。' },
    data_kind: 'remote_sensing_inference',
  };
  return { result: preview, run: previewRun, artifact: previewArtifact, checks, label: 'r1 基线 · B01 豫东数据包' };
}

export async function loadDataset(id: DatasetId): Promise<LoadedDataset> {
  if (id === 'yudong') {
    const bundle = await fetchJson<SceneBundle>('/scenes/b01-yudong.json');
    const base = await yudongBaseline(bundle);
    return { scene: bundle.scene, fields: bundle.fields, weather: bundle.weather_series, terrain: bundle.terrain, base };
  }
  return {
    scene: fixtureScene,
    fields: demoFields,
    weather: fixtureWeather,
    terrain: null,
    base: { result: fixtureResult, run: fixtureRun, artifact: fixtureArtifact, checks: baselineReport, label: 'r1 基线 · C 合成夹具' },
  };
}

export function datasetCenter(id: DatasetId): { center: [number, number]; zoom: number } {
  if (id === 'yudong') return { center: [114.49, 34.65], zoom: 15 };
  return { center: [120, 30], zoom: 14.2 };
}

export function aoiBounds(scene: Scene): [[number, number], [number, number]] {
  const ring = scene.aoi.coordinates[0];
  const xs = ring.map((p) => p[0]);
  const ys = ring.map((p) => p[1]);
  return [
    [Math.min(...xs), Math.min(...ys)],
    [Math.max(...xs), Math.max(...ys)],
  ];
}

// 多个田块 Polygon 的并集外包框（切换场景时用它 fitBounds，保证三个田块都在视野内）。
export function fieldsBounds(fields: Field[]): [[number, number], [number, number]] | null {
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  for (const f of fields) {
    for (const ring of f.geometry.coordinates) {
      for (const [lon, lat] of ring) {
        if (lon < minLon) minLon = lon;
        if (lat < minLat) minLat = lat;
        if (lon > maxLon) maxLon = lon;
        if (lat > maxLat) maxLat = lat;
      }
    }
  }
  if (!Number.isFinite(minLon) || !Number.isFinite(minLat)) return null;
  return [
    [minLon, minLat],
    [maxLon, maxLat],
  ];
}

export function datasetTimeWindowMs(scene: Scene): number {
  return ms(scene.time_window.start_at);
}
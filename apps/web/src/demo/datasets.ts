// 数据集：默认合成演示场景（fixture-three-fields）与 B01 豫东真实数据包。
// 豫东：FTW 2024 遥感推断田块 + ERA5-Land 逐时气温（reanalysis）+ Copernicus DEM 统计，均带来源。
// 注意：豫东田块是遥感推断边界，不是经营边界；作物/阶段仍 unknown。
import type { Field, WeatherSeries, Scene, Result, Run, Artifact } from '../contracts/types';
import { fixtureScene } from '../contracts/fixtures';
import { demoFields, nowIsoLocal } from '../demo/demoData';
import yudongRaw from '../data/b01/yudong.json';

export type DatasetId = 'demo' | 'yudong';

export interface B01Package {
  region: string;
  bounds_wgs84: [number, number, number, number];
  fields: {
    field_samples: { field: Field; ftw_score: number; ftw_area_m2: number }[];
    collection: string;
    license: string;
    item_url: string;
    retrieved_at: string;
  };
  terrain: {
    tile: string;
    url: string;
    horizontal_crs: string;
    vertical_datum: string;
    min_m: number;
    p05_m: number;
    median_m: number;
    p95_m: number;
    max_m: number;
    p95_minus_p05_m: number;
  };
  weather: {
    requested_lon_lat: [number, number];
    native_grid_spacing_deg: number;
    expected_hour_count?: number;
    valid_hour_count?: number;
    min_c?: number;
    max_c?: number;
    weather_series: WeatherSeries;
  };
}

export const yudongPackage = yudongRaw as unknown as B01Package;

export function yudongFields(): Field[] {
  return yudongPackage.fields.field_samples.map((s) => s.field);
}

export function yudongWeather(): WeatherSeries {
  return yudongPackage.weather.weather_series;
}

/** 由豫东数据包构造一个 Scene（契约六对象之一），用于地图/研究与 demo 场景同构。 */
export function yudongScene(): Scene {
  const fields = yudongFields();
  const b = yudongPackage.bounds_wgs84;
  const weather = yudongWeather();
  const nodeOf = (i: number) => String.fromCharCode(65 + i);
  const durations: Record<string, number> = {};
  const deadlines: Record<string, string> = {};
  const matrix: Record<string, Record<string, number>> = {};
  const nodes = ['O', ...fields.map((_, i) => nodeOf(i))];
  for (const n of nodes) {
    matrix[n] = {};
    for (const m of nodes) matrix[n][m] = n === m ? 0 : n === 'O' || m === 'O' ? 600 : 600;
  }
  fields.forEach((f, i) => {
    durations[f.field_id] = 1200 + i * 600;
    const t = new Date('2024-01-22T18:00:00+08:00').getTime() + i * 3600_000;
    deadlines[f.field_id] = new Date(t).toISOString().replace('.000Z', 'Z');
  });
  const aoi: Scene['aoi'] = {
    type: 'Polygon',
    coordinates: [[[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]], [b[0], b[1]]]],
  };
  return {
    ...fixtureScene,
    scene_id: 'b01-yudong',
    revision: 1,
    parent_revision: null,
    aoi,
    time_window: {
      start_at: weather.valid_times[0] ?? '2024-01-22T00:00:00Z',
      end_at: weather.valid_times[weather.valid_times.length - 1] ?? '2024-01-22T23:00:00Z',
    },
    field_refs: fields.map((f) => ({ field_id: f.field_id })),
    data_sources: [
      {
        source_id: 'b01-yudong-sources',
        data_kind: 'remote_sensing_inference',
        processing_type: 'b01_ftw_2024_probe',
        version: yudongPackage.fields.collection,
        retrieved_at: yudongPackage.fields.retrieved_at,
      },
      {
        source_id: 'b01-era5-land',
        data_kind: 'reanalysis',
        processing_type: 'b01_era5_land_hourly',
        version: weather.method_version ?? 'b01-era5-land-hourly-utc-1.0.0',
        retrieved_at: weather.retrieved_at ?? '2026-11-29T04:41:24Z',
      },
    ],
    constraints: {
      ...fixtureScene.constraints,
      team_count: 1,
      departure_time: '2024-01-22T17:00:00+08:00',
      depot: { depot_id: 'O' },
      task_durations_s: durations,
      task_deadlines: deadlines,
      travel_time_matrix_s: matrix,
      blocked_edges: [],
      completed_tasks: [],
      constraint_provenance: Object.fromEntries(
        Object.keys(fixtureScene.constraints.constraint_provenance).map((k) => [
          k,
          { source_id: 'b01-yudong-sources', is_demo_assumption: true },
        ]),
      ),
    },
    assumptions: [
      'B01 豫东真实数据包：FTW 2024 遥感推断田块（CC-BY-4.0）+ ERA5-Land 逐时气温（reanalysis）+ Copernicus DEM 统计。',
      '田块为遥感推断边界，非经营边界；作物/阶段 unknown；面积以本地 UTM 重新计算。',
      '任务时长/截止/旅行时间为演示假设，不是农事常数；排程若非云端结果则为本地演示推算。',
    ],
    data_kind: 'remote_sensing_inference',
  };
}

// 豫东基线 Run/Result/Artifact：数据包只含田块/气象/地形，没有排程结果。
// 构造合法但"全未排程"的 Result，并在 quality_note/assumptions 明确说明，避免伪装成计算结果。
export function yudongBaseline(): { result: Result; run: Run; artifact: Artifact } {
  const scene = yudongScene();
  const fields = yudongFields();
  const weather = yudongWeather();
  const runId = 'b01-yudong-data-only';
  const artifactId = 'b01-yudong-schedule-absent';
  const now = nowIsoLocal();
  const tasks = fields.map((f, i) => ({
    task_id: `task-${String.fromCharCode(97 + i)}`,
    field_id: f.field_id,
    team_id: null as string | null,
    planned_start: null as string | null,
    planned_end: null as string | null,
    deadline: scene.constraints.task_deadlines[f.field_id],
    slack_s: null as number | null,
    status: 'unscheduled' as const,
    reason: 'B01 数据包不含排程结果；进入后可提交推演或使用本地演示推算。',
  }));
  const metricsReasons: Record<string, string> = {
    temperature_variable: '未执行温度评估（数据包仅有格点序列，未做田块匹配与阈值）。',
    elevation_m: '未执行高度统计。',
    t_min_c: '未执行温度评估。',
    threshold_c: '未提供有依据阈值，不用 0 代替缺失。',
    threshold_source: '阈值为 null，因此无阈值依据。',
    below_threshold_duration_s: '阈值与温度评估缺失，不计算积分。',
    missing_fraction: '未执行温度评估，不编造完整率。',
    spatial_representativeness: '未执行空间温度评估。',
    solver_version: '数据包不含排程，未运行求解器。',
    proof_reference: '无求解器证明。',
  };
  for (const t of tasks) {
    metricsReasons[`${t.task_id}.planned_start`] = '数据包不含排程。';
    metricsReasons[`${t.task_id}.planned_end`] = '数据包不含排程。';
    metricsReasons[`${t.task_id}.slack_s`] = '数据包不含排程。';
  }
  const result: Result = {
    result_id: 'b01-yudong-result-absent',
    run_id: runId,
    input_summary: { request_id: 'b01-data-package', scene_id: scene.scene_id, revision: 1, operation: 'data_package_preview' },
    spatial_layers: [],
    curves: [],
    schedule: { artifact_ref: { artifact_id: artifactId } },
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
      quality_note:
        'B01 豫东数据包预览：含 FTW 2024 遥感推断田块（3 个完整多边形）、ERA5-Land 24 小时气温、Copernicus DEM 统计；不含排程/温度评估结果。占位算法待 B 替换。',
    },
    solver: {
      solver_status: 'not_run',
      solver_version: null,
      objective_value: null,
      limitations: ['数据包不含排程结果，未运行求解器。'],
      proof_reference: null,
    },
    assumptions: scene.assumptions,
    sources: [
      { data_kind: 'remote_sensing_inference', processing_type: 'b01_ftw_2024_probe', version: yudongPackage.fields.collection, retrieved_at: yudongPackage.fields.retrieved_at },
      { data_kind: 'reanalysis', processing_type: 'b01_era5_land_hourly', version: weather.method_version ?? '1.0.0', retrieved_at: weather.retrieved_at ?? now },
    ],
    missing_reasons: metricsReasons,
    data_kind: 'remote_sensing_inference',
  };
  const run: Run = {
    run_id: runId,
    request_id: 'b01-data-package',
    scene_id: scene.scene_id,
    revision: 1,
    operation: 'data_package_preview',
    status: 'completed',
    started_at: null,
    ended_at: null,
    execution_environment: { runtime: 'b01_data_package', version: yudongPackage.fields.collection },
    error: null,
    missing_reasons: { started_at: '数据包预览，未运行任务。', ended_at: '数据包预览，未运行任务。' },
    data_kind: 'remote_sensing_inference',
  };
  const artifact: Artifact = {
    artifact_id: artifactId,
    purpose: 'preparation_schedule',
    format: 'application/json',
    controlled_read_url: '',
    byte_count: null,
    checksum: { algorithm: 'sha256', value: null },
    source_run_id: runId,
    valid_until: null,
    missing_reasons: { byte_count: '数据包不含排程文件。', checksum_value: '无文件可校验。', valid_until: '无有效期。' },
    data_kind: 'remote_sensing_inference',
  };
  return { result, run, artifact };
}

export function datasetMeta(id: DatasetId) {
  if (id === 'yudong') {
    const p = yudongPackage;
    return {
      label: '豫东',
      scene: yudongScene(),
      fields: yudongFields(),
      weather: yudongWeather(),
      center: [ (p.bounds_wgs84[0] + p.bounds_wgs84[2]) / 2, (p.bounds_wgs84[1] + p.bounds_wgs84[3]) / 2 ] as [number, number],
      zoom: 15,
      terrain: p.terrain,
      bounds: p.bounds_wgs84,
    };
  }
  return {
    label: '合成演示',
    scene: fixtureScene,
    fields: demoFields,
    weather: undefined as WeatherSeries | undefined,
    center: [120, 30] as [number, number],
    zoom: 14.2,
    terrain: null,
    bounds: [119.99, 29.99, 120.01, 30.01] as [number, number, number, number],
  };
}
// 契约 v0.1（r4.1）六对象 TS 类型，逐字段对应 contracts/v0.1/schemas/*.schema.json。
// 单位：°C / 秒 / 米 / m²；时间 ISO 8601 带时区；缺失 null + 原因，0 不代替缺失。

export type DataKind =
  | 'observation'
  | 'forecast'
  | 'reanalysis'
  | 'remote_sensing_inference'
  | 'user_input'
  | 'synthetic';

export type Position = [number, number];

export interface Polygon {
  type: 'Polygon';
  coordinates: Position[][];
}

export interface Point {
  type: 'Point';
  coordinates: Position;
}

export interface SceneSource {
  source_id: string;
  data_kind: DataKind;
  processing_type: string;
  version: string;
  retrieved_at: string;
}

export interface FieldRef {
  field_id: string;
}

export interface Depot {
  depot_id: string;
}

export interface Edge {
  from: string;
  to: string;
}

export interface ConstraintProvenanceEntry {
  source_id: string;
  is_demo_assumption: boolean;
}

export interface Constraints {
  team_count: number;
  departure_time: string;
  depot: Depot;
  travel_time_source: string;
  duration_source: string;
  task_durations_s: Record<string, number>;
  task_deadlines: Record<string, string>;
  travel_time_matrix_s: Record<string, Record<string, number>>;
  blocked_edges: Edge[];
  completed_tasks: string[];
  material_capacity: Record<string, unknown> | null;
  priority_rule: string;
  constraint_provenance: Record<string, ConstraintProvenanceEntry>;
}

export interface Scene {
  schema_version: '0.1';
  scene_id: string;
  revision: number;
  parent_revision: number | null;
  aoi: Polygon;
  time_window: { start_at: string; end_at: string };
  field_refs: FieldRef[];
  data_sources: SceneSource[];
  constraints: Constraints;
  assumptions: string[];
  data_kind?: string;
}

export interface FieldSource {
  source_id: string;
  data_kind: DataKind;
  processing_type: string;
  version: string;
  retrieved_at: string;
}

export interface Field {
  field_id: string;
  geometry: Polygon;
  geometry_source?: string;
  area_m2: number | null;
  area_method: string | null;
  area_crs: string | null;
  sources: FieldSource[];
  quality: { quality_note: string };
  crop: string;
  crop_source?: string;
  stage: string;
  stage_source?: string;
  missing_reasons: {
    area_m2?: string;
    area_method?: string;
    area_crs?: string;
  };
  data_kind?: string;
}

export interface WeatherSource {
  data_kind: DataKind;
  processing_type: string;
  version: string;
  retrieved_at: string;
}

export interface TemperaturePoint {
  valid_at: string;
  temperature_c: number | null;
  missing_reason?: string;
}

export interface ProcessingRecord {
  processing_type: string;
  version: string;
  performed_at: string;
  description: string;
}

export interface WeatherSeries {
  series_id: string;
  native_grid_id: string | null;
  native_grid_location: Point;
  native_grid_resolution_m: number | null;
  provider: string | null;
  dataset: string | null;
  dataset_version: string | null;
  source_url: string | null;
  license_ref: string | null;
  retrieved_at: string | null;
  issued_at: string | null;
  available_at: string | null;
  valid_times: string[];
  native_grid_elevation_m: number | null;
  target_elevation_m: number | null;
  elevation_processing: string | null;
  missing_fraction: number | null;
  method_version: string | null;
  temperature_variable: string;
  temperatures: TemperaturePoint[];
  processing_history: ProcessingRecord[];
  sources: WeatherSource[];
  missing_reasons: Record<string, string>;
  data_kind?: string;
}

export type RunStatus =
  | 'queued'
  | 'fetching'
  | 'computing'
  | 'validating'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface Run {
  run_id: string;
  request_id: string;
  scene_id: string;
  revision: number;
  operation: string;
  status: RunStatus;
  started_at: string | null;
  ended_at: string | null;
  execution_environment: { runtime: string; version: string };
  error?: Record<string, unknown> | null;
  missing_reasons?: { started_at?: string; ended_at?: string };
  data_kind?: string;
}

export interface ArtifactRef {
  artifact_id: string;
}

export type PreparationTaskStatus = 'scheduled' | 'unscheduled' | 'completed_locked';

export interface PreparationTask {
  task_id: string;
  field_id: string;
  team_id: string | null;
  planned_start: string | null;
  planned_end: string | null;
  deadline: string;
  slack_s: number | null;
  status: PreparationTaskStatus;
  reason: string;
}

export interface Interval {
  start_at: string;
  end_at: string;
}

export interface Metrics {
  team_count: number;
  completed_task_count: number;
  on_time_task_count: number;
  temperature_variable: string | null;
  elevation_m: number | null;
  t_min_c: number | null;
  threshold_c: number | null;
  threshold_source: string | null;
  below_threshold_duration_s: number | null;
  intervals: Interval[];
  missing_fraction: number | null;
  spatial_representativeness: string | null;
}

export interface ResultSource {
  data_kind: DataKind;
  processing_type: string;
  version: string;
  retrieved_at: string;
}

export interface Result {
  result_id: string;
  run_id: string;
  input_summary: {
    request_id: string;
    scene_id: string;
    revision: number;
    operation: string;
  };
  spatial_layers: ArtifactRef[];
  curves: ArtifactRef[];
  schedule: { artifact_ref: ArtifactRef };
  preparation_tasks: PreparationTask[];
  metrics: Metrics;
  quality: { quality_status: string; quality_note: string };
  solver: {
    solver_status: string;
    solver_version: string | null;
    objective_value: number | null;
    limitations: string[];
    proof_reference: string | null;
  };
  assumptions: string[];
  sources: ResultSource[];
  missing_reasons: Record<string, string>;
  data_kind?: string;
}

export interface Artifact {
  artifact_id: string;
  purpose: string;
  format: string;
  controlled_read_url: string;
  byte_count: number | null;
  checksum: { algorithm: string; value: string | null };
  source_run_id: string;
  valid_until: string | null;
  missing_reasons: {
    byte_count?: string;
    checksum_value?: string;
    valid_until?: string;
  };
  data_kind?: string;
}

// GoalProposal 不是六对象之一（README §1），按 07 §4 在 UI 内部使用。
export interface GoalProposal {
  goal_type: 'plan_preparation';
  selected_field_ids: string[];
  constraints: {
    team_count?: number;
    departure_time?: string;
  };
  priority_field_ids: string[];
  assumptions: string[];
  changes: string[];
  needs_clarification: string[];
}
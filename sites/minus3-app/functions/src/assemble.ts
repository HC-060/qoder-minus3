import type { PlaceholderOutput } from "./compute.ts";
import { parseIsoToEpoch } from "../../../../services/gateway/src/core/time.ts";

export interface AssembleInput {
  result_id: string;
  run_id: string;
  request_id: string;
  scene_id: string;
  revision: number;
  operation: string;
  scenario: string;
  notes: string;
  start_at: string;
  computed: PlaceholderOutput;
}

const REQUIRED_RESULT_KEYS = [
  "result_id",
  "run_id",
  "input_summary",
  "spatial_layers",
  "curves",
  "schedule",
  "preparation_tasks",
  "metrics",
  "quality",
  "solver",
  "assumptions",
  "sources",
  "missing_reasons",
] as const;
const TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(Z|[+-]\d{2}:\d{2})$/;
const PLACEHOLDER_VERSION = "placeholder-step-integration-v0.1";
const PLACEHOLDER_NOTICE =
  "占位算法，非 B 方法，待替换；不计算减产率/金额/保险";

/** Assemble a complete synthetic Result without adding contract fields. */
export function assembleResult(input: AssembleInput) {
  validateInput(input);
  const date = input.start_at.slice(0, 10);
  const at = (hour: number, minute: number) =>
    `${date}T${String(hour).padStart(2, "0")}:${
      String(minute).padStart(2, "0")
    }:00+08:00`;
  const regional = input.computed.regional;

  const result = {
    result_id: input.result_id,
    run_id: input.run_id,
    input_summary: {
      request_id: input.request_id,
      scene_id: input.scene_id,
      revision: input.revision,
      operation: input.operation,
    },
    spatial_layers: [],
    curves: [],
    schedule: { artifact_ref: { artifact_id: `${input.result_id}-schedule` } },
    preparation_tasks: [
      {
        task_id: "task-a",
        field_id: "field-a",
        team_id: "team-1",
        planned_start: at(18, 10),
        planned_end: at(18, 30),
        deadline: at(19, 0),
        slack_s: 1800,
        status: "scheduled",
        reason:
          "synthetic：O 18:00 出发，行驶 10 分钟，服务 20 分钟；18:30 完成。",
      },
      {
        task_id: "task-b",
        field_id: "field-b",
        team_id: "team-1",
        planned_start: at(18, 40),
        planned_end: at(19, 20),
        deadline: at(19, 30),
        slack_s: 600,
        status: "scheduled",
        reason:
          "synthetic：A 18:30 完成后行驶 10 分钟，服务 40 分钟；19:20 完成。",
      },
      {
        task_id: "task-c",
        field_id: "field-c",
        team_id: null,
        planned_start: null,
        planned_end: null,
        deadline: at(19, 0),
        slack_s: null,
        status: "unscheduled",
        reason:
          "synthetic：一队走 O→A→B 后最早 19:40 到 C，20:10 完成，超过 19:00 截止。",
      },
    ],
    metrics: {
      team_count: 1,
      completed_task_count: 2,
      on_time_task_count: 2,
      temperature_variable: "air_temperature",
      elevation_m: null,
      t_min_c: regional.t_min_c,
      threshold_c: input.computed.threshold_c,
      threshold_source: "情景假设，非作物实测阈值",
      below_threshold_duration_s: regional.duration_s,
      intervals: regional.intervals,
      missing_fraction: 0,
      spatial_representativeness:
        "占位算法：区域指标取最冷 field-c；非实测、非预报。",
    },
    quality: {
      quality_status: "partial",
      quality_note:
        `synthetic：${PLACEHOLDER_NOTICE}；占位方法版本 ${PLACEHOLDER_VERSION}。`,
    },
    solver: {
      solver_status: "feasible",
      solver_version: null,
      objective_value: 2,
      limitations: [
        `synthetic：${PLACEHOLDER_NOTICE}。`,
        "synthetic：排程沿用 07 §7 固定一队案例，未运行求解器，无最优性证明。",
      ],
      proof_reference: null,
    },
    assumptions: [
      "synthetic：占位算法，非实测、非预报。",
      `synthetic：场景 ${input.scenario}；阈值 ${input.computed.threshold_c}°C 为情景假设，非作物实测阈值。`,
      "synthetic：14 个整点值代表随后 1 小时；严格小于阈值计入，连续段合并。",
      ...(input.notes.trim().length > 0
        ? [`synthetic：Agent notes：${input.notes}`]
        : []),
    ],
    sources: [{
      data_kind: "synthetic",
      processing_type: "placeholder_pipeline",
      version: PLACEHOLDER_VERSION,
      retrieved_at: input.start_at,
    }],
    missing_reasons: {
      elevation_m: "占位算法未提供高程，未计算高度统计。",
      solver_version: "未运行求解器，占位积分由网关纯函数完成",
      proof_reference: "未获得求解器最优性证明。",
      "task-c.planned_start": "C 为 unscheduled，未分配开始时间。",
      "task-c.planned_end": "C 为 unscheduled，未分配结束时间。",
      "task-c.slack_s": "C 为 unscheduled，无法计算余量；按缺失保留 null。",
    },
    data_kind: "synthetic",
  };

  const keys = Object.keys(result);
  for (const required of REQUIRED_RESULT_KEYS) {
    if (!keys.includes(required)) {
      throw new TypeError(`Result is missing required key: ${required}`);
    }
  }
  return result;
}

function validateInput(input: AssembleInput): void {
  if (input === null || typeof input !== "object") {
    throw new TypeError("Assemble input must be an object");
  }
  for (
    const key of [
      "result_id",
      "run_id",
      "request_id",
      "scene_id",
      "operation",
      "scenario",
      "start_at",
    ] as const
  ) {
    if (typeof input[key] !== "string" || input[key].length === 0) {
      throw new TypeError(`${key} must be a non-empty string`);
    }
  }
  if (typeof input.notes !== "string") {
    throw new TypeError("notes must be a string");
  }
  if (!Number.isInteger(input.revision) || input.revision < 1) {
    throw new TypeError(
      "revision must be an integer greater than or equal to 1",
    );
  }
  if (
    !TIMESTAMP_PATTERN.test(input.start_at) ||
    parseIsoToEpoch(input.start_at) === null
  ) {
    throw new TypeError(
      "start_at must be a valid timezone-qualified timestamp",
    );
  }
  if (!isComputed(input.computed)) {
    throw new TypeError("computed placeholder output is incomplete or invalid");
  }
}

function isComputed(value: unknown): value is PlaceholderOutput {
  if (value === null || typeof value !== "object") return false;
  const computed = value as PlaceholderOutput;
  if (
    typeof computed.threshold_c !== "number" ||
    !Number.isFinite(computed.threshold_c)
  ) return false;
  if (
    typeof computed.start_at !== "string" ||
    !TIMESTAMP_PATTERN.test(computed.start_at) ||
    parseIsoToEpoch(computed.start_at) === null
  ) return false;
  if (
    computed.fields === null || typeof computed.fields !== "object" ||
    computed.regional === null || typeof computed.regional !== "object"
  ) return false;
  for (const fieldId of ["field-a", "field-b", "field-c"] as const) {
    if (!isFieldMetric(computed.fields[fieldId])) return false;
  }
  return isFieldMetric(computed.regional);
}

function isFieldMetric(value: unknown): value is PlaceholderOutput["regional"] {
  if (value === null || typeof value !== "object") return false;
  const metric = value as PlaceholderOutput["regional"];
  if (typeof metric.t_min_c !== "number" || !Number.isFinite(metric.t_min_c)) {
    return false;
  }
  if (!Number.isSafeInteger(metric.duration_s) || metric.duration_s < 0) {
    return false;
  }
  if (!Array.isArray(metric.intervals)) return false;
  let intervalDurationS = 0;
  for (const interval of metric.intervals) {
    if (
      interval === null || typeof interval !== "object" ||
      typeof interval.start_at !== "string" ||
      !TIMESTAMP_PATTERN.test(interval.start_at) ||
      typeof interval.end_at !== "string" ||
      !TIMESTAMP_PATTERN.test(interval.end_at)
    ) return false;
    const start = parseIsoToEpoch(interval.start_at);
    const end = parseIsoToEpoch(interval.end_at);
    if (start === null || end === null || end <= start) return false;
    intervalDurationS += (end - start) / 1000;
  }
  return intervalDurationS === metric.duration_s;
}

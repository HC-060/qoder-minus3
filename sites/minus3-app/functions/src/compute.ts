import { parseIsoToEpoch } from "../../../../services/gateway/src/core/time.ts";

export interface FieldOffsets {
  "field-a": number;
  "field-b": number;
  "field-c": number;
}

export interface PlaceholderInput {
  temperature_curve_c: number[];
  threshold_c?: number;
  field_offsets?: Partial<FieldOffsets>;
  start_at: string;
}

export interface PlaceholderInterval {
  start_at: string;
  end_at: string;
}

export interface PlaceholderFieldMetric {
  t_min_c: number;
  duration_s: number;
  intervals: PlaceholderInterval[];
}

export interface PlaceholderOutput {
  start_at: string;
  threshold_c: number;
  fields: Record<keyof FieldOffsets, PlaceholderFieldMetric>;
  regional: PlaceholderFieldMetric & { field_id: "field-c" };
}

const DEFAULT_OFFSETS: FieldOffsets = {
  "field-a": 0,
  "field-b": -0.6,
  "field-c": -1.2,
};
const PLUS_8_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+08:00$/;

/** Pure placeholder step integration over 14 hourly values. */
export function computePlaceholder(input: PlaceholderInput): PlaceholderOutput {
  if (input === null || typeof input !== "object") {
    throw new TypeError("Placeholder input must be an object");
  }
  if (
    !Array.isArray(input.temperature_curve_c) ||
    input.temperature_curve_c.length !== 14
  ) {
    throw new TypeError("temperature_curve_c must contain exactly 14 values");
  }
  for (const value of input.temperature_curve_c) {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new TypeError("temperature_curve_c values must be finite numbers");
    }
  }
  if (
    typeof input.start_at !== "string" || !PLUS_8_PATTERN.test(input.start_at)
  ) {
    throw new TypeError("start_at must be a second-precision +08:00 timestamp");
  }
  const startEpochMs = parseIsoToEpoch(input.start_at);
  if (startEpochMs === null) {
    throw new TypeError("start_at is not a valid calendar timestamp");
  }

  const threshold = input.threshold_c === undefined ? -2 : input.threshold_c;
  if (typeof threshold !== "number" || !Number.isFinite(threshold)) {
    throw new TypeError("threshold_c must be a finite number");
  }
  const offsets: FieldOffsets = { ...DEFAULT_OFFSETS };
  for (
    const fieldId of Object.keys(DEFAULT_OFFSETS) as Array<keyof FieldOffsets>
  ) {
    const supplied = input.field_offsets?.[fieldId];
    if (supplied !== undefined) {
      if (typeof supplied !== "number" || !Number.isFinite(supplied)) {
        throw new TypeError(`field_offsets.${fieldId} must be a finite number`);
      }
      offsets[fieldId] = supplied;
    }
  }

  const fields = {} as Record<keyof FieldOffsets, PlaceholderFieldMetric>;
  for (
    const fieldId of Object.keys(DEFAULT_OFFSETS) as Array<keyof FieldOffsets>
  ) {
    const values = input.temperature_curve_c.map((value) =>
      round(value + offsets[fieldId])
    );
    fields[fieldId] = integrate(values, threshold, startEpochMs);
  }

  return {
    start_at: input.start_at,
    threshold_c: threshold,
    fields,
    regional: { field_id: "field-c", ...fields["field-c"] },
  };
}

function integrate(
  values: number[],
  threshold: number,
  startEpochMs: number,
): PlaceholderFieldMetric {
  const intervals: PlaceholderInterval[] = [];
  let intervalStart: number | null = null;
  let belowHours = 0;

  for (let index = 0; index < values.length; index += 1) {
    const below = values[index]! < threshold;
    if (below) belowHours += 1;
    if (below && intervalStart === null) {
      intervalStart = startEpochMs + index * 3_600_000;
    }
    if (!below && intervalStart !== null) {
      intervals.push({
        start_at: formatPlus8(intervalStart),
        end_at: formatPlus8(startEpochMs + index * 3_600_000),
      });
      intervalStart = null;
    }
    if (below && index === values.length - 1 && intervalStart !== null) {
      intervals.push({
        start_at: formatPlus8(intervalStart),
        end_at: formatPlus8(startEpochMs + (index + 1) * 3_600_000),
      });
      intervalStart = null;
    }
  }

  return {
    t_min_c: round(Math.min(...values)),
    duration_s: belowHours * 3_600,
    intervals,
  };
}

function formatPlus8(epochMs: number): string {
  return new Date(epochMs + 8 * 3_600_000)
    .toISOString()
    .replace(/\.\d{3}Z$/, "+08:00");
}

function round(value: number): number {
  return Number(value.toFixed(6));
}

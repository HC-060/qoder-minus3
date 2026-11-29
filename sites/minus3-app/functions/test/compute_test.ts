import { computePlaceholder } from "../src/compute.ts";

const mildCurve = [
  1.4,
  1.0,
  0.6,
  0.1,
  -0.4,
  -0.7,
  -1.0,
  -0.9,
  -0.6,
  -0.1,
  0.4,
  0.8,
  1.2,
  1.5,
];
const startAt = "2026-11-25T17:00:00+08:00";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function assertThrows(fn: () => unknown, message: string): void {
  let threw = false;
  try {
    fn();
  } catch {
    threw = true;
  }
  assert(threw, message);
}

Deno.test("computePlaceholder: normal curve applies offsets and regional field-c", () => {
  const output = computePlaceholder({
    temperature_curve_c: mildCurve,
    start_at: startAt,
  });
  assert(output.fields["field-a"].t_min_c === -1.0, "field-a t_min mismatch");
  assert(output.fields["field-b"].t_min_c === -1.6, "field-b t_min mismatch");
  assert(output.regional.t_min_c === -2.2, "field-c t_min mismatch");
  assert(output.regional.duration_s === 7200, "field-c duration mismatch");
  assert(
    output.regional.intervals.length === 1,
    "field-c interval count mismatch",
  );
  assert(
    output.regional.intervals[0]?.start_at === "2026-11-25T23:00:00+08:00",
    "interval start mismatch",
  );
  assert(
    output.regional.intervals[0]?.end_at === "2026-11-26T01:00:00+08:00",
    "interval end mismatch",
  );
});

Deno.test("computePlaceholder: empty curve throws", () => {
  assertThrows(
    () => computePlaceholder({ temperature_curve_c: [], start_at: startAt }),
    "empty curve accepted",
  );
});

Deno.test("computePlaceholder: curve length other than 14 throws", () => {
  assertThrows(
    () =>
      computePlaceholder({
        temperature_curve_c: mildCurve.slice(1),
        start_at: startAt,
      }),
    "13-point curve accepted",
  );
});

Deno.test("computePlaceholder: non-number and non-finite values throw", () => {
  assertThrows(
    () =>
      computePlaceholder({
        temperature_curve_c: mildCurve.map((value, index) =>
          index === 0 ? "1.4" : value
        ) as number[],
        start_at: startAt,
      }),
    "string temperature accepted",
  );
  assertThrows(
    () =>
      computePlaceholder({
        temperature_curve_c: mildCurve.map((value, index) =>
          index === 0 ? Number.NaN : value
        ),
        start_at: startAt,
      }),
    "NaN temperature accepted",
  );
  assertThrows(
    () =>
      computePlaceholder({
        temperature_curve_c: mildCurve.map((value, index) =>
          index === 0 ? Number.POSITIVE_INFINITY : value
        ),
        start_at: startAt,
      }),
    "infinite temperature accepted",
  );
});

Deno.test("computePlaceholder: invalid +08:00 start time throws", () => {
  assertThrows(
    () =>
      computePlaceholder({
        temperature_curve_c: mildCurve,
        start_at: "2026-11-25T17:00:00Z",
      }),
    "UTC start accepted",
  );
  assertThrows(
    () =>
      computePlaceholder({
        temperature_curve_c: mildCurve,
        start_at: "2026-02-30T17:00:00+08:00",
      }),
    "invalid calendar date accepted",
  );
});

Deno.test("computePlaceholder: threshold equality is not below threshold", () => {
  const output = computePlaceholder({
    temperature_curve_c: Array<number>(14).fill(-2),
    threshold_c: -2,
    start_at: startAt,
  });
  assert(
    output.fields["field-a"].duration_s === 0,
    "equal threshold counted for field-a",
  );
  assert(
    output.fields["field-a"].intervals.length === 0,
    "equal threshold produced interval",
  );
});

Deno.test("computePlaceholder: interval crosses midnight", () => {
  const curve = [1, ...Array<number>(13).fill(-3)];
  const output = computePlaceholder({
    temperature_curve_c: curve,
    start_at: "2026-11-25T23:00:00+08:00",
  });
  const interval = output.fields["field-a"].intervals[0];
  assert(
    interval?.start_at === "2026-11-26T00:00:00+08:00",
    "cross-day start mismatch",
  );
  assert(
    interval?.end_at === "2026-11-26T13:00:00+08:00",
    "cross-day end mismatch",
  );
  assert(
    output.fields["field-a"].duration_s === 13 * 3600,
    "cross-day duration mismatch",
  );
});

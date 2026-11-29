type ParseAgentParameters =
  typeof import("../src/index.ts").parseAgentParameters;

let parseAgentParameters: ParseAgentParameters;
let resolveAgentInputParameters:
  typeof import("../src/index.ts").resolveAgentInputParameters;
const originalServe = Deno.serve;
try {
  Deno.serve = (() =>
    ({}) as ReturnType<typeof Deno.serve>) as unknown as typeof Deno.serve;
  ({ parseAgentParameters, resolveAgentInputParameters } = await import(
    "../src/index.ts"
  ));
} finally {
  Deno.serve = originalServe;
}

const curve = [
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
const moderateCurve = [
  -0.4,
  -1.0,
  -1.7,
  -2.4,
  -3.0,
  -3.5,
  -3.8,
  -3.6,
  -3.2,
  -2.7,
  -2.1,
  -1.6,
  -1.1,
  -0.7,
];
const zeroCurve = Array<number>(14).fill(0);
const zeroOffsets = { "field-a": 0, "field-b": 0, "field-c": 0 };

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function parseOffsets(fieldOffsets: unknown, omitFieldOffsets = false) {
  const payload: Record<string, unknown> = {
    scenario: "fixture-three-fields",
    temperature_curve_c: curve,
    threshold_c: -2,
    notes: "synthetic field offsets test",
  };
  if (!omitFieldOffsets) payload.field_offsets = fieldOffsets;
  return parseAgentParameters(JSON.stringify(payload));
}

Deno.test("parseAgentParameters: numeric strings normalize to finite numbers", () => {
  const parsed = parseOffsets({
    "field-a": "1.5",
    "field-b": "-2",
    "field-c": "0",
  });
  assert(parsed.field_offsets["field-a"] === 1.5, "field-a mismatch");
  assert(parsed.field_offsets["field-b"] === -2, "field-b mismatch");
  assert(parsed.field_offsets["field-c"] === 0, "field-c mismatch");
  assert(
    !parsed.notes.includes("field_offsets 缺失或非法，使用默认 0"),
    "valid numeric strings must not add default note",
  );
});

Deno.test("parseAgentParameters: null field_offsets fall back to zero", () => {
  const parsed = parseOffsets(null);
  assert(
    Object.values(parsed.field_offsets).every((value) =>
      Number.isFinite(value) && value === 0
    ),
    "null field_offsets must become finite zeros",
  );
  assert(
    parsed.notes.includes("field_offsets 缺失或非法，使用默认 0"),
    "default note missing for null field_offsets",
  );
});

Deno.test("parseAgentParameters: missing field_offsets fall back to zero", () => {
  const parsed = parseOffsets(undefined, true);
  assert(
    Object.values(parsed.field_offsets).every((value) =>
      Number.isFinite(value) && value === 0
    ),
    "missing field_offsets must become finite zeros",
  );
  assert(
    parsed.notes.includes("field_offsets 缺失或非法，使用默认 0"),
    "default note missing for missing field_offsets",
  );
});

Deno.test("parseAgentParameters: non-object field_offsets fall back to zero", () => {
  const parsed = parseOffsets(["not", "an", "object"]);
  assert(
    Object.values(parsed.field_offsets).every((value) =>
      Number.isFinite(value) && value === 0
    ),
    "array field_offsets must become finite zeros",
  );
  assert(
    parsed.notes.includes("field_offsets 缺失或非法，使用默认 0"),
    "default note missing for array field_offsets",
  );
});

Deno.test("parseAgentParameters: invalid members fall back individually", () => {
  const parsed = parseOffsets({
    "field-a": "not-a-number",
    "field-b": 2,
    "field-c": null,
  });
  assert(parsed.field_offsets["field-a"] === 0, "field-a must fall back to 0");
  assert(parsed.field_offsets["field-b"] === 2, "field-b must remain 2");
  assert(parsed.field_offsets["field-c"] === 0, "field-c must fall back to 0");
  assert(
    parsed.notes.includes("field_offsets 缺失或非法，使用默认 0"),
    "default note missing for partially invalid field_offsets",
  );
});

Deno.test("parseAgentParameters: valid object values remain unchanged", () => {
  const parsed = parseOffsets({
    "field-a": 1.25,
    "field-b": -0.5,
    "field-c": 3,
  });
  assert(parsed.field_offsets["field-a"] === 1.25, "field-a changed");
  assert(parsed.field_offsets["field-b"] === -0.5, "field-b changed");
  assert(parsed.field_offsets["field-c"] === 3, "field-c changed");
  assert(
    !parsed.notes.includes("field_offsets 缺失或非法，使用默认 0"),
    "valid object must not add default note",
  );
});

Deno.test("resolveAgentInputParameters: missing values use manifest moderate", () => {
  const resolved = resolveAgentInputParameters({});
  assert(
    JSON.stringify(resolved.temperature_curve_c) ===
      JSON.stringify(moderateCurve),
    "default curve does not match manifest moderate",
  );
  assert(resolved.threshold_c === -2, "default threshold mismatch");
  assert(
    JSON.stringify(resolved.field_offsets) ===
      JSON.stringify({ "field-a": 0, "field-b": -0.6, "field-c": -1.2 }),
    "default offsets do not match manifest moderate",
  );
});

Deno.test("resolveAgentInputParameters: explicit zero values stay zero", () => {
  const resolved = resolveAgentInputParameters({
    temperature_curve_c: zeroCurve,
    field_offsets: zeroOffsets,
    threshold_c: -2,
  });
  assert(
    JSON.stringify(resolved.temperature_curve_c) ===
      JSON.stringify(zeroCurve),
    "explicit zero curve was overwritten",
  );
  assert(
    JSON.stringify(resolved.field_offsets) === JSON.stringify(zeroOffsets),
    "explicit zero offsets were overwritten",
  );
});

Deno.test("parseAgentParameters: all-zero agent output preserves non-zero input", () => {
  const parsed = parseAgentParameters(
    JSON.stringify({
      scenario: "moderate",
      temperature_curve_c: zeroCurve,
      threshold_c: -2,
      field_offsets: zeroOffsets,
      notes: "synthetic all-zero regression",
    }),
    resolveAgentInputParameters({}),
  );
  assert(
    JSON.stringify(parsed.temperature_curve_c) ===
      JSON.stringify(moderateCurve),
    "input curve was not preserved",
  );
  assert(
    JSON.stringify(parsed.field_offsets) ===
      JSON.stringify({ "field-a": 0, "field-b": -0.6, "field-c": -1.2 }),
    "input offsets were not preserved",
  );
  assert(
    parsed.notes.includes("Agent 返回全 0 温度曲线，已保留输入曲线"),
    "curve protection note missing",
  );
  assert(
    parsed.notes.includes("Agent 返回全 0 field_offsets，已保留输入 offsets"),
    "offset protection note missing",
  );
});

Deno.test("parseAgentParameters: explicit all-zero input is not overwritten", () => {
  const parsed = parseAgentParameters(
    JSON.stringify({
      scenario: "explicit-zero",
      temperature_curve_c: zeroCurve,
      threshold_c: -2,
      field_offsets: zeroOffsets,
      notes: "",
    }),
    resolveAgentInputParameters({
      temperature_curve_c: zeroCurve,
      field_offsets: zeroOffsets,
    }),
  );
  assert(
    JSON.stringify(parsed.temperature_curve_c) ===
      JSON.stringify(zeroCurve),
    "explicit zero curve was overwritten",
  );
  assert(
    JSON.stringify(parsed.field_offsets) === JSON.stringify(zeroOffsets),
    "explicit zero offsets were overwritten",
  );
  assert(
    !parsed.notes.includes("已保留输入"),
    "explicit zero input must not add protection notes",
  );
});

Deno.test("parseAgentParameters: valid agent values remain unchanged", () => {
  const agentCurve = curve.map((value) => value + 0.25);
  const agentOffsets = { "field-a": 0.1, "field-b": -0.2, "field-c": -0.3 };
  const parsed = parseAgentParameters(
    JSON.stringify({
      scenario: "custom",
      temperature_curve_c: agentCurve,
      threshold_c: -1.5,
      field_offsets: agentOffsets,
      notes: "valid custom values",
    }),
    resolveAgentInputParameters({}),
  );
  assert(
    JSON.stringify(parsed.temperature_curve_c) ===
      JSON.stringify(agentCurve),
    "valid agent curve changed",
  );
  assert(
    JSON.stringify(parsed.field_offsets) === JSON.stringify(agentOffsets),
    "valid agent offsets changed",
  );
});

Deno.test("parseAgentParameters: non-14-point curve is rejected", () => {
  let threw = false;
  try {
    parseAgentParameters(
      JSON.stringify({
        scenario: "invalid",
        temperature_curve_c: moderateCurve.slice(1),
        threshold_c: -2,
        field_offsets: zeroOffsets,
        notes: "",
      }),
    );
  } catch {
    threw = true;
  }
  assert(threw, "13-point agent curve accepted");
});

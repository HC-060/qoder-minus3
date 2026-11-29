import { type AssembleInput, assembleResult } from "../src/assemble.ts";
import { computePlaceholder } from "../src/compute.ts";

const requiredKeys = [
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
];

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

function validInput(): AssembleInput {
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
  return {
    result_id: "synthetic-result-001",
    run_id: "synthetic-run-001",
    request_id: "synthetic-request-001",
    scene_id: "synthetic-scene-001",
    revision: 1,
    operation: "plan_preparation",
    scenario: "mild",
    notes: "synthetic unit test",
    start_at: "2026-11-25T17:00:00+08:00",
    computed: computePlaceholder({
      temperature_curve_c: curve,
      start_at: "2026-11-25T17:00:00+08:00",
    }),
  };
}

Deno.test("assembleResult: all 13 required keys and task-c reasons are present", () => {
  const result = assembleResult(validInput());
  for (const key of requiredKeys) {
    assert(
      Object.prototype.hasOwnProperty.call(result, key),
      `missing Result key: ${key}`,
    );
  }
  assert(result.data_kind === "synthetic", "data_kind is not synthetic");
  assert(
    result.sources[0]?.processing_type === "placeholder_pipeline",
    "processing_type mismatch",
  );
  assert(
    result.solver.solver_version === null,
    "solver_version must be null because no solver ran",
  );
  assert(
    result.missing_reasons.solver_version.includes("未运行求解器"),
    "solver_version missing reason is absent",
  );
  assert(
    result.sources[0]?.version === "placeholder-step-integration-v0.1",
    "placeholder method version missing from sources",
  );
  assert(
    result.quality.quality_note.includes("placeholder-step-integration-v0.1"),
    "placeholder method version missing from quality_note",
  );
  assert(
    result.preparation_tasks.length === 3,
    "preparation task count mismatch",
  );
  const taskC = result.preparation_tasks.find((task) =>
    task.task_id === "task-c"
  );
  assert(
    taskC?.status === "unscheduled" && taskC.reason.length > 0,
    "task-c reason missing",
  );
  for (
    const key of [
      "task-c.planned_start",
      "task-c.planned_end",
      "task-c.slack_s",
    ] as const
  ) {
    assert(result.missing_reasons[key].length > 0, `missing reason: ${key}`);
  }
  assert(
    result.quality.quality_note.includes(
      "占位算法，非 B 方法，待替换；不计算减产率/金额/保险",
    ),
    "quality notice missing",
  );
  assert(
    result.solver.limitations.some((item) =>
      item.includes("未运行求解器，无最优性证明")
    ),
    "solver limitation must state that no solver ran",
  );
});

Deno.test("assembleResult: missing required input field throws", () => {
  const input = validInput();
  delete (input as Partial<AssembleInput>).run_id;
  assertThrows(
    () => assembleResult(input as AssembleInput),
    "missing run_id accepted",
  );
});

Deno.test("assembleResult: invalid start time throws", () => {
  const input = validInput();
  input.start_at = "2026-11-25T17:00:00";
  assertThrows(() => assembleResult(input), "timezone-less start_at accepted");
});

Deno.test("assembleResult: empty notes are allowed", () => {
  const input = validInput();
  input.notes = "";
  const result = assembleResult(input);
  assert(
    result.assumptions.every((item) => !item.includes("Agent notes")),
    "empty notes were serialized",
  );
});

Deno.test("assembleResult: incomplete computed output throws", () => {
  const input = validInput();
  input.computed.regional.intervals = [];
  delete (input.computed.regional as Partial<typeof input.computed.regional>)
    .t_min_c;
  assertThrows(
    () => assembleResult(input),
    "incomplete computed output accepted",
  );
});

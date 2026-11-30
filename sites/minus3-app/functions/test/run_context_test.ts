import b02YudongInput from "../../../../data/catalog/b01/b02-yudong-input.json" with {
  type: "json",
};
import b02YudongResult from "../../../../data/catalog/b01/b02-yudong-result.json" with {
  type: "json",
};

let handleRequest: typeof import("../src/index.ts").handleRequest;
let resetRunMetaForTest: () => void;
const originalServe = Deno.serve;
Deno.serve = (() => {}) as unknown as typeof Deno.serve;
try {
  ({ handleRequest, resetRunMetaForTest } = await import("../src/index.ts"));
} finally {
  Deno.serve = originalServe;
}
const runHandler = handleRequest;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function instructionInput(instruction: string): Record<string, unknown> {
  const startMarker = "printf '%s' '";
  const endMarker = "' | python3 -m services.compute";
  const start = instruction.indexOf(startMarker);
  const end = instruction.indexOf(endMarker, start + startMarker.length);
  assert(start >= 0 && end >= 0, "B02 input markers missing from instruction");
  return JSON.parse(instruction.slice(start + startMarker.length, end));
}

function instructionMetadata(instruction: string): Record<string, unknown> {
  const marker = "MINUS3_REQUEST_METADATA ";
  const line = instruction.split("\n").find((item) => item.startsWith(marker));
  assert(line, "request metadata block missing from instruction");
  return JSON.parse(line.slice(marker.length));
}

Deno.test("Yudong is a fixed r1 sample and recovers run context", async () => {
  const previousFetch = globalThis.fetch;
  const previousEnvGet = Deno.env.get;
  const sessions = new Map<
    string,
    { events: Array<Record<string, unknown>>; reply: string }
  >();
  let createCount = 0;

  Deno.env.get =
    ((name: string) =>
      name === "MINUS3_PAT"
        ? "test-only-not-a-credential"
        : previousEnvGet.call(Deno.env, name)) as typeof Deno.env.get;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    if (method === "POST" && url.pathname.endsWith("/sessions")) {
      createCount += 1;
      const id = `sess_fixed_${createCount}`;
      sessions.set(id, { events: [], reply: "" });
      return Response.json({ id });
    }
    const match = url.pathname.match(/\/sessions\/([^/]+)\/events$/);
    if (!match) return Response.json({}, { status: 404 });
    const id = decodeURIComponent(match[1]);
    const state = sessions.get(id);
    if (!state) return Response.json({ error: "not_found" }, { status: 404 });
    if (method === "POST") {
      const body = JSON.parse(String(init.body));
      state.events.push(...body.events);
      return Response.json({});
    }
    const events = [...state.events];
    if (state.reply) {
      events.push({
        type: "agent.message",
        content: [{ type: "text", text: state.reply }],
        created_at: "2026-11-29T06:00:00Z",
      });
    }
    return Response.json({ data: events });
  };

  try {
    const now = Date.now();
    const headers = {
      "Content-Type": "application/json",
      "X-Minus3-Session-Id": "synthetic-fixed-session",
      "X-Minus3-Session-Issued-At": String(now),
      "X-Minus3-Session-Expires-At": String(now + 7 * 24 * 60 * 60 * 1000),
    };
    const aoi = b02YudongInput.scene.aoi;
    const baselineParameters = {
      dataset: "b01-yudong",
      scene_id: b02YudongInput.scene.scene_id,
      revision: 1,
      team_count: b02YudongInput.scene.constraints.team_count,
      departure_time: b02YudongInput.scene.constraints.departure_time,
      blocked_edges: b02YudongInput.scene.constraints.blocked_edges,
      completed_tasks: b02YudongInput.scene.constraints.completed_tasks,
    };
    const post = (body: Record<string, unknown>) =>
      runHandler(
        new Request("https://test.local/?action=create_run", {
          method: "POST",
          headers,
          body: JSON.stringify(body),
        }),
      );

    const r2Response = await post({
      aoi,
      request_id: "fixed-r2-request",
      parameters: { ...baselineParameters, revision: 2 },
    });
    const r2 = await r2Response.json();
    assert(
      r2Response.status === 409,
      "r2 was not rejected before session creation",
    );
    assert(r2.code === "stale_revision", "r2 rejection code changed");
    assert(createCount === 0, "r2 created an Agent session");

    const changedCases = [
      { team_count: 2 },
      { departure_time: "2024-01-22T18:30:00+08:00" },
      { blocked_edges: [{ from: "B", to: "C" }] },
      { completed_tasks: [b02YudongInput.scene.field_refs[0].field_id] },
    ];
    for (const changed of changedCases) {
      const response = await post({
        aoi,
        request_id: `fixed-change-${Object.keys(changed)[0]}`,
        parameters: { ...baselineParameters, ...changed },
      });
      const body = await response.json();
      assert(
        response.status === 409,
        "changed condition was not rejected with 409",
      );
      assert(
        body.code === "unsupported_scene_change",
        "changed condition error code changed",
      );
      assert(createCount === 0, "changed condition created an Agent session");
    }

    const requestId = "fixed-r1-request";
    const createResponse = await post({
      aoi,
      request_id: requestId,
      parameters: baselineParameters,
    });
    assert(
      createResponse.status === 202,
      "fixed r1 create_run did not return 202",
    );
    const created = await createResponse.json();
    const runId = created.run_id as string;
    const userEvent = sessions.get(runId)!.events.find((event) =>
      event.type === "user.message"
    );
    const userContent = userEvent?.content;
    const instruction = Array.isArray(userContent)
      ? String((userContent[0] as Record<string, unknown>).text ?? "")
      : "";
    const sentInput = instructionInput(instruction);
    const sentScene = sentInput.scene as Record<string, unknown>;
    const sentConstraints = sentScene.constraints as Record<string, unknown>;
    assert(sentScene.revision === 1, "fixed sample instruction was not r1");
    assert(
      sentConstraints.departure_time === baselineParameters.departure_time,
      "fixed sample departure changed",
    );
    assert(
      sentConstraints.team_count === baselineParameters.team_count,
      "fixed sample team_count changed",
    );
    const metadata = instructionMetadata(instruction);
    assert(
      metadata.scene_id === baselineParameters.scene_id &&
        metadata.revision === 1,
      "fixed metadata scene/revision mismatch",
    );
    assert(
      metadata.request_id === requestId && metadata.run_id === runId,
      "fixed metadata request/run mismatch",
    );
    assert(
      sentInput.request_id === requestId && sentInput.run_id === runId,
      "fixed input request/run mismatch",
    );
    assert(
      sentInput.result_id === `${runId}-result`,
      "result_id was not per-run",
    );
    assert(
      sentInput.schedule_artifact_id === `${runId}-schedule`,
      "schedule artifact id was not per-run",
    );

    const r1Result = structuredClone(b02YudongResult);
    r1Result.run_id = runId;
    r1Result.result_id = `${runId}-result`;
    r1Result.schedule.artifact_ref.artifact_id = `${runId}-schedule`;
    r1Result.input_summary.request_id = requestId;

    const r2Result = structuredClone(r1Result);
    r2Result.input_summary.revision = 2;
    sessions.get(runId)!.reply = JSON.stringify(r2Result);
    const staleResponse = await runHandler(
      new Request(
        `https://test.local/?action=get_run&run_id=${
          encodeURIComponent(runId)
        }`,
      ),
    );
    const stale = await staleResponse.json();
    assert(
      staleResponse.status === 200 && stale.status === "failed",
      "r2 Result was accepted for fixed r1",
    );
    assert(
      stale.error.code === "stale_revision",
      "fixed sample mismatch code changed",
    );
    assert(stale.result === null, "mismatched Result leaked into response");

    sessions.get(runId)!.reply = JSON.stringify(r1Result);
    resetRunMetaForTest();
    const recoveredResponse = await runHandler(
      new Request(
        `https://test.local/?action=get_run&run_id=${
          encodeURIComponent(runId)
        }`,
      ),
    );
    const recovered = await recoveredResponse.json();
    assert(
      recoveredResponse.status === 200,
      "fixed sample recovery did not return 200",
    );
    assert(
      recovered.status === "completed",
      "fixed sample recovery did not complete",
    );
    assert(
      recovered.result.input_summary.revision === 1,
      "recovery lost fixed r1 revision",
    );
    assert(
      recovered.result.input_summary.request_id === requestId,
      "recovery lost request_id",
    );
    assert(recovered.result.run_id === runId, "recovery lost run_id");
    assert(sessions.size === 1, "get_run created a replacement Agent session");

    sessions.get(runId)!.reply = "not-json";
    const failedResponse = await runHandler(
      new Request(
        `https://test.local/?action=get_run&run_id=${
          encodeURIComponent(runId)
        }`,
      ),
    );
    const failed = await failedResponse.json();
    assert(
      failedResponse.status === 200 && failed.status === "failed",
      "B02 failure did not return failed",
    );
    assert(
      failed.error.code === "validation_error",
      "B02 failure error code changed",
    );
    assert(failed.result === null, "B02 failure returned a fixture Result");
    assert(
      !JSON.stringify(failed).includes("field-a"),
      "B02 failure leaked Hangzhou fixture fields",
    );

    const unknownResponse = await runHandler(
      new Request("https://test.local/?action=get_run&run_id=sess_unknown"),
    );
    const unknown = await unknownResponse.json();
    assert(unknownResponse.status === 404, "unknown run_id did not return 404");
    assert(
      unknown.code === "run_not_found",
      "unknown run_id error code changed",
    );
  } finally {
    globalThis.fetch = previousFetch;
    Deno.env.get = previousEnvGet;
  }
});

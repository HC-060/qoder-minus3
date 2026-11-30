import { chooseFallback } from "../../../../services/gateway/src/core/fallback.ts";
import {
  checkRateLimit,
} from "../../../../services/gateway/src/core/rateLimit.ts";
import {
  type CircuitState,
  setCircuitState,
} from "../../../../services/gateway/src/core/circuit.ts";
import {
  parseIsoToEpoch,
  toIsoString,
} from "../../../../services/gateway/src/core/time.ts";
import { computePlaceholder } from "./compute.ts";
import { assembleResult } from "./assemble.ts";
import b02YudongInput from "../../../../data/catalog/b01/b02-yudong-input.json" with {
  type: "json",
};

const CLOUD_API = "https://api.qoder.com.cn/api/v1/cloud";
const CLOUD_AGENT_ID = "agent_00wra6e7nv8jk092ywxj";
const CLOUD_ENVIRONMENT_ID = "env_00wra2vm67h1d5heqmyk";
const CREATE_TIMEOUT_MS = 900;
const GET_TIMEOUT_MS = 5_000;
const PLACEHOLDER_START_AT = "2026-11-25T17:00:00+08:00";
const RATE_LIMIT_EFFECTIVE_FROM = Date.parse("2026-11-30T18:00:00+08:00");
const MANIFEST_MODERATE_CURVE_C = [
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
const MANIFEST_MODERATE_FIELD_OFFSETS = {
  "field-a": 0,
  "field-b": -0.6,
  "field-c": -1.2,
};
const B02_YUDONG_DATASET = "b01-yudong";
const B02_YUDONG_INPUT_JSON = JSON.stringify(b02YudongInput);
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

interface AgentParameterInput {
  temperature_curve_c?: unknown;
  field_offsets?: unknown;
  threshold_c?: unknown;
  scenario?: unknown;
}

interface RunMeta {
  scene_id: string;
  revision: number;
  input_parameters: AgentParameterInput;
  dataset: string | null;
  b02_input_json: string | null;
  request_id: string | null;
  run_id: string;
  result_id: string;
  schedule_artifact_id: string;
  result_run_id: string;
  priority_field_ids: string[];
}

// Process-local caches only. Run metadata can be reconstructed from Agent events after restart.
const processCounters = new Map<string, number>();
const runMeta = new Map<string, RunMeta>();

export function resetRunMetaForTest(): void {
  runMeta.clear();
}

class ApiError extends Error {
  constructor(
    readonly httpStatus: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export async function handleRequest(request: Request): Promise<Response> {
  const headers = { "Cache-Control": "no-store" };

  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        ...headers,
        Allow: "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers":
          "Content-Type, X-Minus3-Session-Id, X-Minus3-Session-Issued-At, X-Minus3-Session-Expires-At",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      },
    });
  }

  try {
    if (request.method !== "GET" && request.method !== "POST") {
      throw new ApiError(
        405,
        "method_not_allowed",
        "Only GET and POST are supported",
      );
    }

    const url = new URL(request.url);
    const body = request.method === "POST" ? await readJsonBody(request) : {};
    const action = url.searchParams.get("action") ?? body.action;

    if (action === "create_run") {
      return await createRun(body, request, headers);
    }
    if (action === "get_run") {
      const runId = url.searchParams.get("run_id") ?? body.run_id;
      return await getRun(runId, headers);
    }

    throw new ApiError(
      400,
      "invalid_action",
      "action must be create_run or get_run",
    );
  } catch (error) {
    return errorResponse(error, headers);
  }
}

Deno.serve(handleRequest);

async function createRun(
  body: Record<string, unknown>,
  request: Request,
  headers: Record<string, string>,
): Promise<Response> {
  const aoi = body.aoi;
  if (!isPolygon(aoi)) {
    throw new ApiError(
      400,
      "invalid_aoi",
      "aoi must be a GeoJSON Polygon with coordinates",
    );
  }
  const parameters = body.parameters ?? {};
  if (!isRecord(parameters)) {
    throw new ApiError(
      400,
      "invalid_parameters",
      "parameters must be an object",
    );
  }
  const sceneId = parameters.scene_id;
  if (typeof sceneId !== "string" || sceneId.trim().length === 0) {
    throw new ApiError(
      400,
      "validation_error",
      "parameters.scene_id must be a non-empty string",
    );
  }
  const revision = parameters.revision;
  if (
    typeof revision !== "number" || !Number.isInteger(revision) || revision < 1
  ) {
    throw new ApiError(
      400,
      "validation_error",
      "parameters.revision must be an integer greater than or equal to 1",
    );
  }
  const requestId = body.request_id;
  if (
    requestId !== undefined &&
    (typeof requestId !== "string" || requestId.length === 0)
  ) {
    throw new ApiError(
      400,
      "invalid_request_id",
      "request_id must be a non-empty string",
    );
  }
  const realtimeB02 = parameters.dataset === B02_YUDONG_DATASET;
  const requestScene = realtimeB02
    ? validateB02RequestScene(body.scene, parameters, aoi, sceneId, revision)
    : null;
  if (
    realtimeB02 && (typeof requestId !== "string" || requestId.length === 0)
  ) {
    throw new ApiError(
      400,
      "invalid_request_id",
      "request_id must be a non-empty string for b01-yudong",
    );
  }
  const pat = Deno.env.get("MINUS3_PAT");
  if (!pat) {
    throw new ApiError(503, "missing_pat", "MINUS3_PAT is not configured");
  }

  if (getCircuitState() === "open") {
    throw new ApiError(503, "circuit_open", "Cloud Agents circuit is open");
  }
  const fallback = chooseFallback({
    computationAvailable: true,
    computationUnavailableReason: null,
    presetItems: [],
  });
  if (fallback.choice !== "real_computation") {
    throw new ApiError(
      503,
      "fallback_unavailable",
      "No computation path is available",
    );
  }

  const now = Date.now();
  const session = sessionFromHeaders(request, now);
  const sessionKey = `session:${session.sessionId}`;
  const rateDecision = checkRateLimit({
    session,
    sessionRequestCount: processCounters.get(sessionKey) ?? 0,
    globalRequestCount: processCounters.get("global") ?? 0,
  });
  if (!rateDecision.allowed) {
    throw new ApiError(
      429,
      "rate_limited",
      `Rate limit rejected: ${rateDecision.reason}`,
    );
  }

  if (now >= RATE_LIMIT_EFFECTIVE_FROM) {
    processCounters.set("global", (processCounters.get("global") ?? 0) + 1);
    processCounters.set(sessionKey, (processCounters.get(sessionKey) ?? 0) + 1);
  }

  const signal = AbortSignal.timeout(CREATE_TIMEOUT_MS);
  const agentParameters = {
    ...resolveAgentInputParameters(parameters),
    scene_id: sceneId,
    revision,
  };
  try {
    const sessionId = await createCloudSession(pat, signal);
    const b02InputJson = realtimeB02
      ? buildB02InputJson(requestScene!.scene, requestId as string, sessionId)
      : null;
    runMeta.set(sessionId, {
      scene_id: sceneId,
      revision,
      input_parameters: {
        temperature_curve_c: agentParameters.temperature_curve_c,
        field_offsets: agentParameters.field_offsets,
        threshold_c: agentParameters.threshold_c,
        scenario: parameters.scenario,
      },
      dataset: realtimeB02 ? B02_YUDONG_DATASET : null,
      b02_input_json: b02InputJson,
      request_id: typeof requestId === "string" ? requestId : null,
      run_id: sessionId,
      result_id: `${sessionId}-result`,
      schedule_artifact_id: `${sessionId}-schedule`,
      result_run_id: sessionId,
      priority_field_ids: requestScene?.priority_field_ids ?? [],
    });
    await sendCloudMessage(
      sessionId,
      {
        aoi,
        parameters: agentParameters,
        requestId,
        dataset: realtimeB02 ? B02_YUDONG_DATASET : null,
        b02InputJson,
        requestMetadata: realtimeB02
          ? {
            scene_id: sceneId,
            revision,
            request_id: requestId,
            run_id: sessionId,
            result_id: `${sessionId}-result`,
            schedule_artifact_id: `${sessionId}-schedule`,
            priority_field_ids: requestScene?.priority_field_ids ?? [],
          }
          : null,
      },
      pat,
      signal,
    );
    return Response.json({ run_id: sessionId, status: "queued" }, {
      status: 202,
      headers,
    });
  } catch (error) {
    if (error instanceof ApiError && error.httpStatus >= 500) {
      const nextState = setCircuitState(getCircuitState(), "open").state;
      processCounters.set("circuit", nextState === "open" ? 1 : 0);
    }
    throw error;
  }
}

async function getRun(
  runId: unknown,
  headers: Record<string, string>,
): Promise<Response> {
  if (typeof runId !== "string" || runId.length === 0) {
    throw new ApiError(
      400,
      "invalid_run_id",
      "run_id must be a non-empty string",
    );
  }
  let meta = runMeta.get(runId) ?? null;
  const pat = Deno.env.get("MINUS3_PAT");
  if (!pat) {
    throw new ApiError(503, "missing_pat", "MINUS3_PAT is not configured");
  }

  const payload = await cloudFetch(
    `/sessions/${encodeURIComponent(runId)}/events?order=desc&limit=30`,
    { method: "GET" },
    pat,
    AbortSignal.timeout(GET_TIMEOUT_MS),
    "run_not_found",
  );
  const events = extractEvents(payload);
  const agentMessages = events.filter((event) =>
    event.type === "agent.message"
  );
  const failure = events.find((event) => {
    const type = String(event.type ?? "").toLowerCase();
    const status = String(event.status ?? "").toLowerCase();
    return type.includes("fail") || type.includes("error") ||
      status === "failed";
  });
  const text = agentMessages
    .map((event) => textFromEvent(event))
    .filter((value) => value.length > 0)
    .join("\n");
  if (!meta) {
    meta = recoverRunMetaFromEvents(events, runId);
    if (meta) runMeta.set(runId, meta);
  }

  let status: "queued" | "completed" | "failed" = "queued";
  let error: Record<string, unknown> | null = null;
  let result: unknown = null;
  const terminalEvent = text.length > 0 ? agentMessages[0] : failure;

  if (!meta) {
    if (text.length > 0 || failure) {
      status = "failed";
      error = {
        code: "validation_error",
        message: "Run context could not be recovered from Agent events",
        raw_text_summary: summarizeText(text),
      };
    }
  } else if (text.length > 0) {
    if (meta.dataset === B02_YUDONG_DATASET) {
      try {
        const parsed = parseB02Result(text);
        const mismatch = validateB02ResultIdentity(parsed, meta);
        if (mismatch) {
          status = "failed";
          error = mismatch;
        } else {
          result = parsed;
          status = "completed";
        }
      } catch (caught) {
        status = "failed";
        error = {
          code: "validation_error",
          message: caught instanceof Error
            ? caught.message
            : "B02 Agent output validation failed",
          raw_text_summary: summarizeText(text),
        };
      }
    } else {
      try {
        const parameters = parseAgentParameters(text, meta.input_parameters);
        const computed = computePlaceholder({
          temperature_curve_c: parameters.temperature_curve_c,
          threshold_c: parameters.threshold_c,
          field_offsets: parameters.field_offsets,
          start_at: PLACEHOLDER_START_AT,
        });
        result = assembleResult({
          result_id: `${runId}-result`,
          run_id: runId,
          request_id: `placeholder-${runId}`,
          scene_id: meta.scene_id,
          revision: meta.revision,
          operation: "plan_preparation",
          scenario: parameters.scenario,
          notes: parameters.notes,
          start_at: PLACEHOLDER_START_AT,
          computed,
        });
        status = "completed";
      } catch (caught) {
        status = "failed";
        error = {
          code: "validation_error",
          message: caught instanceof Error
            ? caught.message
            : "Agent parameter validation failed",
          raw_text_summary: summarizeText(text),
        };
      }
    }
  } else if (failure) {
    status = "failed";
    error = {
      code: meta?.dataset === B02_YUDONG_DATASET
        ? "b02_execution_failed"
        : "agent_failed",
      message: meta?.dataset === B02_YUDONG_DATASET
        ? "B02 Agent execution failed; no fixture fallback was applied"
        : "Cloud Agents reported a failed event",
    };
  }

  const timestampValues = events
    .map((event) =>
      normalizeTimestamp(event.created_at ?? event.timestamp ?? event.time)
    )
    .filter((value): value is string => value !== null)
    .sort();
  const startedAt = timestampValues[0] ?? null;
  const endedAt = status === "completed" || status === "failed"
    ? normalizeTimestamp(
      terminalEvent?.created_at ?? terminalEvent?.timestamp ??
        terminalEvent?.time,
    )
    : null;

  const missingReasons: Record<string, string> = {};
  if (startedAt === null) {
    missingReasons.started_at =
      "Cloud Agents did not provide an event timestamp";
  }
  if (endedAt === null && (status === "completed" || status === "failed")) {
    missingReasons.ended_at =
      "Cloud Agents did not provide a terminal event timestamp";
  }

  return Response.json({
    run_id: runId,
    status,
    started_at: startedAt,
    ended_at: endedAt,
    execution_environment: {
      runtime: "qoder-cloud-agents",
      version: "api-v1",
    },
    error,
    missing_reasons: missingReasons,
    result,
  }, { headers });
}

async function createCloudSession(
  pat: string,
  signal: AbortSignal,
): Promise<string> {
  const payload = await cloudFetch(
    "/sessions",
    {
      method: "POST",
      body: JSON.stringify({
        agent: CLOUD_AGENT_ID,
        environment_id: CLOUD_ENVIRONMENT_ID,
      }),
    },
    pat,
    signal,
  );
  if (
    !isRecord(payload) || typeof payload.id !== "string" ||
    payload.id.length === 0
  ) {
    throw new ApiError(
      502,
      "invalid_cloud_response",
      "Cloud Agents did not return a session id",
    );
  }
  return payload.id;
}

async function sendCloudMessage(
  sessionId: string,
  input: {
    aoi: unknown;
    parameters: unknown;
    requestId: unknown;
    dataset: string | null;
    b02InputJson: string | null;
    requestMetadata: Record<string, unknown> | null;
  },
  pat: string,
  signal: AbortSignal,
): Promise<void> {
  const instruction = input.dataset === B02_YUDONG_DATASET &&
      input.b02InputJson !== null
    ? `${
      input.requestMetadata
        ? `MINUS3_REQUEST_METADATA ${JSON.stringify(input.requestMetadata)}\n`
        : ""
    }在环境执行：cd "$HOME" && (test -d qoder-minus3 || git clone https://github.com/HC-060/qoder-minus3.git) && cd qoder-minus3 && printf '%s' '${input.b02InputJson}' | python3 -m services.compute。只返回 stdout 的 JSON，不要解释、不要 Markdown 围栏。`
    : [
      "You are the Zero Minus Three parameter extraction agent.",
      "Return ONLY one compact JSON object with exactly these five fields: scenario, temperature_curve_c, threshold_c, field_offsets, notes.",
      "temperature_curve_c must contain 14 hourly numbers; field_offsets must contain field-a, field-b and field-c.",
      "Preserve the input temperature_curve_c values and order exactly; never replace them with zeros.",
      "Preserve the input field_offsets values exactly; never replace non-zero offsets with zeros.",
      "Do not calculate t_min, durations, intervals, schedules or any Result fields.",
      "Do not output Markdown fences or any text outside the JSON object.",
      `Input: ${
        JSON.stringify({
          aoi: input.aoi,
          parameters: input.parameters,
          requestId: input.requestId,
        })
      }`,
    ].join("\n");

  await cloudFetch(
    `/sessions/${encodeURIComponent(sessionId)}/events`,
    {
      method: "POST",
      body: JSON.stringify({
        events: [{
          type: "user.message",
          content: [{ type: "text", text: instruction }],
        }],
      }),
    },
    pat,
    signal,
  );
}

async function cloudFetch(
  path: string,
  init: RequestInit,
  pat: string,
  signal: AbortSignal,
  notFoundCode = "cloud_not_found",
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`${CLOUD_API}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${pat}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      signal,
    });
  } catch {
    throw new ApiError(
      502,
      "cloud_network_error",
      "Cloud Agents request failed or timed out",
    );
  }

  const raw = await response.text();
  let payload: unknown = {};
  if (raw.length > 0) {
    try {
      payload = JSON.parse(raw);
    } catch {
      if (!response.ok) {
        throw new ApiError(
          502,
          "cloud_upstream_error",
          "Cloud Agents returned an invalid error response",
        );
      }
      throw new ApiError(
        502,
        "invalid_cloud_response",
        "Cloud Agents returned invalid JSON",
      );
    }
  }

  if (!response.ok) {
    if (response.status === 404) {
      throw new ApiError(
        404,
        notFoundCode,
        "Cloud Agents resource was not found",
      );
    }
    if (response.status === 401 || response.status === 403) {
      throw new ApiError(
        503,
        "cloud_auth_failed",
        "Cloud Agents authentication failed",
      );
    }
    throw new ApiError(
      502,
      "cloud_upstream_error",
      `Cloud Agents returned HTTP ${response.status}`,
    );
  }
  return payload;
}

function validateB02RequestScene(
  value: unknown,
  parameters: Record<string, unknown>,
  aoi: unknown,
  sceneId: string,
  revision: number,
): { scene: Record<string, unknown>; priority_field_ids: string[] } {
  if (revision !== 1) {
    throw new ApiError(
      409,
      "stale_revision",
      "b01-yudong is a fixed r1 sample",
    );
  }
  const baseline = b02YudongInput.scene as unknown as Record<string, unknown>;
  const baselineConstraints = baseline.constraints as Record<string, unknown>;
  if (sceneId !== baseline.scene_id) {
    throw new ApiError(
      409,
      "unsupported_scene_change",
      "b01-yudong scene_id is fixed",
    );
  }
  for (
    const key of [
      "team_count",
      "departure_time",
      "blocked_edges",
      "completed_tasks",
    ] as const
  ) {
    if (
      JSON.stringify(parameters[key]) !==
        JSON.stringify(baselineConstraints[key])
    ) {
      throw new ApiError(
        409,
        "unsupported_scene_change",
        `b01-yudong ${key} is fixed to the r1 sample`,
      );
    }
  }
  let priorityFieldIds: string[] = [];
  if (value !== undefined) {
    if (!isRecord(value)) {
      throw new ApiError(
        400,
        "validation_error",
        "scene must be an object when provided",
      );
    }
    if (
      value.revision !== 1 || value.scene_id !== baseline.scene_id ||
      !isRecord(value.constraints)
    ) {
      throw new ApiError(
        409,
        "unsupported_scene_change",
        "b01-yudong only accepts the fixed r1 Scene",
      );
    }
    const constraints = value.constraints;
    for (
      const key of [
        "team_count",
        "departure_time",
        "blocked_edges",
        "completed_tasks",
      ] as const
    ) {
      if (
        JSON.stringify(constraints[key]) !==
          JSON.stringify(baselineConstraints[key])
      ) {
        throw new ApiError(
          409,
          "unsupported_scene_change",
          `b01-yudong scene.constraints.${key} is fixed to the r1 sample`,
        );
      }
    }
    if (JSON.stringify(value.aoi) !== JSON.stringify(aoi)) {
      throw new ApiError(
        400,
        "validation_error",
        "scene.aoi does not match request aoi",
      );
    }
    if (
      value.priority_field_ids !== undefined &&
      (!Array.isArray(value.priority_field_ids) ||
        !value.priority_field_ids.every((id) => typeof id === "string"))
    ) {
      throw new ApiError(
        400,
        "validation_error",
        "scene.priority_field_ids must be a string array",
      );
    }
    priorityFieldIds = Array.isArray(value.priority_field_ids)
      ? [...value.priority_field_ids] as string[]
      : [];
  }
  return { scene: baseline, priority_field_ids: priorityFieldIds };
}

function buildB02InputJson(
  requestScene: Record<string, unknown>,
  requestId: string,
  sessionId: string,
): string {
  const input = JSON.parse(B02_YUDONG_INPUT_JSON) as Record<string, unknown>;
  input.scene = requestScene;
  input.request_id = requestId;
  input.run_id = sessionId;
  input.result_id = `${sessionId}-result`;
  input.schedule_artifact_id = `${sessionId}-schedule`;
  return JSON.stringify(input);
}

function validateB02ResultIdentity(
  result: Record<string, unknown>,
  meta: RunMeta,
): Record<string, unknown> | null {
  const summary = result.input_summary;
  if (!isRecord(summary)) {
    return {
      code: "validation_error",
      message: "B02 Result input_summary is missing",
    };
  }
  if (
    summary.scene_id !== meta.scene_id || summary.revision !== meta.revision
  ) {
    return {
      code: "stale_revision",
      message:
        `B02 Result scene/revision mismatch: expected ${meta.scene_id} r${meta.revision}`,
    };
  }
  if (
    summary.request_id !== meta.request_id ||
    result.run_id !== meta.result_run_id
  ) {
    return {
      code: "validation_error",
      message: "B02 Result request_id/run_id does not match this Agent session",
    };
  }
  if (
    result.result_id !== meta.result_id ||
    !isRecord(result.schedule) || !isRecord(result.schedule.artifact_ref) ||
    result.schedule.artifact_ref.artifact_id !== meta.schedule_artifact_id
  ) {
    return {
      code: "validation_error",
      message:
        "B02 Result result_id/schedule_artifact_id was not allocated for this run",
    };
  }
  return null;
}

function parseB02Result(text: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.trim());
  } catch {
    throw new TypeError("B02 Agent output is not valid JSON");
  }
  if (!isB02Result(parsed)) {
    throw new TypeError("B02 Agent output is not a valid Result");
  }
  return parsed;
}

function isB02Result(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  if (
    REQUIRED_RESULT_KEYS.some((key) =>
      !Object.prototype.hasOwnProperty.call(value, key)
    )
  ) return false;
  if (
    typeof value.result_id !== "string" || value.result_id.length === 0 ||
    typeof value.run_id !== "string" || value.run_id.length === 0
  ) return false;
  if (!isResultInputSummary(value.input_summary)) return false;
  if (
    !Array.isArray(value.spatial_layers) ||
    !value.spatial_layers.every(isArtifactRef) ||
    !Array.isArray(value.curves) || !value.curves.every(isArtifactRef)
  ) {
    return false;
  }
  if (
    !isRecord(value.schedule) || !isArtifactRef(value.schedule.artifact_ref)
  ) return false;
  if (
    !Array.isArray(value.preparation_tasks) ||
    !value.preparation_tasks.every(isPreparationTask)
  ) return false;
  if (!isRecord(value.metrics) || !isResultMetrics(value.metrics)) return false;
  if (
    !isRecord(value.quality) ||
    typeof value.quality.quality_status !== "string" ||
    typeof value.quality.quality_note !== "string"
  ) return false;
  if (!isRecord(value.solver) || !isResultSolver(value.solver)) return false;
  if (
    !Array.isArray(value.assumptions) ||
    !value.assumptions.every((item) => typeof item === "string")
  ) return false;
  if (!Array.isArray(value.sources) || !value.sources.every(isResultSource)) {
    return false;
  }
  if (!isRecord(value.missing_reasons)) return false;
  if (
    Object.values(value.missing_reasons).some((reason) =>
      typeof reason !== "string"
    )
  ) return false;
  return value.data_kind === undefined || typeof value.data_kind === "string";
}

function isResultInputSummary(value: unknown): boolean {
  return isRecord(value) &&
    typeof value.request_id === "string" &&
    typeof value.scene_id === "string" &&
    Number.isInteger(value.revision) && Number(value.revision) >= 1 &&
    typeof value.operation === "string";
}

function isArtifactRef(value: unknown): boolean {
  return isRecord(value) &&
    typeof value.artifact_id === "string" && value.artifact_id.length > 0;
}

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && parseIsoToEpoch(value) !== null;
}

function isPreparationTask(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return typeof value.task_id === "string" &&
    typeof value.field_id === "string" &&
    (typeof value.team_id === "string" || value.team_id === null) &&
    (value.planned_start === null || isTimestamp(value.planned_start)) &&
    (value.planned_end === null || isTimestamp(value.planned_end)) &&
    isTimestamp(value.deadline) &&
    (value.slack_s === null ||
      (Number.isSafeInteger(value.slack_s) && Number(value.slack_s) >= 0)) &&
    (value.status === "scheduled" || value.status === "unscheduled" ||
      value.status === "completed_locked") &&
    typeof value.reason === "string";
}

function isResultMetrics(value: Record<string, unknown>): boolean {
  const nullableNumber = (item: unknown) =>
    item === null ||
    (typeof item === "number" && Number.isFinite(item));
  return Number.isInteger(value.team_count) && Number(value.team_count) >= 1 &&
    Number.isInteger(value.completed_task_count) &&
    Number(value.completed_task_count) >= 0 &&
    Number.isInteger(value.on_time_task_count) &&
    Number(value.on_time_task_count) >= 0 &&
    (typeof value.temperature_variable === "string" ||
      value.temperature_variable === null) &&
    nullableNumber(value.elevation_m) && nullableNumber(value.t_min_c) &&
    nullableNumber(value.threshold_c) &&
    (typeof value.threshold_source === "string" ||
      value.threshold_source === null) &&
    nullableNumber(value.below_threshold_duration_s) &&
    Array.isArray(value.intervals) &&
    value.intervals.every((interval) =>
      isRecord(interval) && isTimestamp(interval.start_at) &&
      isTimestamp(interval.end_at)
    ) &&
    nullableNumber(value.missing_fraction) &&
    Number(value.missing_fraction) >= 0 &&
    Number(value.missing_fraction) <= 1 &&
    (typeof value.spatial_representativeness === "string" ||
      value.spatial_representativeness === null);
}

function isResultSolver(value: Record<string, unknown>): boolean {
  return typeof value.solver_status === "string" &&
    (typeof value.solver_version === "string" ||
      value.solver_version === null) &&
    (value.objective_value === null ||
      (typeof value.objective_value === "number" &&
        Number.isFinite(value.objective_value))) &&
    Array.isArray(value.limitations) &&
    value.limitations.every((item) => typeof item === "string") &&
    (typeof value.proof_reference === "string" ||
      value.proof_reference === null);
}

function isResultSource(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return [
    "observation",
    "forecast",
    "reanalysis",
    "remote_sensing_inference",
    "user_input",
    "synthetic",
  ].includes(String(value.data_kind)) &&
    typeof value.processing_type === "string" &&
    typeof value.version === "string" && isTimestamp(value.retrieved_at);
}

interface AgentParameters {
  scenario: string;
  temperature_curve_c: number[];
  threshold_c: number;
  field_offsets: {
    "field-a": number;
    "field-b": number;
    "field-c": number;
  };
  notes: string;
}

const AGENT_PARAMETER_KEYS = [
  "field_offsets",
  "notes",
  "scenario",
  "temperature_curve_c",
  "threshold_c",
] as const;

export function resolveAgentInputParameters(
  parameters: Record<string, unknown>,
) {
  return {
    ...parameters,
    threshold_c: parameters.threshold_c ?? -2,
    temperature_curve_c: parameters.temperature_curve_c ??
      [...MANIFEST_MODERATE_CURVE_C],
    field_offsets: parameters.field_offsets ?? {
      ...MANIFEST_MODERATE_FIELD_OFFSETS,
    },
  };
}

export function parseAgentParameters(
  text: string,
  input?: AgentParameterInput,
): AgentParameters {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.trim());
  } catch {
    throw new TypeError("Agent output is not valid JSON");
  }
  if (!isRecord(parsed)) {
    throw new TypeError("Agent output must be a JSON object");
  }
  const providedKeys = Object.keys(parsed)
    .filter((key) => key !== "field_offsets")
    .sort();
  const expectedKeys = [...AGENT_PARAMETER_KEYS]
    .filter((key) => key !== "field_offsets")
    .sort();
  if (
    providedKeys.length !== expectedKeys.length ||
    providedKeys.some((key, index) => key !== expectedKeys[index])
  ) {
    throw new TypeError(
      "Agent output must contain only scenario, temperature_curve_c, threshold_c, notes and optional field_offsets",
    );
  }
  if (typeof parsed.scenario !== "string" || parsed.scenario.length === 0) {
    throw new TypeError("scenario must be a non-empty string");
  }
  if (!isFiniteCurve(parsed.temperature_curve_c)) {
    throw new TypeError(
      "temperature_curve_c must contain exactly 14 finite numbers",
    );
  }
  let temperatureCurve = [...parsed.temperature_curve_c];
  const rawThreshold = Number(parsed.threshold_c);
  const threshold_c = Number.isFinite(rawThreshold) && rawThreshold <= 0
    ? rawThreshold
    : -2;
  const usedDefaultThreshold = !Number.isFinite(rawThreshold) ||
    rawThreshold > 0;
  if (typeof parsed.notes !== "string") {
    throw new TypeError("notes must be a string");
  }
  const rawOffsets = isRecord(parsed.field_offsets) ? parsed.field_offsets : {};
  let fieldOffsets: AgentParameters["field_offsets"] = {
    "field-a": 0,
    "field-b": 0,
    "field-c": 0,
  };
  let usedDefaultOffsets = false;
  for (const fieldId of ["field-a", "field-b", "field-c"] as const) {
    const numericValue = Number(rawOffsets[fieldId]);
    if (Number.isFinite(numericValue)) {
      fieldOffsets[fieldId] = numericValue;
    } else {
      usedDefaultOffsets = true;
    }
  }
  const defaultNotes: string[] = [];
  if (usedDefaultThreshold) {
    defaultNotes.push("threshold_c 缺失或非法，使用默认 -2");
  }
  if (usedDefaultOffsets) {
    defaultNotes.push("field_offsets 缺失或非法，使用默认 0");
  }
  if (input) {
    const inputCurve = isFiniteCurve(input.temperature_curve_c)
      ? input.temperature_curve_c
      : null;
    if (
      inputCurve !== null && isAllZeroCurve(temperatureCurve) &&
      !isAllZeroCurve(inputCurve)
    ) {
      temperatureCurve = [...inputCurve];
      defaultNotes.push("Agent 返回全 0 温度曲线，已保留输入曲线");
    }

    const inputOffsets = normalizeInputOffsets(input.field_offsets);
    if (
      inputOffsets !== null && isAllZeroOffsets(fieldOffsets) &&
      !isAllZeroOffsets(inputOffsets)
    ) {
      fieldOffsets = inputOffsets;
      defaultNotes.push("Agent 返回全 0 field_offsets，已保留输入 offsets");
    }
  }
  const notes = defaultNotes.length > 0
    ? `${parsed.notes}${parsed.notes.length > 0 ? "\n" : ""}${
      defaultNotes.join("\n")
    }`
    : parsed.notes;

  return {
    scenario: parsed.scenario,
    temperature_curve_c: temperatureCurve,
    threshold_c,
    field_offsets: fieldOffsets,
    notes,
  };
}

function isFiniteCurve(value: unknown): value is number[] {
  return Array.isArray(value) && value.length === 14 &&
    value.every((point) => typeof point === "number" && Number.isFinite(point));
}

function isAllZeroCurve(value: number[]): boolean {
  return value.every((point) => point === 0);
}

function isAllZeroOffsets(value: AgentParameters["field_offsets"]): boolean {
  return Object.values(value).every((offset) => offset === 0);
}

function normalizeInputOffsets(
  value: unknown,
): AgentParameters["field_offsets"] | null {
  if (!isRecord(value)) return null;
  const offsets: AgentParameters["field_offsets"] = {
    "field-a": 0,
    "field-b": 0,
    "field-c": 0,
  };
  let found = false;
  for (const fieldId of ["field-a", "field-b", "field-c"] as const) {
    if (!(fieldId in value)) continue;
    const numericValue = Number(value[fieldId]);
    if (!Number.isFinite(numericValue)) return null;
    offsets[fieldId] = numericValue;
    found = true;
  }
  return found ? offsets : null;
}

function summarizeText(text: string): string {
  return text.trim().slice(0, 500);
}

function getCircuitState(): CircuitState {
  return processCounters.get("circuit") === 1 ? "open" : "normal";
}

function sessionFromHeaders(request: Request, now: number) {
  const sessionId = request.headers.get("X-Minus3-Session-Id");
  const issuedAt = numberHeader(request, "X-Minus3-Session-Issued-At");
  const expiresAt = numberHeader(request, "X-Minus3-Session-Expires-At");
  return { sessionId, issuedAt, expiresAt, now };
}

function numberHeader(request: Request, name: string): number | null {
  const value = request.headers.get(name);
  if (value === null || value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

async function readJsonBody(
  request: Request,
): Promise<Record<string, unknown>> {
  const raw = await request.text();
  if (raw.length === 0) return {};
  if (raw.length > 65_536) {
    throw new ApiError(
      413,
      "payload_too_large",
      "JSON body must be at most 64 KiB",
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ApiError(400, "invalid_json", "Request body must be valid JSON");
  }
  if (!isRecord(parsed)) {
    throw new ApiError(
      400,
      "invalid_body",
      "Request body must be a JSON object",
    );
  }
  return parsed;
}

function extractEvents(payload: unknown): Array<Record<string, unknown>> {
  if (!isRecord(payload)) return [];
  const candidate = Array.isArray(payload.data) ? payload.data : payload.events;
  if (!Array.isArray(candidate)) return [];
  return candidate.filter(isRecord);
}

function textFromEvent(event: Record<string, unknown>): string {
  if (!Array.isArray(event.content)) return "";
  return event.content
    .filter(isRecord)
    .filter((part) => part.type === "text" && typeof part.text === "string")
    .map((part) => part.text as string)
    .join("");
}

export function recoverRunMetaFromEvents(
  events: Array<Record<string, unknown>>,
  expectedRunId?: string,
): RunMeta | null {
  const userMessage = events
    .filter((event) => event.type === "user.message")
    .map(textFromEvent)
    .find((text) => text.length > 0);
  if (!userMessage) return null;

  if (userMessage.includes("在环境执行：")) {
    const startMarker = "printf '%s' '";
    const endMarker = "' | python3 -m services.compute";
    const start = userMessage.indexOf(startMarker);
    const end = userMessage.indexOf(endMarker, start + startMarker.length);
    if (start < 0 || end < 0) return null;
    try {
      const input = JSON.parse(
        userMessage.slice(start + startMarker.length, end),
      );
      if (!isRecord(input) || !isRecord(input.scene)) return null;
      const metadata = parseRequestMetadata(userMessage);
      const sceneId = metadata?.scene_id ?? input.scene.scene_id;
      const revision = metadata?.revision ?? input.scene.revision;
      if (
        typeof sceneId !== "string" || sceneId.length === 0 ||
        typeof revision !== "number" || !Number.isInteger(revision) ||
        revision < 1 || sceneId !== input.scene.scene_id ||
        revision !== input.scene.revision
      ) return null;
      const runId = expectedRunId ?? metadata?.run_id ?? input.run_id;
      const requestId = metadata?.request_id ?? input.request_id;
      if (typeof runId !== "string" || typeof requestId !== "string") {
        return null;
      }
      if (metadata?.run_id !== undefined && metadata.run_id !== runId) {
        return null;
      }
      const resultId = metadata?.result_id ?? input.result_id;
      const scheduleArtifactId = metadata?.schedule_artifact_id ??
        input.schedule_artifact_id;
      const resultRunId = metadata?.run_id ?? input.run_id;
      const priorityFieldIds = metadata?.priority_field_ids ?? [];
      if (
        typeof resultId !== "string" ||
        typeof scheduleArtifactId !== "string" ||
        typeof resultRunId !== "string" || !Array.isArray(priorityFieldIds) ||
        !priorityFieldIds.every((id) => typeof id === "string")
      ) return null;
      return {
        scene_id: sceneId,
        revision,
        input_parameters: {
          temperature_curve_c: [...MANIFEST_MODERATE_CURVE_C],
          field_offsets: { ...MANIFEST_MODERATE_FIELD_OFFSETS },
          threshold_c: -2,
          scenario: B02_YUDONG_DATASET,
        },
        dataset: B02_YUDONG_DATASET,
        b02_input_json: JSON.stringify(input),
        request_id: requestId,
        run_id: runId,
        result_id: resultId,
        schedule_artifact_id: scheduleArtifactId,
        result_run_id: resultRunId,
        priority_field_ids: [...priorityFieldIds],
      };
    } catch {
      return null;
    }
  }

  const inputMarker = "Input: ";
  const inputIndex = userMessage.lastIndexOf(inputMarker);
  if (inputIndex < 0) return null;
  try {
    const input = JSON.parse(
      userMessage.slice(inputIndex + inputMarker.length),
    );
    if (!isRecord(input) || !isRecord(input.parameters)) return null;
    const parameters = input.parameters;
    const sceneId = parameters.scene_id;
    const revision = parameters.revision;
    if (
      typeof sceneId !== "string" || sceneId.length === 0 ||
      typeof revision !== "number" || !Number.isInteger(revision) ||
      revision < 1
    ) return null;
    const runId = expectedRunId ?? "";
    return {
      scene_id: sceneId,
      revision,
      input_parameters: {
        temperature_curve_c: parameters.temperature_curve_c,
        field_offsets: parameters.field_offsets,
        threshold_c: parameters.threshold_c,
        scenario: parameters.scenario,
      },
      dataset: null,
      b02_input_json: null,
      request_id: typeof input.requestId === "string" ? input.requestId : null,
      run_id: runId,
      result_id: `${runId}-result`,
      schedule_artifact_id: `${runId}-schedule`,
      result_run_id: runId,
      priority_field_ids: [],
    };
  } catch {
    return null;
  }
}

function parseRequestMetadata(text: string): Record<string, unknown> | null {
  const marker = "MINUS3_REQUEST_METADATA ";
  const line = text.split("\n").find((item) => item.startsWith(marker));
  if (!line) return null;
  try {
    const parsed = JSON.parse(line.slice(marker.length));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function normalizeTimestamp(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    const epochMs = Math.abs(value) > 10_000_000_000 ? value : value * 1000;
    const wholeSecond = Math.floor(epochMs / 1000) * 1000;
    try {
      return toIsoString(wholeSecond);
    } catch {
      return null;
    }
  }
  if (typeof value !== "string") return null;
  const parsed = parseIsoToEpoch(value);
  if (parsed === null) return null;
  return toIsoString(Math.floor(parsed / 1000) * 1000);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isPolygon(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && value.type === "Polygon" &&
    Array.isArray(value.coordinates) &&
    value.coordinates.length > 0;
}

function errorResponse(
  error: unknown,
  headers: Record<string, string>,
): Response {
  if (error instanceof ApiError) {
    return Response.json(
      { error: error.code, code: error.code, message: error.message },
      { status: error.httpStatus, headers },
    );
  }
  return Response.json(
    {
      error: "internal_error",
      code: "internal_error",
      message: "An unexpected structured error occurred",
    },
    { status: 500, headers },
  );
}

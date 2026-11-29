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

const CLOUD_API = "https://api.qoder.com.cn/api/v1/cloud";
const CLOUD_AGENT_ID = "agent_00wra6e7nv8jk092ywxj";
const CLOUD_ENVIRONMENT_ID = "env_00wra2vm67h1d5heqmyk";
const CREATE_TIMEOUT_MS = 900;
const GET_TIMEOUT_MS = 5_000;
const PLACEHOLDER_START_AT = "2026-11-25T17:00:00+08:00";
const RATE_LIMIT_EFFECTIVE_FROM = Date.parse("2026-11-30T18:00:00+08:00");

// Deliberately unreliable: process-local only. Replace with persistent atomic storage.
const processCounters = new Map<string, number>();

class ApiError extends Error {
  constructor(
    readonly httpStatus: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

Deno.serve(async (request) => {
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
});

async function createRun(
  body: Record<string, unknown>,
  request: Request,
  headers: Record<string, string>,
): Promise<Response> {
  const pat = Deno.env.get("MINUS3_PAT");
  if (!pat) {
    throw new ApiError(503, "missing_pat", "MINUS3_PAT is not configured");
  }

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
  try {
    const sessionId = await createCloudSession(pat, signal);
    await sendCloudMessage(
      sessionId,
      { aoi, parameters, requestId },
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
  const pat = Deno.env.get("MINUS3_PAT");
  if (!pat) {
    throw new ApiError(503, "missing_pat", "MINUS3_PAT is not configured");
  }
  if (typeof runId !== "string" || runId.length === 0) {
    throw new ApiError(
      400,
      "invalid_run_id",
      "run_id must be a non-empty string",
    );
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

  let status: "queued" | "completed" | "failed" = "queued";
  let error: Record<string, unknown> | null = null;
  let result: unknown = null;
  const terminalEvent = text.length > 0 ? agentMessages[0] : failure;

  if (text.length > 0) {
    try {
      const parameters = parseAgentParameters(text);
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
        scene_id: "placeholder-scene",
        revision: 1,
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
  } else if (failure) {
    status = "failed";
    error = {
      code: "agent_failed",
      message: "Cloud Agents reported a failed event",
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
  input: { aoi: unknown; parameters: unknown; requestId: unknown },
  pat: string,
  signal: AbortSignal,
): Promise<void> {
  const instruction = [
    "You are the Zero Minus Three parameter extraction agent.",
    "Return ONLY one compact JSON object with exactly these five fields: scenario, temperature_curve_c, threshold_c, field_offsets, notes.",
    "temperature_curve_c must contain 14 hourly numbers; field_offsets must contain field-a, field-b and field-c.",
    "Do not calculate t_min, durations, intervals, schedules or any Result fields.",
    "Do not output Markdown fences or any text outside the JSON object.",
    `Input: ${JSON.stringify(input)}`,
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

function parseAgentParameters(text: string): AgentParameters {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.trim());
  } catch {
    throw new TypeError("Agent output is not valid JSON");
  }
  if (!isRecord(parsed)) {
    throw new TypeError("Agent output must be a JSON object");
  }
  const keys = Object.keys(parsed).sort();
  const expectedKeys = [...AGENT_PARAMETER_KEYS].sort();
  if (
    keys.length !== expectedKeys.length ||
    keys.some((key, index) => key !== expectedKeys[index])
  ) {
    throw new TypeError(
      "Agent output must contain only the five parameter fields",
    );
  }
  if (typeof parsed.scenario !== "string" || parsed.scenario.length === 0) {
    throw new TypeError("scenario must be a non-empty string");
  }
  if (!Array.isArray(parsed.temperature_curve_c)) {
    throw new TypeError("temperature_curve_c must be an array");
  }
  if (
    typeof parsed.threshold_c !== "number" ||
    !Number.isFinite(parsed.threshold_c)
  ) {
    throw new TypeError("threshold_c must be a finite number");
  }
  if (typeof parsed.notes !== "string") {
    throw new TypeError("notes must be a string");
  }
  if (!isRecord(parsed.field_offsets)) {
    throw new TypeError("field_offsets must be an object");
  }
  const offsetKeys = Object.keys(parsed.field_offsets).sort();
  const expectedOffsetKeys = ["field-a", "field-b", "field-c"];
  if (
    offsetKeys.length !== expectedOffsetKeys.length ||
    offsetKeys.some((key, index) => key !== expectedOffsetKeys[index])
  ) {
    throw new TypeError(
      "field_offsets must contain only field-a, field-b and field-c",
    );
  }
  for (const fieldId of expectedOffsetKeys) {
    const value = parsed.field_offsets[fieldId];
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new TypeError(`field_offsets.${fieldId} must be a finite number`);
    }
  }

  return {
    scenario: parsed.scenario,
    temperature_curve_c: parsed.temperature_curve_c as number[],
    threshold_c: parsed.threshold_c,
    field_offsets: {
      "field-a": parsed.field_offsets["field-a"] as number,
      "field-b": parsed.field_offsets["field-b"] as number,
      "field-c": parsed.field_offsets["field-c"] as number,
    },
    notes: parsed.notes,
  };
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

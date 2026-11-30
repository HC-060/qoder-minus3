// 网关适配层（唯一字段映射点）。依据 C《网关集成接口文档》2026-11-28 17:06：
// 会话：三个请求头（名字大小写敏感），Expires-At 必须精确等于 Issued-At + 604800000。
// create_run：POST ?action=create_run  body {aoi, parameters?, request_id?} → 202 {run_id, status}
// get_run   ：GET  ?action=get_run&run_id=... → {run_id, status, started_at, ended_at,
//              execution_environment, error, missing_reasons, result?: {result_id, text}}
// result.text 当前是"验收回执"字符串（GW-AGENT-001 后才会变成真计算），解析必须容错。
import type { Scene } from '../contracts/types';
import { GATEWAY_BASE, GATEWAY_PATH } from './config';

export class GatewayError extends Error {
  code: string;
  status?: number;
  detail?: string;
  constructor(code: string, message: string, status?: number, detail?: string) {
    super(message);
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

const SID_KEY = 'minus3_sid';
const ISS_KEY = 'minus3_sid_issued';
const EXP_KEY = 'minus3_sid_expires';
const WEEK_MS = 604800000;

interface Session {
  id: string;
  issuedAt: number;
  expiresAt: number;
}

const memorySession: { current: Session | null } = { current: null };

function readNum(key: string): number | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const n = Number(raw);
    return Number.isSafeInteger(n) ? n : null;
  } catch {
    return null;
  }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // 隐私模式/配额：退回内存会话
  }
}

export function getSession(): Session {
  const now = Date.now();
  let id: string | null = null;
  let issuedAt: number | null = null;
  let expiresAt: number | null = null;
  try {
    id = localStorage.getItem(SID_KEY);
  } catch {
    id = memorySession.current?.id ?? null;
  }
  issuedAt = readNum(ISS_KEY) ?? memorySession.current?.issuedAt ?? null;
  expiresAt = readNum(EXP_KEY) ?? memorySession.current?.expiresAt ?? null;

  const valid =
    typeof id === 'string' &&
    id !== '' &&
    issuedAt !== null &&
    expiresAt !== null &&
    expiresAt === issuedAt + WEEK_MS &&
    now >= issuedAt &&
    now < expiresAt;

  if (valid) {
    const s = { id: id as string, issuedAt: issuedAt as number, expiresAt: expiresAt as number };
    memorySession.current = s;
    return s;
  }

  const fresh: Session = {
    id: typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `sid-${now}-${Math.random().toString(36).slice(2)}`,
    issuedAt: now,
    expiresAt: now + WEEK_MS,
  };
  write(SID_KEY, fresh.id);
  write(ISS_KEY, String(fresh.issuedAt));
  write(EXP_KEY, String(fresh.expiresAt));
  memorySession.current = fresh;
  return fresh;
}

export function sessionHeaders(): Record<string, string> {
  const s = getSession();
  return {
    'Content-Type': 'application/json',
    'X-Minus3-Session-Id': s.id,
    'X-Minus3-Session-Issued-At': String(s.issuedAt),
    'X-Minus3-Session-Expires-At': String(s.expiresAt),
  };
}

async function readJson<T>(resp: Response, text: string): Promise<T> {
  if (!text) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    if (resp.status >= 500) throw new GatewayError('cloud_error', `云端网关暂不可用（HTTP ${resp.status}）。`, resp.status);
    throw new GatewayError('invalid_cloud_response', '网关返回不是合法 JSON。', resp.status, text.slice(0, 300));
  }
}

function errorFrom(resp: Response, body: { error?: string; code?: string; message?: string } | null, text: string): GatewayError {
  if (resp.status >= 500 && !body?.code && !body?.error) {
    return new GatewayError('cloud_error', `云端网关暂不可用（HTTP ${resp.status}）。`, resp.status);
  }
  const code = body?.code || body?.error || `http_${resp.status}`;
  if (code === 'sites_gateway_origin_forbidden') {
    return new GatewayError(code, '正式网关要求同站提交，请从正式站发起计算。', resp.status);
  }
  if (code === 'invalid_session' || (code === 'rate_limited' && body?.message === 'Rate limit rejected: invalid_session')) {
    return new GatewayError('invalid_session', '网关未通过会话校验，请稍后重试。', resp.status);
  }
  const message = body?.message || `网关返回 HTTP ${resp.status}`;
  return new GatewayError(code, message, resp.status, text.slice(0, 300));
}

export interface CreateRunResponse {
  run_id: string;
  status: string;
}

export interface RunResponse {
  run_id: string;
  status: string;
  started_at: string | null;
  ended_at: string | null;
  execution_environment?: { runtime: string; version: string };
  error?: { code?: string; message?: string } | null;
  missing_reasons?: Record<string, string>;
  // 2026-11-28 更新：completed 时为完整 Result（13 字段）；仍兼容旧回执（{result_id, text}），由 runService 归一化判定。
  result?: unknown;
}

function priorityFieldIdsFromScene(scene: Scene): string[] {
  for (const assumption of [...scene.assumptions].reverse()) {
    const match = assumption.match(/用户优先田块\s+(.+?)；/);
    if (match) return match[1].split('、').map((id) => id.trim()).filter(Boolean);
  }
  return [];
}

export function buildCreateRunBody(scene: Scene, requestId: string, dataset: 'b01-yudong' | 'fixture') {
  return {
    aoi: scene.aoi,
    scene: { ...scene, priority_field_ids: priorityFieldIdsFromScene(scene) },
    parameters: {
      dataset,
      scene_id: scene.scene_id,
      revision: scene.revision,
      team_count: scene.constraints.team_count,
      departure_time: scene.constraints.departure_time,
      blocked_edges: scene.constraints.blocked_edges,
      completed_tasks: scene.constraints.completed_tasks,
    },
    request_id: requestId,
  };
}

export async function gatewayCreateRun(scene: Scene, requestId: string, dataset: 'b01-yudong' | 'fixture', signal?: AbortSignal): Promise<CreateRunResponse> {
  const body = buildCreateRunBody(scene, requestId, dataset);
  let resp: Response;
  try {
    resp = await fetch(`${GATEWAY_BASE}${GATEWAY_PATH}?action=create_run`, {
      method: 'POST',
      headers: sessionHeaders(),
      body: JSON.stringify(body),
      signal,
    });
  } catch (e) {
    throw new GatewayError('network', '无法连接云端网关（网络或部署不可达）。', undefined, String(e));
  }
  const text = await resp.text();
  const data = await readJson<CreateRunResponse & { error?: string; code?: string; message?: string }>(resp, text);
  if (!resp.ok) throw errorFrom(resp, data, text);
  if (!data.run_id) throw new GatewayError('invalid_cloud_response', 'create_run 未返回 run_id。', resp.status, text.slice(0, 300));
  return data;
}

export async function gatewayGetRun(runId: string, signal?: AbortSignal): Promise<RunResponse> {
  let resp: Response;
  try {
    resp = await fetch(`${GATEWAY_BASE}${GATEWAY_PATH}?action=get_run&run_id=${encodeURIComponent(runId)}`, {
      method: 'GET',
      headers: sessionHeaders(),
      signal,
    });
  } catch (e) {
    throw new GatewayError('network', '无法连接云端网关（网络或部署不可达）。', undefined, String(e));
  }
  const text = await resp.text();
  const data = await readJson<RunResponse & { error?: string; code?: string; message?: string }>(resp, text);
  if (!resp.ok) throw errorFrom(resp, data, text);
  return data;
}

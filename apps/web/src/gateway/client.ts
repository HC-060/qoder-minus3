// 网关适配层（字段映射的唯一位置）。依据 C 2026-11-28 确认：
// create_run 请求：POST /functions/v1/app?action=create_run
//   { scene_id, revision, operation, request_id, constraints }
// get_run  请求：POST ?action=get_run { run_id } → { run, result? }
// artifact 不内嵌；result.spatial_layers 等为受控读取地址（有有效期），按需再取。
// error.code 枚举：validation_error / stale_revision / run_not_found / rate_limited /
//                  quota_exceeded / cloud_error / internal
import type { Scene, Run, Result } from '../contracts/types';
import { GATEWAY_BASE, GATEWAY_PATH } from './config';

export type GatewayErrorCode = 'validation_error' | 'stale_revision' | 'run_not_found' | 'rate_limited' | 'quota_exceeded' | 'cloud_error' | 'internal';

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

const KNOWN: ReadonlySet<string> = new Set<GatewayErrorCode>([
  'validation_error', 'stale_revision', 'run_not_found', 'rate_limited', 'quota_exceeded', 'cloud_error', 'internal',
]);

function endpoint(action: 'create_run' | 'get_run'): string {
  return `${GATEWAY_BASE}${GATEWAY_PATH}?action=${action}`;
}

export interface GatewayEnvelope {
  run?: Run;
  result?: Result;
}

async function post(action: 'create_run' | 'get_run', body: unknown, signal?: AbortSignal): Promise<GatewayEnvelope> {
  let resp: Response;
  try {
    resp = await fetch(endpoint(action), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
  } catch (e) {
    throw new GatewayError('network', '无法连接云端网关（网络或部署不可达）。', undefined, String(e));
  }
  const text = await resp.text();
  let data: GatewayEnvelope & { error?: { code?: string; message?: string } | string } = {};
  if (text) {
    try {
      data = JSON.parse(text) as typeof data;
    } catch {
      throw new GatewayError('bad_response', '网关返回不是合法 JSON。', resp.status, text.slice(0, 300));
    }
  }
  if (!resp.ok) {
    const err = data.error;
    const message = typeof err === 'string' ? err : err?.message ?? `网关返回 HTTP ${resp.status}`;
    const raw = typeof err === 'object' && err?.code ? err.code : '';
    const code = KNOWN.has(raw) ? raw : 'internal';
    throw new GatewayError(code, message, resp.status, text.slice(0, 300));
  }
  return data;
}

export interface CreateRunPayload {
  scene: Scene;
  baseResultId: string | null;
}

export async function gatewayCreateRun(payload: CreateRunPayload, requestId: string, signal?: AbortSignal): Promise<GatewayEnvelope> {
  const { scene } = payload;
  // 真实网关校验（2026-11-28 实测）：aoi 必须为 GeoJSON Polygon；一并传 time_window/field_refs。
  return post(
    'create_run',
    {
      scene_id: scene.scene_id,
      revision: scene.revision,
      operation: 'plan_preparation',
      request_id: requestId,
      constraints: scene.constraints,
      aoi: scene.aoi,
      time_window: scene.time_window,
      field_refs: scene.field_refs,
    },
    signal,
  );
}

export async function gatewayGetRun(runId: string, signal?: AbortSignal): Promise<GatewayEnvelope> {
  return post('get_run', { run_id: runId }, signal);
}
// 网关适配层：唯一的字段映射点。服务端实现尚未落地，以下形状按 07 §5–§6 推导，待 C 确认。
// 请求：POST {GATEWAY_PATH}?action=create_run  body {schema_version,request_id,scene_id,revision,operation,scene,base_result_ref?}
// 响应：{run: Run, result?: Result, artifact?: Artifact}；
// 轮询：POST {GATEWAY_PATH}?action=get_run  body {run_id}  → 同上（result 在 completed 后出现）。
import type { Scene, Run, Result, Artifact } from '../contracts/types';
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

function endpoint(action: 'create_run' | 'get_run'): string {
  return `${GATEWAY_BASE}${GATEWAY_PATH}?action=${action}`;
}

interface GatewayEnvelope {
  run?: Run;
  result?: Result;
  artifact?: Artifact;
  error?: { code?: string; message?: string } | string;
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
    throw new GatewayError('NETWORK', '无法连接云端网关（网络或部署不可达）。', undefined, String(e));
  }
  const text = await resp.text();
  let data: GatewayEnvelope = {};
  if (text) {
    try {
      data = JSON.parse(text) as GatewayEnvelope;
    } catch {
      throw new GatewayError('BAD_RESPONSE', '网关返回不是合法 JSON。', resp.status, text.slice(0, 300));
    }
  }
  if (!resp.ok) {
    const err = data.error;
    const message = typeof err === 'string' ? err : err?.message ?? `网关返回 HTTP ${resp.status}`;
    throw new GatewayError(typeof err === 'object' && err?.code ? err.code : `HTTP_${resp.status}`, message, resp.status, text.slice(0, 300));
  }
  return data;
}

export interface CreateRunPayload {
  scene: Scene;
  baseResult: Result | null;
  priorityFieldIds: string[];
}

export async function gatewayCreateRun(payload: CreateRunPayload, requestId: string, signal?: AbortSignal): Promise<GatewayEnvelope> {
  const { scene } = payload;
  return post(
    'create_run',
    {
      schema_version: '0.1',
      request_id: requestId,
      scene_id: scene.scene_id,
      revision: scene.revision,
      operation: 'plan_preparation',
      goal: { priority_rule: scene.constraints.priority_rule, priority_field_ids: payload.priorityFieldIds },
      scene,
      base_result_id: payload.baseResult?.result_id ?? null,
    },
    signal,
  );
}

export async function gatewayGetRun(runId: string, signal?: AbortSignal): Promise<GatewayEnvelope> {
  return post('get_run', { run_id: runId }, signal);
}
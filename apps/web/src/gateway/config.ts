// 运行数据源配置。remote = Sites 函数网关（同源 /functions/v1/app）；demo = 本地演示推算。
export type RunSource = 'remote' | 'demo';

const envSource = (import.meta.env?.VITE_RUN_SOURCE as string | undefined)?.trim();
const envBase = (import.meta.env?.VITE_GATEWAY_BASE as string | undefined)?.trim();
const runtimeBase = (globalThis as { __MINUS3_GATEWAY_BASE__?: string }).__MINUS3_GATEWAY_BASE__;

export const RUN_SOURCE: RunSource = envSource === 'demo' ? 'demo' : 'remote';
export const DEFAULT_REMOTE_ORIGIN = 'https://minus3-app-rnbqqpcb1da.qoder.zone';
const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(globalThis.location?.hostname ?? '');
// 正式网关要求同源请求。本地可以显式指定允许本地访问的测试网关。
export const GATEWAY_BASE = ((runtimeBase ?? envBase) || '').replace(/\/+$/, '');
export const CAN_SUBMIT_CLOUD = !loopback || runtimeBase !== undefined || Boolean(envBase);
export const GATEWAY_PATH = '/functions/v1/app';

// 运行数据源配置。remote = Sites 函数网关（/functions/v1/app）；demo = 本地演示推算。
// 默认 remote：没有网关就如实失败，不把本地演示冒充云端。
export type RunSource = 'remote' | 'demo';

const envSource = (import.meta.env?.VITE_RUN_SOURCE as string | undefined)?.trim();
const envBase = (import.meta.env?.VITE_GATEWAY_BASE as string | undefined)?.trim();
const runtimeBase = (globalThis as { __MINUS3_GATEWAY_BASE__?: string }).__MINUS3_GATEWAY_BASE__;

export const RUN_SOURCE: RunSource = envSource === 'demo' ? 'demo' : 'remote';
export const GATEWAY_BASE: string = ((runtimeBase ?? envBase) || '').replace(/\/+$/, '');
export const GATEWAY_PATH = '/functions/v1/app';
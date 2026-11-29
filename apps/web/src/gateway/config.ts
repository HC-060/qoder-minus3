// 运行数据源配置。remote = Sites 函数网关（同源 /functions/v1/app）；demo = 本地演示推算。
export type RunSource = 'remote' | 'demo';

const envSource = (import.meta.env?.VITE_RUN_SOURCE as string | undefined)?.trim();
const envBase = (import.meta.env?.VITE_GATEWAY_BASE as string | undefined)?.trim();
const runtimeBase = (globalThis as { __MINUS3_GATEWAY_BASE__?: string }).__MINUS3_GATEWAY_BASE__;

export const RUN_SOURCE: RunSource = envSource === 'demo' ? 'demo' : 'remote';
// 同源部署时为空字符串（相对路径）；本地联调可指向测试站。
export const GATEWAY_BASE: string = ((runtimeBase ?? envBase) || '').replace(/\/+$/, '');
export const GATEWAY_PATH = '/functions/v1/app';
export const DEFAULT_REMOTE_ORIGIN = 'https://minus3-app-rnbqqpcb1da.qoder.zone';
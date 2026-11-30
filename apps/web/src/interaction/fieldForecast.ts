import type { Position, TemperaturePoint } from '../contracts/types';
import { isoIn8, ms } from '../demo/demoData';
import { isMapPosition } from '../map/fieldGeometry';

export const HOUR_MS = 3_600_000;
export const FORECAST_HOURS = 72;
export const FORECAST_MODEL = 'ECMWF IFS HRES';
export const ARRIVAL_APPROACH_MS = 2 * HOUR_MS;
const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';

export interface FieldForecast {
  data_kind: 'forecast';
  retrievedAt: string;
  grid: Position;
  elevationM: number | null;
  temperatures: TemperaturePoint[];
}

export type ForecastState =
  | { status: 'loading'; forecast?: FieldForecast }
  | { status: 'ready'; forecast: FieldForecast }
  | { status: 'error'; message: string; forecast?: FieldForecast };

export interface UserField {
  data_kind: 'user_input';
  id: string;
  name: string;
  vertices: Position[];
  thresholdC: number;
  manualArrivalAt: string | null;
}

export function parseBeijingArrival(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const time = ms(value + ':00+08:00');
  return Number.isFinite(time) && isoIn8(time).slice(0, 16) === value ? isoIn8(time) : null;
}

export function fieldDateTime(time: number) {
  return isoIn8(time).slice(5, 16).replace('T', ' ');
}

export function forecastFromResponse(payload: unknown, retrievedAt: string): FieldForecast {
  if (!payload || typeof payload !== 'object') throw new Error('预报服务返回空数据。');
  const response = payload as {
    latitude?: unknown; longitude?: unknown; elevation?: unknown;
    utc_offset_seconds?: unknown; hourly_units?: { temperature_2m?: unknown; time?: unknown };
    hourly?: { time?: unknown; temperature_2m?: unknown };
  };
  const grid = [response.longitude, response.latitude];
  const times = response.hourly?.time;
  const values = response.hourly?.temperature_2m;
  if (!isMapPosition(grid) || response.utc_offset_seconds !== 0 ||
    response.hourly_units?.temperature_2m !== '°C' || response.hourly_units.time !== 'unixtime' ||
    !Array.isArray(times) || !Array.isArray(values) || times.length === 0 || times.length !== values.length) {
    throw new Error('预报返回的坐标、单位或逐小时数据有缺失。');
  }
  const temperatures = times.slice(0, FORECAST_HOURS).map((at, i): TemperaturePoint => {
    if (!Number.isSafeInteger(at) || at <= 0 || at > 8_640_000_000_000 || at % 3600 !== 0 ||
      (i > 0 && at <= times[i - 1])) {
      throw new Error('预报时间序列格式不正确。');
    }
    const valid_at = new Date(at * 1000).toISOString();
    const value = values[i];
    return typeof value === 'number' && Number.isFinite(value)
      ? { valid_at, temperature_c: value }
      : { valid_at, temperature_c: null, missing_reason: '预报服务未提供该时刻的 2 米气温。' };
  });
  return {
    data_kind: 'forecast',
    retrievedAt,
    grid,
    elevationM: typeof response.elevation === 'number' && Number.isFinite(response.elevation) ? response.elevation : null,
    temperatures,
  };
}

export async function fetchFieldForecast([lng, lat]: Position, signal: AbortSignal): Promise<FieldForecast> {
  const query = new URLSearchParams({
    latitude: lat.toFixed(2), longitude: lng.toFixed(2),
    hourly: 'temperature_2m', temperature_unit: 'celsius', forecast_hours: String(FORECAST_HOURS),
    timeformat: 'unixtime', timezone: 'GMT', elevation: 'nan',
    cell_selection: 'nearest', models: 'ecmwf_ifs',
  });
  const response = await fetch(FORECAST_URL + '?' + query, {
    signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
  });
  if (!response.ok) throw new Error('预报暂不可用（HTTP ' + response.status + '），可以重试或手动设定时间。');
  return forecastFromResponse(await response.json(), new Date().toISOString());
}

export type ForecastArrival =
  | { kind: 'crossing' | 'starts-below' | 'incomplete'; at: number }
  | { kind: 'none' | 'unknown' };

export function forecastArrival(forecast: FieldForecast, thresholdC: number): ForecastArrival {
  let gap = false;
  let previous: number | null = null;
  for (const { valid_at, temperature_c } of forecast.temperatures) {
    const at = ms(valid_at);
    if (previous !== null && at - previous !== HOUR_MS) gap = true;
    if (temperature_c === null) gap = true;
    else if (temperature_c < thresholdC) {
      if (gap) return { kind: 'incomplete', at };
      return { kind: previous === null ? 'starts-below' : 'crossing', at };
    }
    previous = at;
  }
  return { kind: gap || forecast.temperatures.length < FORECAST_HOURS ? 'unknown' : 'none' };
}

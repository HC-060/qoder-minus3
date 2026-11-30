import type { Field, Result, Scene, WeatherSeries } from '../contracts/types';
import { fieldsBounds } from '../demo/datasets';
import type { DatasetId } from '../demo/datasets';
import { ms } from '../demo/demoData';
import { coldFrontScenario, firstCoolingHour } from '../map/coldFront';
import type { ColdFrontScenario } from '../map/coldFront';
import { playbackDomain } from '../map/mapUtils';

const HOUR_MS = 3_600_000;
export const CASE_SLIDER_MAX = 1000;
export const LOCAL_WINDOW_TICK = 370;

export interface CaseReplay {
  start: number;
  localStart: number;
  end: number;
  arrivalAt: number | null;
  scenario: ColdFrontScenario | null;
}

export function buildCaseReplay(dataset: DatasetId, fields: Field[], scene: Scene, weather: WeatherSeries, result: Result): CaseReplay {
  const local = playbackDomain(scene, weather, result);
  const bounds = fieldsBounds(fields);
  if (!bounds) return { start: local.start, localStart: local.start, end: local.end, arrivalAt: null, scenario: null };
  const scenario = coldFrontScenario(dataset, [
    (bounds[0][0] + bounds[1][0]) / 2, (bounds[0][1] + bounds[1][1]) / 2,
  ]);
  // 豫东有一段午后回暖，演练前缘对齐之后重新跌破样例阈值的时刻。
  const threshold = dataset === 'yudong' ? result.metrics.threshold_c : null;
  const onset = firstCoolingHour(weather.temperatures, local.start, local.end, threshold);
  const arrivalAt = onset ?? Math.max(local.start, Math.min(local.end - 1000, ms(scene.constraints.departure_time)));
  return {
    start: Math.min(local.start, arrivalAt - scenario.arrivalHour * HOUR_MS),
    localStart: local.start,
    end: local.end,
    arrivalAt,
    scenario,
  };
}

export function frontHourAt(replay: CaseReplay, time: number) {
  if (!replay.scenario || replay.arrivalAt === null) return 0;
  return Math.max(0, Math.min(replay.scenario.endHour, replay.scenario.arrivalHour + (time - replay.arrivalAt) / HOUR_MS));
}

export function caseSliderAt(replay: CaseReplay, time: number) {
  const { start, localStart, end } = replay;
  const split = start < localStart ? LOCAL_WINDOW_TICK : 0;
  const clamped = Math.max(start, Math.min(end, time));
  return clamped < localStart ? split * (clamped - start) / (localStart - start)
    : split + (CASE_SLIDER_MAX - split) * (clamped - localStart) / (end - localStart);
}

export function caseTimeAt(replay: CaseReplay, slider: number) {
  const { start, localStart, end } = replay;
  const split = start < localStart ? LOCAL_WINDOW_TICK : 0;
  const clamped = Math.max(0, Math.min(CASE_SLIDER_MAX, slider));
  return Math.round(clamped < split ? start + (localStart - start) * clamped / split
    : localStart + (end - localStart) * (clamped - split) / (CASE_SLIDER_MAX - split));
}

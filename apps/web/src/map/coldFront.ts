import type { Feature, FeatureCollection } from 'geojson';
import type { Position, TemperaturePoint } from '../contracts/types';
import type { DatasetId } from '../demo/datasets';

const RADIANS = Math.PI / 180;
const EARTH_RADIUS_KM = 6371;
const HOUR_MS = 3_600_000;

interface Waypoint {
  name: string;
  point: Position;
  hour: number;
}

export interface ColdFrontScenario {
  data_kind: 'synthetic';
  stops: Waypoint[];
  targetName: string;
  arrivalHour: number;
  endHour: number;
}

// 西北路（中路）教学情景。位置、用时和气团几何均为演练参数。
const NORTHERN_STOPS: Waypoint[] = [
  { name: '西伯利亚南部', point: [89.5, 54.8], hour: 0 },
  { name: '蒙古高原', point: [103.5, 46.8], hour: 30 },
  { name: '河套', point: [108.1, 40.8], hour: 48 },
  { name: '华北', point: [111.8, 37.8], hour: 60 },
];

export function coldFrontScenario(dataset: DatasetId, target: Position): ColdFrontScenario {
  const stops = [...NORTHERN_STOPS];
  if (dataset === 'demo') {
    stops.push(
      { name: '黄淮', point: [114.6, 34.65], hour: 70 },
      { name: '江淮', point: [117.2, 32.4], hour: 81 },
    );
  }
  const arrivalHour = dataset === 'demo' ? 92 : 70;
  const targetName = dataset === 'demo' ? '杭州样区' : '豫东样区';
  stops.push({ name: targetName, point: target, hour: arrivalHour });
  if (dataset === 'demo') {
    stops.push({ name: '浙南', point: [120.5, 27.1], hour: 103 });
  } else {
    stops.push({ name: '江淮', point: [117.2, 32.4], hour: 81 }, { name: '江南', point: [119.0, 30.4], hour: 91 });
  }
  return { data_kind: 'synthetic', stops, targetName, arrivalHour, endHour: stops[stops.length - 1].hour };
}

export function frontPosition(scenario: ColdFrontScenario, elapsed: number) {
  const hour = Math.max(0, Math.min(scenario.endHour, elapsed));
  const nextIndex = scenario.stops.findIndex((stop) => stop.hour > hour);
  const target = scenario.stops[scenario.stops.length - 1];
  if (nextIndex < 0) return { point: target.point, from: target, toward: null };
  const from = scenario.stops[nextIndex - 1];
  const toward = scenario.stops[nextIndex];
  const ratio = (hour - from.hour) / (toward.hour - from.hour);
  const point: Position = [
    from.point[0] + (toward.point[0] - from.point[0]) * ratio,
    from.point[1] + (toward.point[1] - from.point[1]) * ratio,
  ];
  return { point, from, toward };
}

function heading([fromLng, fromLat]: Position, [toLng, toLat]: Position) {
  const a = fromLat * RADIANS;
  const b = toLat * RADIANS;
  const lngDiff = (toLng - fromLng) * RADIANS;
  return Math.atan2(
    Math.sin(lngDiff) * Math.cos(b),
    Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(lngDiff),
  );
}

function offset([lng, lat]: Position, bearing: number, km: number): Position {
  const phi = lat * RADIANS;
  const arc = km / EARTH_RADIUS_KM;
  const latitude = Math.asin(Math.sin(phi) * Math.cos(arc) + Math.cos(phi) * Math.sin(arc) * Math.cos(bearing));
  const longitude = lng * RADIANS + Math.atan2(
    Math.sin(bearing) * Math.sin(arc) * Math.cos(phi),
    Math.cos(arc) - Math.sin(phi) * Math.sin(latitude),
  );
  return [longitude / RADIANS, latitude / RADIANS];
}

function polygon(kind: string, points: Position[]): Feature {
  return {
    type: 'Feature', properties: { kind },
    geometry: { type: 'Polygon', coordinates: [[...points, points[0]]] },
  };
}

export function frontFrame(scenario: ColdFrontScenario, elapsed: number) {
  const hour = Math.max(0, Math.min(scenario.endHour, elapsed));
  const position = frontPosition(scenario, hour);
  const forward = heading(frontPosition(scenario, hour - 3).point, frontPosition(scenario, hour + 3).point);
  const progress = hour / scenario.endHour;
  const halfWidth = 465 + 290 * Math.sin(progress * Math.PI * 0.78);
  const length = 760 + 400 * Math.sin(progress * Math.PI);
  const bend = 100 + 145 * progress;
  const lip = (cross: number) => -bend * cross ** 2 + 30 * cross;
  const at = (cross: number, along: number) =>
    offset(offset(position.point, forward + Math.PI / 2, cross * halfWidth), forward, along);
  const xs = Array.from({ length: 33 }, (_, i) => i / 16 - 1);
  const edge = xs.map((x) => at(x, lip(x)));
  const back = Array.from({ length: 23 }, (_, i) => {
    const angle = (i + 1) / 24 * Math.PI;
    const x = Math.cos(angle);
    return at(x, lip(x) - length * Math.sin(angle));
  });
  const envelope = [...edge, ...back].reverse();
  const core = Array.from({ length: 36 }, (_, i) => {
    const angle = i / 36 * 2 * Math.PI;
    const x = 0.67 * Math.cos(angle);
    return at(x, lip(x) - length * (0.49 + 0.31 * Math.sin(angle)));
  });
  const teeth = [-0.78, -0.52, -0.26, 0, 0.26, 0.52, 0.78].map((x) => polygon('triangle', [
    at(x - 0.055, lip(x - 0.055)),
    at(x + 0.055, lip(x + 0.055)),
    at(x, lip(x) + halfWidth * 0.11),
  ]));
  const features: Feature[] = [
    polygon('air', envelope),
    polygon('core', core),
    { type: 'Feature', properties: { kind: 'edge' }, geometry: { type: 'LineString', coordinates: edge } },
    ...teeth,
  ];
  const geojson: FeatureCollection = { type: 'FeatureCollection', features };
  return { ...position, geojson, envelope, passedTarget: hour >= scenario.arrivalHour };
}

export type ColdFrontFrame = ReturnType<typeof frontFrame>;

export function frontBounds(scenario: ColdFrontScenario): [Position, Position] {
  const points = scenario.stops.flatMap((stop, i) => [
    ...frontFrame(scenario, stop.hour).envelope,
    ...(i > 0 ? frontFrame(scenario, (stop.hour + scenario.stops[i - 1].hour) / 2).envelope : []),
  ]);
  const lngs = points.map(([lng]) => lng);
  const lats = points.map(([, lat]) => lat);
  return [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]];
}

export function firstCoolingHour(samples: TemperaturePoint[], start: number, end: number, threshold: number | null = null): number | null {
  const temperatures = new Map(samples.map(({ valid_at, temperature_c }) => [Date.parse(valid_at), temperature_c]));
  const hours = [...temperatures.keys()].filter((hour) => hour >= start && hour < end).sort((a, b) => a - b);
  return hours.find((hour) => {
    const previous = temperatures.get(hour - HOUR_MS);
    const current = temperatures.get(hour);
    if (previous == null || current == null) return false;
    return threshold === null ? current < previous : previous >= threshold && current < threshold;
  }) ?? null;
}

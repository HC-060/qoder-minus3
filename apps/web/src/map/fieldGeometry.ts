import type { Position } from '../contracts/types';

const EPSILON = 1e-14;
export const MAX_BOUNDARY_POINTS = 256;

export function isMapPosition(value: unknown): value is Position {
  return Array.isArray(value) && value.length === 2 &&
    value.every((coordinate) => typeof coordinate === 'number' && Number.isFinite(coordinate)) &&
    Math.abs(value[0]) <= 180 && Math.abs(value[1]) <= 85.05;
}

function orientation(a: Position, b: Position, c: Position) {
  const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  return Math.abs(cross) < EPSILON ? 0 : Math.sign(cross);
}

function onSegment(a: Position, b: Position, p: Position) {
  return p[0] >= Math.min(a[0], b[0]) && p[0] <= Math.max(a[0], b[0]) &&
    p[1] >= Math.min(a[1], b[1]) && p[1] <= Math.max(a[1], b[1]);
}

function crosses(a: Position, b: Position, c: Position, d: Position) {
  const abc = orientation(a, b, c);
  const abd = orientation(a, b, d);
  const cda = orientation(c, d, a);
  const cdb = orientation(c, d, b);
  return (abc * abd < 0 && cda * cdb < 0) ||
    (!abc && onSegment(a, b, c)) || (!abd && onSegment(a, b, d)) ||
    (!cda && onSegment(c, d, a)) || (!cdb && onSegment(c, d, b));
}

export function fieldBoundaryError(vertices: Position[]): string | null {
  const n = vertices.length;
  if (n < 3) return '至少沿边界标 3 个点。';
  if (n > MAX_BOUNDARY_POINTS) return '边界点太多，请简化后再保存。';
  if (!vertices.every(isMapPosition)) return '边界包含无效坐标。';
  const [min, max] = boundaryBounds(vertices);
  if (max[0] - min[0] > 180) return '边界跨越经度接缝，请分开绘制。';
  const origin = vertices[0];
  let doubledArea = 0;
  for (let i = 0; i < n; i += 1) {
    const a = vertices[i];
    const b = vertices[(i + 1) % n];
    const before = vertices[(i + n - 1) % n];
    if ((a[0] === b[0] && a[1] === b[1]) ||
      (orientation(before, a, b) === 0 && (onSegment(before, a, b) || onSegment(a, b, before)))) {
      return '相邻边界重复或重叠，请撤销后沿田边标点。';
    }
    doubledArea += (a[0] - origin[0]) * (b[1] - origin[1]) - (b[0] - origin[0]) * (a[1] - origin[1]);
    for (let j = i + 2; j < n; j += 1) {
      if (i === 0 && j === n - 1) continue;
      if (crosses(a, b, vertices[j], vertices[(j + 1) % n])) {
        return '边界有交叉，请撤销后按顺序沿田边标点。';
      }
    }
  }
  return Math.abs(doubledArea) < EPSILON ? '边界必须围成有面积的田块。' : null;
}

export function boundaryBounds(vertices: Position[]): [Position, Position] {
  const lngs = vertices.map(([lng]) => lng);
  const lats = vertices.map(([, lat]) => lat);
  return [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]];
}

// 取多边形中部的最长内部线段中点，凹形田块也能得到边界内的代表点。
export function fieldReferencePoint(vertices: Position[]): Position {
  const [[west, south], [east, north]] = boundaryBounds(vertices);
  const lat = (south + north) / 2;
  const intersections = vertices.flatMap(([lngA, latA], i) => {
    const [lngB, latB] = vertices[(i + 1) % vertices.length];
    return (latA > lat) === (latB > lat) ? [] : [lngA + (lat - latA) * (lngB - lngA) / (latB - latA)];
  }).sort((a, b) => a - b);
  let lng = (west + east) / 2;
  let width = 0;
  for (let i = 0; i + 1 < intersections.length; i += 2) {
    const left = intersections[i];
    const right = intersections[i + 1];
    if (right - left > width) {
      width = right - left;
      lng = (left + right) / 2;
    }
  }
  return [lng, lat];
}

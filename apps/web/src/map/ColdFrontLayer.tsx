import { useEffect, useRef, useState } from 'react';
import type { FeatureCollection } from 'geojson';
import { Map as MLMap } from 'maplibre-gl';
import type { FilterSpecification, GeoJSONSource } from 'maplibre-gl';
import type { Position } from '../contracts/types';
import { baseStyle, MAP_ATTRIBUTION } from './baseMap';
import type { ColdFrontFrame, ColdFrontScenario } from './coldFront';
import { EMPTY_FC } from './mapUtils';
import { MapAnchor } from './WeatherOverlay';

const FRONT_SOURCE = 'cold-front';
const ROUTE_SOURCE = 'cold-front-route';
const EDGE_CASING = 'cold-front-edge-casing';
const EDGE_COLOR = '#176bb5';
const EDGE: FilterSpecification = ['==', ['get', 'kind'], 'edge'];
const DIRECTION_MARKER = 'cold-front-direction-marker';
const LOCAL_SYMBOL_ZOOM = 8;

export function addColdFrontLayers(map: MLMap, airBefore?: string, edgeBefore?: string) {
  map.addSource(FRONT_SOURCE, { type: 'geojson', data: EMPTY_FC });
  map.addLayer({
    id: 'cold-air', type: 'fill', source: FRONT_SOURCE, filter: ['==', ['get', 'kind'], 'air'],
    paint: { 'fill-color': '#59aee3', 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 7, 0.31, 11, 0.22] },
  }, airBefore);
  map.addLayer({
    id: 'cold-air-outline', type: 'line', source: FRONT_SOURCE, filter: ['==', ['get', 'kind'], 'air'],
    paint: { 'line-color': '#4297cc', 'line-width': 1.2, 'line-opacity': 0.55 },
  }, airBefore);
  map.addLayer({
    id: 'cold-air-core', type: 'fill', source: FRONT_SOURCE, filter: ['==', ['get', 'kind'], 'core'],
    paint: { 'fill-color': '#2d8ccf', 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 7, 0.21, 11, 0.12] },
  }, airBefore);
  map.addLayer({
    id: EDGE_CASING, type: 'line', source: FRONT_SOURCE, filter: EDGE,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#f2faff', 'line-width': ['interpolate', ['linear'], ['zoom'], 7, 4, 11, 6] },
  }, edgeBefore);
  map.addLayer({
    id: 'cold-front-edge', type: 'line', source: FRONT_SOURCE, filter: EDGE,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': EDGE_COLOR, 'line-width': ['interpolate', ['linear'], ['zoom'], 7, 2.3, 11, 3.5] },
  }, edgeBefore);
  map.addLayer({
    id: 'cold-front-triangles', type: 'fill', source: FRONT_SOURCE, maxzoom: LOCAL_SYMBOL_ZOOM,
    filter: ['==', ['get', 'kind'], 'triangle'], paint: { 'fill-color': EDGE_COLOR },
  }, edgeBefore);

  // 区域图的三角形是地理多边形，放大到田块时改用沿同一前缘分布的屏幕符号。
  const icon = document.createElement('canvas');
  icon.width = 26;
  icon.height = 16;
  const context = icon.getContext('2d');
  if (!context) return;
  context.beginPath();
  context.moveTo(0, icon.height);
  context.lineTo(icon.width / 2, 0);
  context.lineTo(icon.width, icon.height);
  context.fillStyle = EDGE_COLOR;
  context.fill();
  map.addImage(DIRECTION_MARKER, context.getImageData(0, 0, icon.width, icon.height), { pixelRatio: 2 });
  map.addLayer({
    id: 'cold-front-direction', type: 'symbol', source: FRONT_SOURCE, minzoom: LOCAL_SYMBOL_ZOOM, filter: EDGE,
    layout: {
      'symbol-placement': 'line', 'symbol-spacing': 48,
      'icon-image': DIRECTION_MARKER, 'icon-anchor': 'bottom', 'icon-keep-upright': false,
      'icon-rotation-alignment': 'map', 'icon-allow-overlap': true, 'icon-ignore-placement': true,
    },
  }, edgeBefore);
}

export function useColdFrontFrame(map: MLMap | null, frame: ColdFrontFrame | null) {
  useEffect(() => {
    map?.getSource<GeoJSONSource>(FRONT_SOURCE)?.setData(frame?.geojson ?? EMPTY_FC);
  }, [map, frame]);
}

function addRouteLayers(map: MLMap) {
  map.addSource(ROUTE_SOURCE, { type: 'geojson', data: EMPTY_FC });
  map.addLayer({
    id: 'cold-front-path', type: 'line', source: ROUTE_SOURCE, filter: ['==', ['geometry-type'], 'LineString'],
    paint: { 'line-color': '#485968', 'line-width': 2.3, 'line-dasharray': [1.1, 1.8], 'line-opacity': 0.78 },
  }, EDGE_CASING);
  map.addLayer({
    id: 'cold-front-path-stops', type: 'circle', source: ROUTE_SOURCE, filter: ['==', ['geometry-type'], 'Point'],
    paint: {
      'circle-radius': ['match', ['get', 'endpoint'], 1, 5, 2, 6, 3.1],
      'circle-color': ['match', ['get', 'endpoint'], 2, '#db973d', '#f4fbff'],
      'circle-stroke-color': '#2e5e78', 'circle-stroke-width': 1.45,
    },
  }, EDGE_CASING);
}

function useColdFrontRoute(map: MLMap | null, scenario: ColdFrontScenario) {
  useEffect(() => {
    if (!map) return;
    const { stops } = scenario;
    const data: FeatureCollection = {
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: stops.map(({ point }) => point) } },
        ...stops.map(({ point, hour: stopHour }, i) => ({
          type: 'Feature' as const,
          properties: { endpoint: i === 0 ? 1 : stopHour === scenario.arrivalHour ? 2 : 0 },
          geometry: { type: 'Point' as const, coordinates: point },
        })),
      ],
    };
    map.getSource<GeoJSONSource>(ROUTE_SOURCE)?.setData(data);
  }, [map, scenario]);
}

function ColdFrontWaypoints({ map, scenario }: { map: MLMap; scenario: ColdFrontScenario }) {
  return (
    <>
      {scenario.stops.filter((stop) => stop.hour === 0 || stop.hour === scenario.arrivalHour).map((stop) => (
        <MapAnchor key={stop.name} map={map} point={stop.point} className="front-map-marker">
          <span className="front-waypoint" data-waypoint={stop.hour === 0 ? 'origin' : 'target'}>{stop.name}</span>
        </MapAnchor>
      ))}
    </>
  );
}

export function ColdFrontInset({ scenario, frame, bounds, onClose }: {
  scenario: ColdFrontScenario; frame: ColdFrontFrame; bounds: [Position, Position]; onClose: () => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MLMap | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const { from, toward, passedTarget } = frame;
  const location = passedTarget
    ? `已过${scenario.targetName}${toward ? ` · 向${toward.name}` : ''}`
    : `${from.name} → ${toward?.name ?? scenario.targetName}`;

  useEffect(() => {
    if (!container.current) return;
    let instance: MLMap;
    try {
      instance = new MLMap({
        container: container.current, style: baseStyle, center: [104, 43], zoom: 1,
        interactive: false, attributionControl: false, renderWorldCopies: false,
      });
    } catch {
      setUnavailable(true);
      return;
    }
    const show = () => {
      addColdFrontLayers(instance);
      addRouteLayers(instance);
      setMap(instance);
    };
    if (instance.isStyleLoaded()) show();
    else instance.once('style.load', show);
    return () => { instance.off('style.load', show); instance.remove(); };
  }, []);
  useColdFrontFrame(map, frame);
  useColdFrontRoute(map, scenario);

  useEffect(() => {
    if (!map) return;
    const fit = () => {
      map.resize();
      map.fitBounds(bounds, {
        padding: { top: 8, bottom: 10, left: 16, right: 16 },
        duration: 0,
      });
    };
    fit();
    const resize = new ResizeObserver(fit);
    resize.observe(map.getContainer());
    return () => resize.disconnect();
  }, [bounds, map]);

  return (
    <aside className="cold-front-inset" aria-label="寒潮区域前缘">
      <header><strong>寒潮南下</strong><span>合成路径</span><button type="button" onClick={onClose} aria-label="收起寒潮区域图">✕</button></header>
      <p className="front-location">{location}</p>
      <div className="front-map-surface" ref={container} hidden={unavailable}>
        {map && <ColdFrontWaypoints map={map} scenario={scenario} />}
        <small title={MAP_ATTRIBUTION}>底图 © Esri</small>
      </div>
      {unavailable && <p className="front-location">区域地图暂不可用</p>}
      <div className="front-legend" aria-label="寒潮传播图例">
        <span><i className="front-edge-key" />冷锋前缘</span><span><i className="front-air-key" />锋后冷空气</span>
      </div>
    </aside>
  );
}

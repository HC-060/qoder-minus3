import { useEffect, useMemo } from 'react';
import type { GeoJSONSource, Map as MLMap, MapMouseEvent } from 'maplibre-gl';
import type { Feature, FeatureCollection } from 'geojson';
import type { Position } from '../contracts/types';
import { ms } from '../demo/demoData';
import type { FieldPlanner } from '../interaction/useFieldPlanner';
import { fieldReferencePoint, isMapPosition } from './fieldGeometry';
import { EMPTY_FC } from './mapUtils';
import { manualPhaseAt, MapAnchor, temperatureView, WeatherHalo, WeatherReadout } from './WeatherOverlay';

export type FieldCamera = { bounds: [Position, Position] } | { point: Position };

const FIELD_SOURCE = 'user-fields';
const DRAFT_SOURCE = 'user-boundary-draft';
const FIELD_FILL = 'user-fields-fill';

export function addCustomFieldLayers(map: MLMap) {
  map.addSource(FIELD_SOURCE, { type: 'geojson', data: EMPTY_FC });
  map.addLayer({
    id: FIELD_FILL, type: 'fill', source: FIELD_SOURCE,
    paint: {
      'fill-color': ['match', ['get', 'phase'],
        'below', '#4f67f5', 'cooling', '#00b2ef', 'warming', '#7bc0aa', 'steady', '#50bda8', '#6a9f9a'],
      'fill-opacity': ['match', ['get', 'phase'], 'below', 0.57, 'cooling', 0.43, 'unknown', 0.16, 0.25],
    },
  });
  map.addLayer({
    id: 'user-fields-border', type: 'line', source: FIELD_SOURCE,
    paint: {
      'line-color': ['case', ['==', ['get', 'manual'], 'arrived'], '#b6bbff',
        ['boolean', ['get', 'selected'], false], '#ffe092', '#d2efe5'],
      'line-width': ['case', ['boolean', ['get', 'selected'], false], 3, 2],
    },
  });
  map.addSource(DRAFT_SOURCE, { type: 'geojson', data: EMPTY_FC });
  map.addLayer({
    id: 'user-draft-fill', type: 'fill', source: DRAFT_SOURCE, filter: ['==', ['geometry-type'], 'Polygon'],
    paint: { 'fill-color': '#ffdb81', 'fill-opacity': 0.24 },
  });
  map.addLayer({
    id: 'user-draft-closing-edge', type: 'line', source: DRAFT_SOURCE, filter: ['==', ['geometry-type'], 'Polygon'],
    paint: { 'line-color': '#ffdf88', 'line-width': 2, 'line-dasharray': [2, 2] },
  });
  map.addLayer({
    id: 'user-draft-edges', type: 'line', source: DRAFT_SOURCE, filter: ['==', ['geometry-type'], 'LineString'],
    paint: { 'line-color': '#ffe6a2', 'line-width': 3 },
  });
  map.addLayer({
    id: 'user-draft-vertices', type: 'circle', source: DRAFT_SOURCE, filter: ['==', ['geometry-type'], 'Point'],
    paint: { 'circle-color': '#fff4c4', 'circle-radius': 5, 'circle-stroke-color': '#623708', 'circle-stroke-width': 1.5 },
  });
}

function draftFeatures(vertices: Position[] | undefined): FeatureCollection {
  if (!vertices?.length) return EMPTY_FC;
  const features: Feature[] = vertices.map((coordinates) => ({
    type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates },
  }));
  if (vertices.length >= 2) features.push({
    type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: vertices },
  });
  if (vertices.length >= 3) features.push({
    type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[...vertices, vertices[0]]] },
  });
  return { type: 'FeatureCollection', features };
}

export function CustomFieldLayer({ map, planner, camera, zoom, onSelect }: {
  map: MLMap; planner: FieldPlanner; camera: FieldCamera | null; zoom: number; onSelect: (id: string) => void;
}) {
  const { fields, selected, forecasts, draft, timeMs, playing, addPoint, cancel } = planner;
  const drawing = draft !== null;
  const locations = useMemo(() => new Map(fields.map((field) => [field.id, fieldReferencePoint(field.vertices)])), [fields]);
  const plots = useMemo(() => fields.map((field) => {
    const forecast = forecasts[field.id]?.forecast ?? null;
    const manual = manualPhaseAt(field.manualArrivalAt ? ms(field.manualArrivalAt) : null, timeMs);
    return { field, forecast, manual, reading: temperatureView(forecast, timeMs, field.thresholdC) };
  }), [fields, forecasts, timeMs]);
  const active = plots.find(({ field }) => field.id === selected?.id);

  useEffect(() => {
    (map.getSource(FIELD_SOURCE) as GeoJSONSource).setData({
      type: 'FeatureCollection',
      features: plots.map(({ field, manual, reading }) => ({
        type: 'Feature',
        properties: { id: field.id, selected: field.id === selected?.id, phase: reading.phase, manual },
        geometry: { type: 'Polygon', coordinates: [[...field.vertices, field.vertices[0]]] },
      })),
    });
  }, [map, plots, selected?.id]);

  useEffect(() => {
    (map.getSource(DRAFT_SOURCE) as GeoJSONSource).setData(draftFeatures(draft?.vertices));
  }, [map, draft]);

  useEffect(() => () => {
    if (!map.getStyle()) return;
    (map.getSource(FIELD_SOURCE) as GeoJSONSource | undefined)?.setData(EMPTY_FC);
    (map.getSource(DRAFT_SOURCE) as GeoJSONSource | undefined)?.setData(EMPTY_FC);
  }, [map]);

  useEffect(() => {
    if (!camera) return;
    const id = window.requestAnimationFrame(() => {
      map.resize();
      if ('point' in camera) map.easeTo({ center: camera.point, zoom: 15.5, duration: 550 });
      else map.fitBounds(camera.bounds, {
        padding: { top: 90, bottom: 85, left: 38, right: 38 }, maxZoom: 16.5, duration: 520,
      });
    });
    return () => window.cancelAnimationFrame(id);
  }, [camera, map]);

  useEffect(() => {
    const click = (event: MapMouseEvent) => {
      if (drawing) {
        const { lng, lat } = event.lngLat.wrap();
        const point: Position = [lng, lat];
        if (isMapPosition(point)) addPoint(point);
      } else {
        const field = map.queryRenderedFeatures(event.point, { layers: [FIELD_FILL] })[0];
        if (typeof field?.properties.id === 'string') onSelect(field.properties.id);
      }
    };
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === 'Escape') cancel();
      if (event.key === 'Enter' && event.target === map.getCanvas()) {
        event.preventDefault();
        const { lng, lat } = map.getCenter().wrap();
        const point: Position = [lng, lat];
        if (isMapPosition(point)) addPoint(point);
      }
    };
    map.on('click', click);
    const container = map.getContainer();
    if (drawing) {
      container.classList.add('field-drawing-map');
      map.doubleClickZoom.disable();
      window.addEventListener('keydown', keyboard);
    }
    return () => {
      map.off('click', click);
      if (drawing) {
        container.classList.remove('field-drawing-map');
        map.doubleClickZoom.enable();
        window.removeEventListener('keydown', keyboard);
      }
    };
  }, [addPoint, cancel, drawing, map, onSelect]);

  if (drawing) return null;
  const point = active ? locations.get(active.field.id) : undefined;
  return (
    <>
      {zoom >= 9 && fields.map((field) => (
        <MapAnchor key={field.id} map={map} point={locations.get(field.id)!} className="user-field-marker">
          <button type="button" className="field-label" aria-pressed={field.id === selected?.id}
            onClick={(event) => { event.stopPropagation(); onSelect(field.id); }}>
            {field.name}
          </button>
        </MapAnchor>
      ))}
      {active && (active.forecast || active.field.manualArrivalAt) && timeMs !== null && (
        <>
          {point && zoom >= 9 && (
            <WeatherHalo map={map} point={point} compact phase={active.reading.phase} manual={active.manual} playing={playing} />
          )}
          <WeatherReadout
            title={active.field.name + ' · 到达推演'}
            scope={active.forecast ? '逐小时格点预报 · 北京时间' : '手动设定 · 北京时间'}
            reading={active.reading} threshold={active.field.thresholdC}
            manual={active.manual} manualArrivalAt={active.field.manualArrivalAt}
          />
        </>
      )}
    </>
  );
}

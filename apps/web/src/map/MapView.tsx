import { useEffect, useRef, useState } from 'react';
import { Map as MLMap, Marker, GeoJSONSource } from 'maplibre-gl';
import type { FeatureCollection, Feature } from 'geojson';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useStore } from '../state/store';
import { DEMO_CENTER, fieldCentroid, hhmmIn8, ms } from '../demo/demoData';
import { fieldsBounds } from '../demo/datasets';
import type { Position } from '../contracts/types';
import type { FieldPlanner } from '../interaction/useFieldPlanner';
import { addCustomFieldLayers, CustomFieldLayer } from './CustomFieldLayer';
import type { FieldCamera } from './CustomFieldLayer';
import { baseStyle, IMAGERY_ATTRIBUTION, MAP_ATTRIBUTION } from './baseMap';
import { addColdFrontLayers, useColdFrontFrame } from './ColdFrontLayer';
import type { ColdFrontFrame } from './coldFront';
import { temperatureView, WeatherHalo, WeatherReadout } from './WeatherOverlay';
import {
  blockedEdgesFC, EMPTY_FC, fieldName, fieldsFC, routesFC, STATE_LABEL,
  taskStateAt, teamName, teamPositions, tryInitializeMap,
} from './mapUtils';

const NATIONAL_CENTER: [number, number] = [106.5, 34.5];

export type Basemap = 'map' | 'imagery';

// 离线兜底：瓦片全部失败时仍显示示意经纬网与演示田块，并明确提示底图不可用。
function graticuleFC(): FeatureCollection {
  const features: Feature[] = [];
  for (let lon = -180; lon <= 180; lon += 10) {
    features.push({
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates: [[lon, -60], [lon, 80]] },
    });
  }
  for (let lat = -60; lat <= 80; lat += 10) {
    features.push({
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates: [[-180, lat], [180, lat]] },
    });
  }
  return { type: 'FeatureCollection', features };
}

export function MapView({ basemap, custom, front }: {
  basemap: Basemap;
  custom?: { planner: FieldPlanner; camera: FieldCamera | null; onSelect: (id: string) => void };
  front: ColdFrontFrame | null;
}) {
  const { state, dispatch, current, compareBase, cloudResult } = useStore();
  const showCase = !custom;
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const showCaseRef = useRef(showCase);
  const [ready, setReady] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(3.4);
  const [outsideNotice, setOutsideNotice] = useState(false);
  const [tileFailure, setTileFailure] = useState<Record<Basemap, boolean>>({ map: false, imagery: false });
  const fieldMarkersRef = useRef(new Map<string, Marker>());
  const teamMarkersRef = useRef(new Map<string, Marker>());
  const staticMarkersRef = useRef<{ demo?: Marker; depot?: Marker; grid?: Marker }>({});
  const justBoxedRef = useRef(0);
  const threshold = cloudResult ? null : current.result.metrics.threshold_c;
  const weather = temperatureView(state.weather, state.timeMs, threshold);

  useEffect(() => { showCaseRef.current = showCase; }, [showCase]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const initialized = tryInitializeMap(() => new MLMap({
      container,
      style: baseStyle,
      center: NATIONAL_CENTER,
      zoom: 3.4,
      minZoom: 2.5,
      maxZoom: 18,
      maxPitch: 0,
      attributionControl: false,
    }));
    if (!initialized.map) {
      setMapError(initialized.error);
      return;
    }
    const map = initialized.map;
    map.boxZoom.disable();
    mapRef.current = map;
    if (import.meta.env.DEV) {
      (window as unknown as { __minus3map?: MLMap }).__minus3map = map;
    }
    let setupDone = false;
    const setup = () => {
      if (setupDone) return;
      if (!map.getStyle()) return; // 样式未就绪，交给 styledata / 轮询兜底
      try {
        map.addSource('graticule', { type: 'geojson', data: graticuleFC() });
      map.addLayer({
        id: 'graticule',
        type: 'line',
        source: 'graticule',
        paint: { 'line-color': '#c9d2dc', 'line-width': 0.6 },
      }, 'basemap');
      map.addSource('fields', { type: 'geojson', data: EMPTY_FC });
      map.addSource('routes-current', { type: 'geojson', data: EMPTY_FC });
      map.addSource('routes-base', { type: 'geojson', data: EMPTY_FC });
      map.addSource('blocked', { type: 'geojson', data: EMPTY_FC });
      // 作物行纹理：白色行条 sprite，被 fill-color  tint，让田块读作"种植地块"而非调试矩形。
      const pc = document.createElement('canvas');
      pc.width = 24;
      pc.height = 24;
      const pctx = pc.getContext('2d');
      if (pctx) {
        pctx.clearRect(0, 0, 24, 24);
        pctx.fillStyle = 'rgba(255,255,255,0.9)';
        for (let y = 0; y < 24; y += 6) pctx.fillRect(0, y, 24, 2);
        if (!map.hasImage('crop-rows')) map.addImage('crop-rows', pctx.getImageData(0, 0, 24, 24));
      }
      map.addLayer({
        id: 'fields-fill',
        type: 'fill',
        source: 'fields',
        paint: {
          'fill-color': ['case', ['==', ['get', 'temperature'], null], '#9aa6a4',
            ['interpolate', ['linear'], ['number', ['get', 'temperature'], 0],
              -9, '#3523b5', -5, '#4656d1', -3, '#395fd3', -2.5, '#3eb8ed', 0, '#91d8de', 4, '#e4c977']],
          'fill-opacity': 0.58,
        },
      });
      map.addLayer({
        id: 'fields-rows',
        type: 'fill',
        source: 'fields',
        filter: ['!=', ['get', 'state'], 'unscheduled'],
        paint: { 'fill-pattern': 'crop-rows', 'fill-color': '#ffffff', 'fill-opacity': 0.3 },
      });
      map.addLayer({
        id: 'fields-line', type: 'line', source: 'fields',
        paint: {
          'line-color': ['match', ['get', 'state'], 'active', '#b96b00', 'done', '#08795b', 'locked', '#08795b', 'late', '#a13870', '#243e50'],
          'line-width': 2.2,
        },
      });
      map.addLayer({
        id: 'fields-unscheduled-dash',
        type: 'line',
        source: 'fields',
        filter: ['==', ['get', 'state'], 'unscheduled'],
        paint: { 'line-color': '#555555', 'line-width': 2, 'line-dasharray': [2, 2] },
      });
      map.addLayer({
        id: 'routes-base',
        type: 'line',
        source: 'routes-base',
        paint: { 'line-color': '#777777', 'line-width': 2, 'line-dasharray': [3, 3], 'line-opacity': 0.6 },
      });
      map.addLayer({
        id: 'routes-current',
        type: 'line',
        source: 'routes-current',
        paint: {
          'line-color': ['match', ['get', 'team_id'], 'team-1', '#D55E00', 'team-2', '#0072B2', '#D55E00'],
          'line-width': 3,
        },
      });
      map.addLayer({
        id: 'fields-selected',
        type: 'line',
        source: 'fields',
        filter: ['==', ['get', 'selected'], true],
        paint: { 'line-color': '#D55E00', 'line-width': 3 },
      });
      map.addLayer({
        id: 'veil',
        type: 'background',
        paint: { 'background-color': '#ffffff', 'background-opacity': 0.16 },
      }, 'fields-fill');
      map.addLayer({
        id: 'routes-current-casing',
        type: 'line',
        source: 'routes-current',
        paint: { 'line-color': '#ffffff', 'line-width': 6, 'line-opacity': 0.85 },
      }, 'routes-current');
      map.addLayer({
        id: 'blocked-line',
        type: 'line',
        source: 'blocked',
        paint: { 'line-color': '#d64545', 'line-width': 3, 'line-dasharray': [2, 1.5], 'line-opacity': 0.95 },
      });
      addCustomFieldLayers(map);
      addColdFrontLayers(map, 'fields-fill', 'routes-base');
      setupDone = true;
      setReady(true);
      } catch {
        // 样式竞态（style 未完成时 addSource 抛错）：不置 done，等待 styledata/轮询兜底重试
      }
    };
    if (map.isStyleLoaded()) setup();
    map.on('style.load', setup);
    map.on('load', setup);
    map.on('styledata', setup);
    // 兜底：极端时序（对象 style 在监听注册前完成 / 瓦片挂起）下轮询重试，确保 setup 必然执行。
    let tries = 0;
    const retry = window.setInterval(() => {
      tries += 1;
      if (tries > 40 || setupDone) { window.clearInterval(retry); return; }
      if (map.getStyle()) setup();
    }, 200);
    map.on('zoom', () => setZoom(map.getZoom()));
    map.on('error', (event) => {
      const source = (event as { sourceId?: string }).sourceId;
      if (source === 'basemap' || source === 'imagery') {
        setTileFailure((previous) => ({ ...previous, [source === 'imagery' ? 'imagery' : 'map']: true }));
      }
    });
    map.on('sourcedata', (event) => {
      if (event.sourceDataType !== 'content' || !event.tile || !event.isSourceLoaded) return;
      const source = event.sourceId;
      if (source === 'basemap' || source === 'imagery') {
        setTileFailure((previous) => ({ ...previous, [source === 'imagery' ? 'imagery' : 'map']: false }));
      }
    });
    map.on('click', 'fields-fill', (e) => {
      if (!showCaseRef.current || Date.now() - justBoxedRef.current < 300) return;
      const id = e.features?.[0]?.properties?.field_id as string | undefined;
      if (id) dispatch({ type: 'toggle_field', fieldId: id, additive: e.originalEvent.shiftKey });
    });
    map.on('click', (e) => {
      if (!showCaseRef.current || Date.now() - justBoxedRef.current < 300) return;
      const feats = map.queryRenderedFeatures(e.point, { layers: ['fields-fill'] });
      if (feats.length === 0) dispatch({ type: 'set_selection', fieldIds: [] });
    });
    map.on('mouseenter', 'fields-fill', () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', 'fields-fill', () => { map.getCanvas().style.cursor = ''; });
    const resize = new ResizeObserver(() => map.resize());
    resize.observe(container);
    return () => { window.clearInterval(retry); resize.disconnect(); map.remove(); mapRef.current = null; };
  }, [dispatch]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !showCase) return;
    const fieldBounds = state.fields.map((field) => fieldsBounds([field]));
    const update = () => {
      const view = map.getBounds();
      const inside = fieldBounds.some((bounds) => bounds &&
        bounds[0][0] <= view.getEast() && bounds[1][0] >= view.getWest() &&
        bounds[0][1] <= view.getNorth() && bounds[1][1] >= view.getSouth(),
      );
      setOutsideNotice(!inside || map.getZoom() <= 8);
    };
    update();
    map.on('moveend', update);
    return () => { map.off('moveend', update); };
  }, [ready, state.fields, showCase]);

  // 集合点是各案例自己的演示位置，格点沿用原始数据坐标。
  useEffect(() => {
    if (!ready || !mapRef.current || !showCase) return;
    const map = mapRef.current;
    const isDemo = state.dataset === 'demo';
    let demo: Marker | undefined;
    let depot: Marker | undefined;
    if (isDemo) {
      const demoEl = document.createElement('button');
      demoEl.className = 'demo-marker';
      demoEl.type = 'button';
      demoEl.textContent = '示范区（合成）▶';
      demoEl.addEventListener('click', () => dispatch({ type: 'fly_to_demo' }));
      demo = new Marker({ element: demoEl }).setLngLat(DEMO_CENTER).addTo(map);
    }
    if (state.presentation.depot) {
      const depotEl = document.createElement('div');
      depotEl.className = 'depot-marker';
      depotEl.textContent = `${current.scene.constraints.depot.depot_id} 集合点（示意）`;
      depot = new Marker({ element: depotEl }).setLngLat(state.presentation.depot).addTo(map);
    }
    const gridEl = document.createElement('div');
    gridEl.className = 'grid-marker';
    gridEl.textContent = `气象格点 ${state.weather.native_grid_resolution_m ?? '?'} m（${state.weather.data_kind ?? ''}）`;
    const grid = new Marker({ element: gridEl }).setLngLat(state.weather.native_grid_location.coordinates).addTo(map);
    staticMarkersRef.current = { demo, depot, grid };
    return () => { demo?.remove(); depot?.remove(); grid.remove(); staticMarkersRef.current = {}; };
  }, [ready, state.dataset, state.weather, state.presentation, current.scene.constraints.depot.depot_id, dispatch, showCase]);

  useEffect(() => {
    const { demo, depot, grid } = staticMarkersRef.current;
    if (demo) demo.getElement().style.display = zoom < 9.5 ? '' : 'none';
    if (depot) depot.getElement().style.display = zoom >= 11 && state.showRoutes ? '' : 'none';
    if (grid) grid.getElement().style.display = zoom >= 11 && state.showGrid ? '' : 'none';
  }, [zoom, ready, state.showGrid, state.showRoutes, state.presentation, state.weather, showCase]);

  useEffect(() => {
    if (!ready || !mapRef.current) return;
    const map = mapRef.current;
    map.setLayoutProperty('basemap', 'visibility', basemap === 'map' ? 'visible' : 'none');
    map.setLayoutProperty('basemap-ref', 'visibility', basemap === 'map' ? 'visible' : 'none');
    map.setLayoutProperty('imagery', 'visibility', basemap === 'imagery' ? 'visible' : 'none');
  }, [ready, basemap]);

  useEffect(() => {
    if (!ready || !mapRef.current) return;
    mapRef.current.setPaintProperty('veil', 'background-opacity', showCase ? state.veil : 0);
  }, [ready, state.veil, showCase]);

  useEffect(() => {
    if (!ready || !mapRef.current) return;
    const m = mapRef.current;
    const vis = state.showRoutes ? 'visible' : 'none';
    m.setLayoutProperty('routes-current', 'visibility', vis);
    m.setLayoutProperty('routes-current-casing', 'visibility', vis);
    m.setLayoutProperty('routes-base', 'visibility', vis);
  }, [ready, state.showRoutes]);

  useEffect(() => {
    if (!ready || !mapRef.current) return;
    const m = mapRef.current;
    if (!showCase || !state.playing || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      m.setPaintProperty('routes-current', 'line-dasharray', undefined);
      return;
    }
    const phases = [[1, 0], [0.75, 0.25], [0.5, 0.5], [0.25, 0.75]];
    let i = 0;
    const id = window.setInterval(() => {
      i = (i + 1) % phases.length;
      m.setPaintProperty('routes-current', 'line-dasharray', phases[i]);
    }, 160);
    return () => window.clearInterval(id);
  }, [ready, state.playing, showCase]);

  // 田块标签标记
  useEffect(() => {
    if (!ready || !mapRef.current || !showCase) return;
    const map = mapRef.current;
    const markers = fieldMarkersRef.current;
    for (const f of state.fields) {
      if (markers.has(f.field_id)) continue;
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'field-label';
      el.addEventListener('click', (ev) => {
        dispatch({ type: 'toggle_field', fieldId: f.field_id, additive: ev.shiftKey });
      });
      markers.set(f.field_id, new Marker({ element: el }).setLngLat(fieldCentroid(f)).addTo(map));
    }
    return () => { for (const m of markers.values()) m.remove(); markers.clear(); };
  }, [ready, state.fields, dispatch, showCase]);

  // 数据驱动刷新：田块状态/温度标签/选区/路线/队伍位置
  useEffect(() => {
    if (!ready || !mapRef.current) return;
    const map = mapRef.current;
    (map.getSource('routes-current') as GeoJSONSource).setData(
      showCase ? routesFC(current.result, state.fields, state.presentation.depot) : EMPTY_FC,
    );
    (map.getSource('routes-base') as GeoJSONSource).setData(
      showCase && compareBase ? routesFC(compareBase.result, state.fields, state.presentation.depot) : EMPTY_FC,
    );
    (map.getSource('blocked') as GeoJSONSource).setData(
      showCase ? blockedEdgesFC(current.scene, state.fields, state.presentation) : EMPTY_FC,
    );
  }, [ready, current, compareBase, state.fields, state.presentation, showCase]);

  useEffect(() => {
    if (!ready || !mapRef.current) return;
    const map = mapRef.current;
    (map.getSource('fields') as GeoJSONSource).setData(
      showCase ? fieldsFC(state.fields, current.result, weather.temperature, state.timeMs, state.selectedFieldIds) : EMPTY_FC,
    );
    for (const f of state.fields) {
      const m = fieldMarkersRef.current.get(f.field_id);
      if (!m) continue;
      const el = m.getElement();
      const task = current.result.preparation_tasks.find((t) => t.field_id === f.field_id);
      const st = taskStateAt(task, state.timeMs);
      const name = fieldName(state.presentation, f.field_id);
      el.textContent = state.dataset === 'yudong' ? name : `${name} · ${STATE_LABEL[st]}`;
      el.dataset.state = st;
      const selected = state.selectedFieldIds.includes(f.field_id);
      el.classList.toggle('selected', selected);
      el.setAttribute('aria-pressed', String(selected));
      el.setAttribute('aria-label', `选择田块 ${name}，${STATE_LABEL[st]}`);
      el.title = f.field_id;
      el.style.display = state.showLabels ? '' : 'none';
    }
    const positions = showCase ? teamPositions(current.result, state.fields, current.scene, state.presentation.depot, state.timeMs) : [];
    const teamMarkers = teamMarkersRef.current;
    const seen = new Set<string>();
    for (const p of positions) {
      seen.add(p.teamId);
      let m = teamMarkers.get(p.teamId);
      if (!m) {
        const el = document.createElement('div');
        el.className = 'team-marker';
        const offset = p.teamId === 'team-2' ? -48 : -21;
        m = new Marker({ element: el, anchor: 'bottom', offset: [0, offset] }).setLngLat(p.pos).addTo(map);
        teamMarkers.set(p.teamId, m);
      }
      m.setLngLat(p.pos);
      const label = m.getElement();
      label.textContent = `${teamName(p.teamId)} → ${fieldName(state.presentation, p.task.field_id)} · ${p.phase}`;
      label.title = `预计 ${hhmmIn8(ms(p.task.planned_end))} 完成 · 截止 ${hhmmIn8(ms(p.task.deadline))}`;
      label.style.display = state.showRoutes ? '' : 'none';
    }
    for (const [id, m] of teamMarkers) {
      if (!seen.has(id)) { m.remove(); teamMarkers.delete(id); }
    }
  }, [ready, current, weather.temperature, state.timeMs, state.selectedFieldIds, state.fields, state.dataset, state.presentation, state.showLabels, state.showRoutes, showCase]);

  // 定位样区时给附图留出空间，播放和附图开合沿用当前视野。
  useEffect(() => {
    if (!ready || !mapRef.current || !state.fitBounds || !showCase) return;
    const map = mapRef.current;
    const { clientWidth, clientHeight } = map.getContainer();
    const narrow = clientWidth <= 600;
    map.fitBounds(state.fitBounds, {
      padding: {
        top: 75, left: 28,
        bottom: narrow ? Math.min(216, Math.round(clientHeight * 0.47)) : 48,
        right: narrow ? 28 : Math.min(315, Math.round(clientWidth * 0.4)),
      },
      maxZoom: state.dataset === 'yudong' ? 16 : 14.2, duration: 750,
    });
  }, [state.flyToDemoNonce, state.fitBounds, state.dataset, ready, showCase]);

  useEffect(() => {
    if (!ready || !mapRef.current || state.flyNationalNonce === 0) return;
    mapRef.current.flyTo({ center: NATIONAL_CENTER, zoom: 3.4, duration: 1600 });
  }, [state.flyNationalNonce, ready]);

  // 框选
  useEffect(() => {
    if (!ready || !mapRef.current || !containerRef.current) return;
    const map = mapRef.current;
    const container = containerRef.current;
    if (!state.boxSelectMode || !showCase) return;
    map.dragPan.disable();
    map.touchZoomRotate.disable();
    container.classList.add('box-selecting');
    let start: [number, number] | null = null;
    let overlay: HTMLDivElement | null = null;
    const rect = () => container.getBoundingClientRect();
    const onDown = (e: PointerEvent) => {
      if (!e.isPrimary || e.button !== 0) return;
      const r = rect();
      start = [e.clientX - r.left, e.clientY - r.top];
      overlay = document.createElement('div');
      overlay.className = 'box-overlay';
      container.appendChild(overlay);
    };
    const onMove = (e: PointerEvent) => {
      if (!e.isPrimary || !start || !overlay) return;
      const r = rect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      overlay.style.left = `${Math.min(start[0], x)}px`;
      overlay.style.top = `${Math.min(start[1], y)}px`;
      overlay.style.width = `${Math.abs(x - start[0])}px`;
      overlay.style.height = `${Math.abs(y - start[1])}px`;
    };
    const onUp = (e: PointerEvent) => {
      if (!e.isPrimary || !start) return;
      const r = rect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      const w = Math.abs(x - start[0]);
      const h = Math.abs(y - start[1]);
      if (w > 8 && h > 8) {
        const feats = map.queryRenderedFeatures(
          [[Math.min(start[0], x), Math.min(start[1], y)], [Math.max(start[0], x), Math.max(start[1], y)]],
          { layers: ['fields-fill'] },
        );
        const ids = [...new Set(feats.map((f) => f.properties?.field_id).filter((id): id is string => typeof id === 'string'))];
        dispatch({ type: 'finish_box_selection', fieldIds: ids });
        justBoxedRef.current = Date.now();
      } else {
        dispatch({ type: 'set_box_mode', on: false });
      }
      overlay?.remove();
      overlay = null;
      start = null;
    };
    const cancel = () => dispatch({ type: 'set_box_mode', on: false });
    const canvas = map.getCanvas();
    canvas.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', cancel);
    return () => {
      canvas.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', cancel);
      overlay?.remove();
      container.classList.remove('box-selecting');
      map.dragPan.enable();
      map.touchZoomRotate.enable();
    };
  }, [ready, state.boxSelectMode, dispatch, showCase]);

  const map = ready ? mapRef.current : null;
  useColdFrontFrame(map, front);
  const fieldBounds = fieldsBounds(state.fields);
  const weatherPoint: Position = fieldBounds
    ? [(fieldBounds[0][0] + fieldBounds[1][0]) / 2, (fieldBounds[0][1] + fieldBounds[1][1]) / 2]
    : DEMO_CENTER;

  return (
    <div className="map-wrap" ref={containerRef}>
      {map && custom && <CustomFieldLayer map={map} zoom={zoom} {...custom} />}
      {showCase && (
        <>
          {map && !front && !outsideNotice && zoom >= 9 && (
            <WeatherHalo map={map} point={weatherPoint} phase={weather.phase} playing={state.playing} />
          )}
          <WeatherReadout title={state.dataset === 'yudong' ? '寒潮历史回放' : '寒潮合成演练'}
            scope={cloudResult ? '杭州合成参考气温 · 北京时间' : '田块共享格点 · 北京时间'}
            reading={weather} threshold={threshold} frontPassed={front?.passedTarget} />
        </>
      )}
      <div className="map-feedback" role="status">
        {mapError && <span role="alert">{mapError}</span>}
        {showCase && state.boxSelectMode && <span>拖框选择已有田块，松开完成</span>}
        {showCase && state.boxSelectionCount !== null && <span>已框选 {state.boxSelectionCount} 块田</span>}
        {showCase && outsideNotice && <span>当前范围可浏览地图，暂无田块分析数据</span>}
        {showCase && !state.presentation.depot && <span>集合点缺少坐标，路线暂不可展示</span>}
        {tileFailure[basemap] && <span>{basemap === 'imagery' ? '部分影像瓦片暂不可用，可切回地图' : '部分地图瓦片暂不可用'}</span>}
      </div>
      <div className="attribution" title={basemap === 'imagery' ? IMAGERY_ATTRIBUTION : MAP_ATTRIBUTION}>
        {basemap === 'imagery' ? '影像 © ' + IMAGERY_ATTRIBUTION : '底图 © ' + MAP_ATTRIBUTION}
      </div>
    </div>
  );
}

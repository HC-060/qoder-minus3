// 全屏二维地图：OSM 底图（署名见右下角），全国→示范区连续缩放，田块点选/框选。
// 地图只显示契约数据推导的状态；温度未知时刻显示“温度未知”，不做风险分级。
import { useEffect, useRef, useState } from 'react';
import maplibregl, { Map as MLMap, Marker, GeoJSONSource } from 'maplibre-gl';
import type { FeatureCollection, Feature } from 'geojson';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useStore } from '../state/store';
import { DEMO_CENTER, DEPOT_COORD, fieldCentroid } from '../demo/demoData';
import { datasetCenter } from '../demo/datasets';
import { fieldsFC, routesFC, teamPositions, taskStateAt, tempAt, blockedEdgesFC, EMPTY_FC, STATE_LABEL, tryInitializeMap, WEBGL_UNAVAILABLE_MESSAGE } from './mapUtils';

const NATIONAL_CENTER: [number, number] = [106.5, 34.5];

export const BASEMAP_ATTRIBUTION = 'Esri, HERE, Garmin, FAO, NOAA, USGS | Esri, Maxar, Earthstar Geographics';

// 实测（2026-11-27/28）：OSM 超时、demotiles 不可达、CARTO 水印占位、Esri 影像/地形高 zoom 有 200 占位灰块；
// Esri Canvas/World_Light_Gray_Base + Reference 为干净浅灰制图底且覆盖完整，作为主底图（"霜原图集"方向）。
const baseStyle: maplibregl.StyleSpecification = {
  version: 8,
  sources: {
    basemap: {
      type: 'raster',
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}'],
      tileSize: 256,
      maxzoom: 16,
      attribution: BASEMAP_ATTRIBUTION,
    },
    'basemap-ref': {
      type: 'raster',
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}'],
      tileSize: 256,
      maxzoom: 16,
    },
  },
  layers: [
    { id: 'basemap', type: 'raster', source: 'basemap' },
    { id: 'basemap-ref', type: 'raster', source: 'basemap-ref' },
  ],
};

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

export function MapView() {
  const { state, dispatch, current, compareBase } = useStore();
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const [ready, setReady] = useState(false);
  const [zoom, setZoom] = useState(3.4);
  const [outsideNotice, setOutsideNotice] = useState(false);
  const [tilesFailed, setTilesFailed] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const fieldMarkersRef = useRef(new Map<string, Marker>());
  const teamMarkersRef = useRef(new Map<string, Marker>());
  const staticMarkersRef = useRef<{ demo?: Marker; depot?: Marker; grid?: Marker }>({});
  const justBoxedRef = useRef(0);

  useEffect(() => {
    if (!containerRef.current) return;
    const initialized = tryInitializeMap(() => {
      const map = new MLMap({
        container: containerRef.current!,
        style: baseStyle,
        center: NATIONAL_CENTER,
        zoom: 3.4,
        minZoom: 2.5,
        maxZoom: 18,
        maxPitch: 0,
        attributionControl: false,
      });
      map.boxZoom.disable();
      return map;
    });
    if (!initialized.map) {
      setMapError(initialized.error ?? WEBGL_UNAVAILABLE_MESSAGE);
      return;
    }
    const map = initialized.map;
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
          'fill-color': [
            'match', ['get', 'state'],
            'pending', '#0072B2',
            'active', '#E69F00',
            'done', '#009E73',
            'late', '#CC79A7',
            'unscheduled', '#8C8C8C',
            'locked', '#009E73',
            '#BDBDBD',
          ],
          'fill-opacity': 0.5,
        },
      });
      map.addLayer({
        id: 'fields-rows',
        type: 'fill',
        source: 'fields',
        filter: ['!=', ['get', 'state'], 'unscheduled'],
        paint: { 'fill-pattern': 'crop-rows', 'fill-color': '#ffffff', 'fill-opacity': 0.3 },
      });
      map.addLayer({ id: 'fields-line', type: 'line', source: 'fields', paint: { 'line-color': '#33484f', 'line-width': 1.4 } });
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
    map.on('error', (e) => {
      if ((e as { sourceId?: string }).sourceId === 'basemap') setTilesFailed(true);
    });
    map.on('sourcedata', (e) => {
      if (e.sourceId === 'basemap' && e.isSourceLoaded) setTilesFailed(false);
    });
    map.on('moveend', () => {
      const b = map.getBounds();
      const anyInside = state.fields.some((f) => {
        const c = fieldCentroid(f);
        return b.contains(c as [number, number]);
      });
      setOutsideNotice(!anyInside && map.getZoom() > 8);
    });
    map.on('click', 'fields-fill', (e) => {
      const id = e.features?.[0]?.properties?.field_id as string | undefined;
      if (id) dispatch({ type: 'toggle_field', fieldId: id, additive: e.originalEvent.shiftKey });
    });
    map.on('click', (e) => {
      if (Date.now() - justBoxedRef.current < 300) return;
      const feats = map.queryRenderedFeatures(e.point, { layers: ['fields-fill'] });
      if (feats.length === 0) dispatch({ type: 'set_selection', fieldIds: [] });
    });
    map.on('mouseenter', 'fields-fill', () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', 'fields-fill', () => { map.getCanvas().style.cursor = ''; });
    return () => { map.remove(); mapRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 静态标记：示范区入口（仅合成场景）、集合点 O（仅合成场景）、气象格点（两场景均真实/示例）
  useEffect(() => {
    if (!ready || !mapRef.current) return;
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
      const depotEl = document.createElement('div');
      depotEl.className = 'depot-marker';
      depotEl.textContent = 'O 集合点（演示）';
      depot = new Marker({ element: depotEl }).setLngLat(DEPOT_COORD).addTo(map);
    }
    const gridEl = document.createElement('div');
    gridEl.className = 'grid-marker';
    gridEl.textContent = `气象格点 ${state.weather.native_grid_resolution_m ?? '?'} m（${state.weather.data_kind ?? ''}）`;
    const grid = new Marker({ element: gridEl }).setLngLat(state.weather.native_grid_location.coordinates).addTo(map);
    staticMarkersRef.current = { demo, depot, grid };
    return () => { demo?.remove(); depot?.remove(); grid.remove(); staticMarkersRef.current = {}; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, state.dataset, state.weather]);

  useEffect(() => {
    const { demo, depot, grid } = staticMarkersRef.current;
    if (demo) demo.getElement().style.display = zoom < 9.5 ? '' : 'none';
    const gridVis = zoom >= 11 && state.showGrid;
    if (depot) depot.getElement().style.display = gridVis ? '' : 'none';
    if (grid) grid.getElement().style.display = gridVis ? '' : 'none';
  }, [zoom, ready, state.showGrid]);

  useEffect(() => {
    if (!ready || !mapRef.current) return;
    mapRef.current.setPaintProperty('veil', 'background-opacity', state.veil);
  }, [ready, state.veil]);

  useEffect(() => {
    if (!ready || !mapRef.current) return;
    const m = mapRef.current;
    const vis = state.showRoutes ? 'visible' : 'none';
    m.setLayoutProperty('routes-current', 'visibility', vis);
    m.setLayoutProperty('routes-current-casing', 'visibility', vis);
    m.setLayoutProperty('routes-base', 'visibility', vis);
    for (const mk of teamMarkersRef.current.values()) mk.getElement().style.display = state.showRoutes ? '' : 'none';
  }, [ready, state.showRoutes]);

  useEffect(() => {
    for (const mk of fieldMarkersRef.current.values()) mk.getElement().style.display = state.showLabels ? '' : 'none';
  }, [ready, state.showLabels, state.fields]);

  useEffect(() => {
    if (!ready || !mapRef.current) return;
    const m = mapRef.current;
    if (!state.playing) {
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
  }, [ready, state.playing]);

  // 田块标签标记
  useEffect(() => {
    if (!ready || !mapRef.current) return;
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, state.fields]);

  // 数据驱动刷新：田块状态/温度标签/选区/路线/队伍位置
  useEffect(() => {
    if (!ready || !mapRef.current) return;
    const map = mapRef.current;
    (map.getSource('fields') as GeoJSONSource).setData(
      fieldsFC(state.fields, current.result, state.weather, state.timeMs, state.selectedFieldIds),
    );
    (map.getSource('routes-current') as GeoJSONSource).setData(routesFC(current.result, state.fields));
    (map.getSource('routes-base') as GeoJSONSource).setData(
      compareBase ? routesFC(compareBase.result, state.fields) : EMPTY_FC,
    );
    (map.getSource('blocked') as GeoJSONSource).setData(blockedEdgesFC(current.scene, state.fields));
    for (const f of state.fields) {
      const m = fieldMarkersRef.current.get(f.field_id);
      if (!m) continue;
      const el = m.getElement();
      const task = current.result.preparation_tasks.find((t) => t.field_id === f.field_id);
      const st = taskStateAt(task, state.timeMs);
      const temp = tempAt(state.weather, state.timeMs);
      const tempLabel = temp === null ? '温度未知' : `${temp}°C`;
      el.innerHTML = `<b>${f.field_id.replace('field-', '').toUpperCase()}</b> ${tempLabel} · ${STATE_LABEL[st]}`;
      el.dataset.state = st;
      el.classList.toggle('selected', state.selectedFieldIds.includes(f.field_id));
      el.setAttribute('aria-label', `选择田块 ${f.field_id}，${STATE_LABEL[st]}，${tempLabel}`);
    }
    const positions = teamPositions(current.result, state.fields, current.scene, state.timeMs);
    const teamMarkers = teamMarkersRef.current;
    const seen = new Set<string>();
    for (const p of positions) {
      seen.add(p.teamId);
      let m = teamMarkers.get(p.teamId);
      if (!m) {
        const el = document.createElement('div');
        el.className = 'team-marker';
        m = new Marker({ element: el }).setLngLat(p.pos).addTo(map);
        teamMarkers.set(p.teamId, m);
      }
      m.setLngLat(p.pos);
      m.getElement().textContent = `${p.teamId === 'team-1' ? '队1' : '队2'} · ${p.phase}`;
    }
    for (const [id, m] of teamMarkers) {
      if (!seen.has(id)) { m.remove(); teamMarkers.delete(id); }
    }
  }, [ready, current, compareBase, state.timeMs, state.selectedFieldIds, state.fields, state.weather]);

  // 示范区飞行
  useEffect(() => {
    if (!ready || !mapRef.current || state.flyToDemoNonce === 0) return;
    const meta = datasetCenter(state.dataset);
    mapRef.current.flyTo({ center: meta.center, zoom: meta.zoom, duration: 1800 });
  }, [state.flyToDemoNonce, ready, state.dataset]);

  // 切换数据集后 fitBounds 到新场景（优先田块并集，保证田块都在视野内）
  useEffect(() => {
    if (!ready || !mapRef.current || !state.fitBounds) return;
    const [[w, s], [e, n]] = state.fitBounds;
    mapRef.current.fitBounds([[w, s], [e, n]], { padding: 40, maxZoom: 14, duration: 1200 });
  }, [state.fitNonce, ready]);

  useEffect(() => {
    if (!ready || !mapRef.current || state.flyNationalNonce === 0) return;
    mapRef.current.flyTo({ center: NATIONAL_CENTER, zoom: 3.4, duration: 1600 });
  }, [state.flyNationalNonce, ready]);

  // 框选
  useEffect(() => {
    if (!ready || !mapRef.current || !containerRef.current) return;
    const map = mapRef.current;
    const container = containerRef.current;
    if (!state.boxSelectMode) { map.dragPan.enable(); map.touchZoomRotate.enable(); return; }
    map.dragPan.disable();
    map.touchZoomRotate.disable();
    container.classList.add('box-selecting');
    let start: [number, number] | null = null;
    let overlay: HTMLDivElement | null = null;
    const rect = () => container.getBoundingClientRect();
    const onDown = (e: PointerEvent) => {
      const r = rect();
      start = [e.clientX - r.left, e.clientY - r.top];
      overlay = document.createElement('div');
      overlay.className = 'box-overlay';
      container.appendChild(overlay);
    };
    const onMove = (e: PointerEvent) => {
      if (!start || !overlay) return;
      const r = rect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      overlay.style.left = `${Math.min(start[0], x)}px`;
      overlay.style.top = `${Math.min(start[1], y)}px`;
      overlay.style.width = `${Math.abs(x - start[0])}px`;
      overlay.style.height = `${Math.abs(y - start[1])}px`;
    };
    const onUp = (e: PointerEvent) => {
      if (!start) return;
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
        const ids = [...new Set(feats.map((f) => f.properties?.field_id as string))];
        dispatch({ type: 'set_selection', fieldIds: ids });
        justBoxedRef.current = Date.now();
      }
      overlay?.remove();
      overlay = null;
      start = null;
      dispatch({ type: 'set_box_mode', on: false });
    };
    const canvas = map.getCanvas();
    canvas.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      canvas.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      overlay?.remove();
      container.classList.remove('box-selecting');
      map.dragPan.enable();
      map.touchZoomRotate.enable();
    };
  }, [ready, state.boxSelectMode, dispatch]);

  return (
    <div className="map-wrap" ref={containerRef}>
      {mapError && (
        <div className="map-notice" role="alert">{mapError}</div>
      )}
      {tilesFailed && (
        <div className="map-notice" role="status">
          底图瓦片不可用（网络受限）：显示示意经纬网与演示田块，交互不受影响。
        </div>
      )}
      {outsideNotice && (
        <div className="map-notice" role="status">
          当前视野无演示田块数据（资料不足）。演示数据仅覆盖示范区；可点击“示范区”返回。
        </div>
      )}
      {state.boxSelectMode && (
        <div className="map-notice box-hint" role="status">框选模式：按住拖拽圈选田块，松开完成</div>
      )}
    </div>
  );
}
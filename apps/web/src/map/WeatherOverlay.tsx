import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Marker } from 'maplibre-gl';
import type { Map as MLMap } from 'maplibre-gl';
import type { Position, WeatherSeries } from '../contracts/types';
import { IconSnow } from '../components/Icons';
import { hhmmIn8, isoIn8 } from '../demo/demoData';
import { ARRIVAL_APPROACH_MS, HOUR_MS } from '../interaction/fieldForecast';
import { weatherFrameAt } from './mapUtils';

export type TemperaturePhase = 'below' | 'cooling' | 'warming' | 'steady' | 'unknown';
export type ManualPhase = 'waiting' | 'approaching' | 'arrived' | null;

export function temperatureView(weather: Pick<WeatherSeries, 'temperatures'> | null, timeMs: number | null, threshold: number | null) {
  const frame = weather && timeMs !== null ? weatherFrameAt(weather, timeMs) : null;
  const previous = weather && frame ? weatherFrameAt(weather, frame.sampleAt - HOUR_MS) : null;
  const temperature = frame?.temperature ?? null;
  const delta = temperature !== null && previous?.temperature != null
    ? Math.round((temperature - previous.temperature) * 10) / 10 : null;
  const phase: TemperaturePhase = temperature === null ? 'unknown'
    : threshold !== null && temperature < threshold ? 'below'
    : delta === null || delta === 0 ? 'steady'
    : delta < 0 ? 'cooling' : 'warming';
  return { frame, temperature, delta, phase };
}

export function manualPhaseAt(arrivalMs: number | null, timeMs: number | null): ManualPhase {
  if (arrivalMs === null || timeMs === null) return null;
  if (timeMs >= arrivalMs) return 'arrived';
  return arrivalMs - timeMs <= ARRIVAL_APPROACH_MS ? 'approaching' : 'waiting';
}

export function MapAnchor({ map, point: [lng, lat], className, children }: {
  map: MLMap; point: Position; className: string; children: ReactNode;
}) {
  const [element] = useState(() => {
    const container = document.createElement('div');
    container.className = className;
    container.setAttribute('role', 'presentation');
    return container;
  });
  const [marker] = useState(() => new Marker({ element }));
  useEffect(() => { marker.setLngLat([lng, lat]); }, [lat, lng, marker]);
  useEffect(() => {
    marker.addTo(map);
    return () => { marker.remove(); };
  }, [map, marker]);
  return createPortal(children, element);
}

export function WeatherHalo({ map, point, phase, manual, playing, compact = false }: {
  map: MLMap; point: Position; phase: TemperaturePhase; manual?: ManualPhase; playing: boolean; compact?: boolean;
}) {
  if (phase === 'unknown' && (!manual || manual === 'waiting')) return null;
  return (
    <MapAnchor map={map} point={point} className="weather-marker">
      <div className="weather-halo" aria-hidden="true" data-phase={phase} data-manual={manual ?? undefined}
        data-active={playing || undefined} data-compact={compact || undefined}>
        <i /><i /><span><IconSnow size={compact ? 15 : 19} /></span>
      </div>
    </MapAnchor>
  );
}

export function WeatherReadout({ title, scope, reading, threshold, manual, manualArrivalAt, frontPassed }: {
  title: string; scope: string;
  reading: ReturnType<typeof temperatureView>; threshold: number | null; manual?: ManualPhase;
  manualArrivalAt?: string | null; frontPassed?: boolean;
}) {
  const { frame, temperature, delta, phase } = reading;
  const change = delta === null || delta === 0 ? null
    : `较上一小时${delta < 0 ? '下降' : '回升'} ${Math.abs(delta)} °C`;
  return (
    <aside className="map-weather" aria-label="地图寒潮状态" data-phase={phase} data-manual={manual ?? undefined}>
      <div className="map-weather-title"><IconSnow size={18} /><span>{title}</span></div>
      <div className="map-weather-value">
        {temperature === null && manualArrivalAt
          ? <strong><time className="map-weather-arrival" dateTime={manualArrivalAt}>{manualArrivalAt.slice(11, 16)}</time> <small>设定</small></strong>
          : <strong>{temperature === null ? '—' : temperature.toFixed(1)} <small>°C</small></strong>}
        {frame && <time dateTime={isoIn8(frame.sampleAt)}>{hhmmIn8(frame.sampleAt)} 格点样本</time>}
      </div>
      <div className="map-weather-phase">
        {manual === 'arrived' && <b>已到手动设定时刻</b>}
        {manual === 'approaching' && <b>接近手动设定时刻</b>}
        {manual === 'waiting' && <span>尚未到设定时刻</span>}
        {phase === 'below' && <b>低于 {threshold} °C</b>}
        {change && <span>{change}</span>}
        {!change && !manual && phase === 'steady' && <span>{delta === 0 ? '气温持平' : '当前小时气温'}</span>}
        {!manual && phase === 'unknown' && <span>当前时刻缺气温样本</span>}
      </div>
      <p>{scope}</p>
      {frontPassed !== undefined && (
        <p className="weather-front-status"><i className="front-edge-key" aria-hidden="true" />
          {frontPassed ? '合成冷锋 · 已过样区' : '合成冷锋 · 尚未到达样区'}
        </p>
      )}
    </aside>
  );
}

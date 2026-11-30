import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Position } from '../contracts/types';
import { ms } from '../demo/demoData';
import { fieldBoundaryError, fieldReferencePoint, MAX_BOUNDARY_POINTS } from '../map/fieldGeometry';
import {
  ARRIVAL_APPROACH_MS, fetchFieldForecast, HOUR_MS, parseBeijingArrival,
} from './fieldForecast';
import type { ForecastState, UserField } from './fieldForecast';

const STORAGE_KEY = 'minus3:user-fields:v1';
const MINUTE_MS = 60_000;

function storedFields(): UserField[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    if (!Array.isArray(saved)) return [];
    const ids = new Set<string>();
    return saved.flatMap((field): UserField[] => {
      if (!field || typeof field.id !== 'string' || ids.has(field.id) || typeof field.name !== 'string' ||
        !Array.isArray(field.vertices) || fieldBoundaryError(field.vertices) ||
        typeof field.thresholdC !== 'number' || !Number.isFinite(field.thresholdC) ||
        (field.manualArrivalAt !== null && (typeof field.manualArrivalAt !== 'string' ||
          parseBeijingArrival(field.manualArrivalAt.slice(0, 16)) !== field.manualArrivalAt))) return [];
      ids.add(field.id);
      return [{ ...field, data_kind: 'user_input' }];
    });
  } catch {
    return [];
  }
}

interface BoundaryDraft { fieldId: string | null; vertices: Position[] }

export function useFieldPlanner(active: boolean) {
  const [fields, setFields] = useState(storedFields);
  const [selectedId, selectField] = useState<string | null>(null);
  const [draft, setDraft] = useState<BoundaryDraft | null>(null);
  const [drawError, setDrawError] = useState<string | null>(null);
  const [forecasts, setForecasts] = useState<Record<string, ForecastState>>({});
  const [cursor, setTime] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [storageFailed, setStorageFailed] = useState(false);
  const requests = useRef(new Map<string, AbortController>());
  const selected = fields.find(({ id }) => id === selectedId) ?? fields[0] ?? null;

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(fields));
    } catch {
      setStorageFailed(true);
    }
  }, [fields]);

  useEffect(() => {
    const pending = requests.current;
    return () => {
      for (const controller of pending.values()) controller.abort();
      pending.clear();
    };
  }, []);

  const playback = useMemo(() => {
    let start = Infinity;
    let end = -Infinity;
    const events = new Set<number>();
    for (const field of fields) {
      const query = forecasts[field.id];
      if (query?.forecast) {
        const samples = query.forecast.temperatures;
        start = Math.min(start, ms(samples[0].valid_at));
        end = Math.max(end, ms(samples[samples.length - 1].valid_at) + HOUR_MS - 1000);
        for (const sample of samples) events.add(ms(sample.valid_at));
      }
      if (field.manualArrivalAt) {
        const at = ms(field.manualArrivalAt);
        start = Math.min(start, at - ARRIVAL_APPROACH_MS - HOUR_MS);
        end = Math.max(end, at + HOUR_MS);
        events.add(at - ARRIVAL_APPROACH_MS);
        events.add(at);
      }
    }
    return start < end ? { start, end, events: [...events].sort((a, b) => a - b) } : null;
  }, [fields, forecasts]);
  const timeMs = playback
    ? cursor !== null && cursor >= playback.start && cursor <= playback.end ? cursor : playback.start
    : null;

  useEffect(() => {
    if (!active || !playing || !playback || timeMs === null) return;
    const id = window.setTimeout(() => {
      const stepMinutes = Math.max(1, Math.ceil((playback.end - playback.start) / 55 / MINUTE_MS));
      const event = playback.events.find((at) => at > timeMs) ?? playback.end;
      const next = Math.min(playback.end, event, timeMs + stepMinutes * MINUTE_MS);
      setTime(next);
      if (next >= playback.end) setPlaying(false);
    }, 185);
    return () => window.clearTimeout(id);
  }, [active, playback, playing, timeMs]);

  const clearForecast = (id: string) => {
    requests.current.get(id)?.abort();
    requests.current.delete(id);
    setForecasts((current) => {
      if (!current[id]) return current;
      const remaining = { ...current };
      delete remaining[id];
      return remaining;
    });
  };
  const begin = (fieldId: string | null = null) => {
    setDraft({ fieldId, vertices: [] });
    setDrawError(null);
    setPlaying(false);
  };
  const addPoint = useCallback((point: Position) => {
    setDrawError(null);
    setDraft((current) => {
      if (!current || current.vertices.length >= MAX_BOUNDARY_POINTS) return current;
      const last = current.vertices.at(-1);
      if (last?.[0] === point[0] && last[1] === point[1]) return current;
      return { ...current, vertices: [...current.vertices, point] };
    });
  }, []);
  const undo = () => {
    setDraft((current) => current && { ...current, vertices: current.vertices.slice(0, -1) });
    setDrawError(null);
  };
  const cancel = useCallback(() => {
    setDraft(null);
    setDrawError(null);
  }, []);
  const finish = () => {
    if (!draft) return null;
    const error = fieldBoundaryError(draft.vertices);
    if (error) {
      setDrawError(error);
      return null;
    }
    const existing = fields.find(({ id }) => id === draft.fieldId);
    const names = new Set(fields.map(({ name }) => name));
    let number = 1;
    while (names.has('田块 ' + number)) number += 1;
    const field: UserField = existing
      ? { ...existing, vertices: draft.vertices }
      : {
        data_kind: 'user_input',
        id: Array.from(crypto.getRandomValues(new Uint32Array(4)), (word) => word.toString(16).padStart(8, '0')).join(''),
        name: '田块 ' + number, vertices: draft.vertices, thresholdC: -3, manualArrivalAt: null,
      };
    if (existing) clearForecast(existing.id);
    setFields((current) => existing ? current.map((item) => item.id === field.id ? field : item) : [...current, field]);
    selectField(field.id);
    cancel();
    return field;
  };
  const revise = (field: UserField, change: Partial<Pick<UserField, 'thresholdC' | 'manualArrivalAt'>>) => {
    setFields((current) => current.map((item) => item.id === field.id ? { ...item, ...change } : item));
    if ('manualArrivalAt' in change) {
      setTime(null);
      setPlaying(false);
    }
  };
  const remove = (field: UserField) => {
    clearForecast(field.id);
    setFields((current) => current.filter(({ id }) => id !== field.id));
    setPlaying(false);
  };
  const requestForecast = async (field: UserField) => {
    requests.current.get(field.id)?.abort();
    const controller = new AbortController();
    requests.current.set(field.id, controller);
    const previous = forecasts[field.id]?.forecast;
    setForecasts((current) => ({ ...current, [field.id]: { status: 'loading', forecast: previous } }));
    setPlaying(false);
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    try {
      const forecast = await fetchFieldForecast(fieldReferencePoint(field.vertices), controller.signal);
      if (requests.current.get(field.id) !== controller) return;
      setForecasts((current) => ({ ...current, [field.id]: { status: 'ready', forecast } }));
      setTime(null);
    } catch (error) {
      if (requests.current.get(field.id) !== controller) return;
      const message = controller.signal.aborted || error instanceof TypeError
        ? '连不上预报服务，可以重试或手动设定时间。'
        : error instanceof Error ? error.message : '预报暂不可用。';
      setForecasts((current) => ({ ...current, [field.id]: { status: 'error', message, forecast: previous } }));
    } finally {
      window.clearTimeout(timeout);
      if (requests.current.get(field.id) === controller) requests.current.delete(field.id);
    }
  };
  const togglePlayback = () => {
    if (!playback) return;
    if (!playing && timeMs === playback.end) setTime(playback.start);
    setPlaying(!playing);
  };

  return {
    fields, selected, selectField, draft, drawError, begin, addPoint, undo, cancel, finish, revise, remove,
    forecasts, requestForecast, storageFailed, playback, timeMs, playing, setTime, setPlaying, togglePlayback,
  };
}

export type FieldPlanner = ReturnType<typeof useFieldPlanner>;

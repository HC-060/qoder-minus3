// 场景版本链与交互状态。过期返回在 reducer 中按 request_id 丢弃，旧结果不被覆盖。
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef } from 'react';
import type { ReactNode } from 'react';
import type { Scene, Field, WeatherSeries, Run, Result, Artifact } from '../contracts/types';
import type { ContractCheck } from '../contracts/fixtures';
import {
  fixtureScene,
  fixtureResult,
  fixtureRun,
  fixtureArtifact,
  fixtureWeather,
  baselineReport,
} from '../contracts/fixtures';
import { demoFields, makeRevisionScene, ms } from '../demo/demoData';
import { loadDataset, aoiBounds, fieldsBounds } from '../demo/datasets';
import type { DatasetId, LoadedDataset, B01Terrain } from '../demo/datasets';
import type { ConstraintChanges } from '../demo/demoData';
import { startDemoRun, makeQueuedRun } from '../demo/runService';
import { RUN_SOURCE } from '../gateway/config';
import type { RunSource } from '../gateway/config';
import { startRemoteRun } from '../gateway/runService';

export interface VersionEntry {
  scene: Scene;
  result: Result;
  run: Run;
  artifact: Artifact;
  label: string;
  origin: 'fixture' | 'user_edit' | 'goal';
  checks: ContractCheck[];
  dataset?: DatasetId;
}

export interface ActiveRequest {
  requestId: string;
  runId: string;
  baseIndex: number;
  scene: Scene;
  priorityFieldIds: string[];
  label: string;
  origin: 'user_edit' | 'goal';
}

export interface SavedScene {
  id: string;
  name: string;
  savedAt: string;
  snapshot: VersionEntry;
  dataset?: DatasetId;
}

export interface DemoState {
  fields: Field[];
  weather: WeatherSeries;
  history: VersionEntry[];
  currentIndex: number;
  selectedFieldIds: string[];
  timeMs: number;
  playing: boolean;
  drawerOpen: boolean;
  boxSelectMode: boolean;
  compareBaseIndex: number | null;
  activeRun: Run | null;
  activeRequest: ActiveRequest | null;
  lastFailed: ActiveRequest | null;
  staleNotice: string | null;
  failNext: boolean;
  flyToDemoNonce: number;
  flyNationalNonce: number;
  speed: 1 | 2 | 4;
  veil: number;
  showLabels: boolean;
  showRoutes: boolean;
  showGrid: boolean;
  savedScenes: SavedScene[];
  guideOpen: boolean;
  runSource: RunSource;
  gatewayAck: GatewayAck | null;
  dataset: DatasetId;
  terrain: B01Terrain | null;
  fitBounds: [[number, number], [number, number]] | null;
  fitNonce: number;
  loadError: string | null;
}

export interface GatewayAck {
  runId: string;
  status: string;
  text: string;
  parsed: Record<string, unknown> | null;
  parseError: boolean;
  missingReasons: Record<string, string>;
  executionEnvironment?: { runtime: string; version: string };
}

export type DemoAction =
  | { type: 'toggle_field'; fieldId: string; additive: boolean }
  | { type: 'set_selection'; fieldIds: string[] }
  | { type: 'set_time'; timeMs: number }
  | { type: 'set_playing'; playing: boolean }
  | { type: 'set_drawer'; open: boolean }
  | { type: 'set_box_mode'; on: boolean }
  | { type: 'set_compare'; baseIndex: number | null }
  | { type: 'set_fail_next'; on: boolean }
  | { type: 'dismiss_stale' }
  | { type: 'fly_to_demo' }
  | { type: 'fly_national' }
  | { type: 'set_speed'; speed: 1 | 2 | 4 }
  | { type: 'set_veil'; veil: number }
  | { type: 'toggle_labels' }
  | { type: 'toggle_routes' }
  | { type: 'toggle_grid' }
  | { type: 'run_started'; run: Run; request: ActiveRequest }
  | { type: 'run_progress'; run: Run }
  | { type: 'run_completed'; run: Run; result: Result; artifact: Artifact; checks: ContractCheck[]; requestId: string }
  | { type: 'run_failed'; run: Run; requestId: string }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'jump'; index: number }
  | { type: 'save_scene'; name: string }
  | { type: 'delete_saved'; id: string }
  | { type: 'open_saved'; id: string }
  | { type: 'open_saved_rejected'; message: string }
  | { type: 'session_restored'; dataset: DatasetId; loaded: LoadedDataset; persisted: PersistedSession }
  | { type: 'set_guide'; open: boolean }
  | { type: 'gateway_ack'; ack: GatewayAck }
  | { type: 'run_ack_completed'; run: Run }
  | { type: 'run_mismatch'; run: Run; detail: string }
  | { type: 'clear_ack' }
  | { type: 'switch_dataset'; dataset: DatasetId }
  | { type: 'dataset_loaded'; dataset: DatasetId; loaded: LoadedDataset }
  | { type: 'dataset_load_error'; message: string };

function stateWithLoadedDataset(
  state: DemoState,
  dataset: DatasetId,
  loaded: LoadedDataset,
): DemoState {
  const d = loaded;
  return {
    ...state,
    dataset,
    fields: d.fields,
    weather: d.weather,
    terrain: d.terrain,
    loadError: null,
    history: [{
      scene: d.scene,
      result: d.base.result,
      run: d.base.run,
      artifact: d.base.artifact,
      label: d.base.label,
      origin: 'fixture',
      checks: d.base.checks,
      dataset,
    }],
    currentIndex: 0,
    selectedFieldIds: [],
    compareBaseIndex: null,
    playing: false,
    timeMs: ms(d.scene.time_window.start_at),
    activeRun: null,
    activeRequest: null,
    lastFailed: null,
    staleNotice: null,
    gatewayAck: null,
    failNext: false,
    fitBounds: fieldsBounds(d.fields) ?? aoiBounds(d.scene),
    fitNonce: state.fitNonce + 1,
  };
}

export function demoReducer(state: DemoState, action: DemoAction): DemoState {
  switch (action.type) {
    case 'toggle_field': {
      const has = state.selectedFieldIds.includes(action.fieldId);
      if (action.additive) {
        return {
          ...state,
          selectedFieldIds: has
            ? state.selectedFieldIds.filter((f) => f !== action.fieldId)
            : [...state.selectedFieldIds, action.fieldId],
        };
      }
      return { ...state, selectedFieldIds: has && state.selectedFieldIds.length === 1 ? [] : [action.fieldId] };
    }
    case 'set_selection':
      return { ...state, selectedFieldIds: action.fieldIds };
    case 'set_time':
      return { ...state, timeMs: action.timeMs };
    case 'set_playing':
      return { ...state, playing: action.playing };
    case 'set_drawer':
      return { ...state, drawerOpen: action.open };
    case 'set_box_mode':
      return { ...state, boxSelectMode: action.on };
    case 'set_compare':
      return { ...state, compareBaseIndex: action.baseIndex };
    case 'set_fail_next':
      return { ...state, failNext: action.on };
    case 'dismiss_stale':
      return { ...state, staleNotice: null };
    case 'fly_to_demo':
      return { ...state, flyToDemoNonce: state.flyToDemoNonce + 1 };
    case 'fly_national':
      return { ...state, flyNationalNonce: state.flyNationalNonce + 1 };
    case 'set_speed':
      return { ...state, speed: action.speed };
    case 'set_veil':
      return { ...state, veil: action.veil };
    case 'toggle_labels':
      return { ...state, showLabels: !state.showLabels };
    case 'toggle_routes':
      return { ...state, showRoutes: !state.showRoutes };
    case 'toggle_grid':
      return { ...state, showGrid: !state.showGrid };
    case 'run_started':
      return {
        ...state,
        activeRun: action.run,
        activeRequest: action.request,
        lastFailed: null,
        staleNotice: null,
      };
    case 'run_progress':
      if (!state.activeRequest || action.run.request_id !== state.activeRequest.requestId) return state;
      return { ...state, activeRun: action.run };
    case 'run_completed': {
      if (!state.activeRequest || action.requestId !== state.activeRequest.requestId) {
        // 过期返回：只提示，不清空在途请求，否则当前请求的合法返回也会被丢弃。
        return {
          ...state,
          staleNotice: `已丢弃过期请求 ${action.requestId} 的返回（最新请求 ${state.activeRequest?.requestId ?? '无'}），当前结果未被覆盖。`,
        };
      }
      const req = state.activeRequest;
      const entry: VersionEntry = {
        scene: req.scene,
        result: action.result,
        run: action.run,
        artifact: action.artifact,
        label: req.label,
        origin: req.origin,
        checks: action.checks,
        dataset: state.dataset,
      };
      const jumped = state.currentIndex === req.baseIndex;
      // 同 revision 的重新推演（未改条件）替换当前版本条目，而不是追加重复 revision。
      const isSameRevision = state.history[req.baseIndex]?.scene.revision === req.scene.revision;
      const history = isSameRevision
        ? state.history.map((h, i) => (i === req.baseIndex ? entry : h))
        : [...state.history, entry];
      const nextIndex = isSameRevision ? req.baseIndex : history.length - 1;
      return {
        ...state,
        history,
        currentIndex: jumped ? nextIndex : state.currentIndex,
        activeRun: null,
        activeRequest: null,
        compareBaseIndex: jumped ? (isSameRevision ? null : req.baseIndex) : state.compareBaseIndex,
        gatewayAck: null,
        staleNotice: jumped
          ? null
          : `新版本 r${req.scene.revision} 已保存；你当前查看 r${state.history[state.currentIndex].scene.revision}，可在版本链跳转。`,
      };
    }
    case 'run_failed': {
      if (!state.activeRequest || action.requestId !== state.activeRequest.requestId) {
        return {
          ...state,
          staleNotice: `已丢弃过期请求 ${action.requestId} 的失败返回，当前结果未被覆盖。`,
        };
      }
      return {
        ...state,
        activeRun: action.run,
        activeRequest: null,
        lastFailed: state.activeRequest,
        failNext: false,
      };
    }
    case 'undo':
      if (state.currentIndex <= 0) return state;
      return { ...state, currentIndex: state.currentIndex - 1, compareBaseIndex: null };
    case 'redo':
      if (state.currentIndex >= state.history.length - 1) return state;
      return { ...state, currentIndex: state.currentIndex + 1, compareBaseIndex: null };
    case 'jump': {
      const index = Math.max(0, Math.min(action.index, state.history.length - 1));
      return { ...state, currentIndex: index, compareBaseIndex: null };
    }
    case 'save_scene': {
      const entry = state.history[state.currentIndex];
      const saved: SavedScene = {
        id: `saved-${Date.now()}`,
        name: action.name.trim() || `r${entry.scene.revision} ${entry.label}`,
        savedAt: new Date().toISOString(),
        snapshot: entry,
        dataset: state.dataset,
      };
      return { ...state, savedScenes: [saved, ...state.savedScenes] };
    }
    case 'delete_saved':
      return { ...state, savedScenes: state.savedScenes.filter((s) => s.id !== action.id) };
    case 'open_saved': {
      const saved = state.savedScenes.find((s) => s.id === action.id);
      if (!saved) return state;
      const snapshotDataset = inferSnapshotDataset(saved.snapshot) ?? saved.dataset ?? state.dataset;
      if (snapshotDataset !== state.dataset || !isSnapshotCompatible(saved.snapshot, state.fields)) {
        return {
          ...state,
          staleNotice: '无法打开已保存场景：快照与当前数据集的字段不兼容，已拒绝应用。',
        };
      }
      return {
        ...state,
        history: [saved.snapshot],
        currentIndex: 0,
        selectedFieldIds: [],
        compareBaseIndex: null,
        playing: false,
        timeMs: ms(saved.snapshot.scene.constraints.departure_time),
        activeRun: null,
        activeRequest: null,
        lastFailed: null,
        staleNotice: null,
        drawerOpen: false,
      };
    }
    case 'open_saved_rejected':
      return { ...state, staleNotice: action.message };
    case 'set_guide':
      return { ...state, guideOpen: action.open };
    case 'gateway_ack':
      return { ...state, gatewayAck: action.ack };
    case 'run_ack_completed':
      if (!state.activeRequest || action.run.request_id !== state.activeRequest.requestId) {
        return state;
      }
      return { ...state, activeRun: action.run, activeRequest: null, staleNotice: null };
    case 'run_mismatch': {
      // scene_id/revision 不符：丢弃，不覆盖当前场景（history 不变）。
      if (!state.activeRequest || action.run.request_id !== state.activeRequest.requestId) return state;
      return {
        ...state,
        activeRun: {
          ...action.run,
          status: 'failed',
          ended_at: new Date().toISOString(),
          error: { code: 'scene_mismatch', message: `云端结果场景不一致（${action.detail}），已丢弃，当前场景未覆盖。` },
        },
        activeRequest: null,
        lastFailed: state.activeRequest,
      };
    }
    case 'clear_ack':
      return { ...state, gatewayAck: null };
    case 'dataset_loaded':
      return stateWithLoadedDataset(state, action.dataset, action.loaded);
    case 'session_restored': {
      const restored = buildRestoredState(
        state,
        action.dataset,
        action.loaded,
        action.persisted,
      );
      if (!restored) {
        return {
          ...stateWithLoadedDataset(state, 'demo', {
            scene: fixtureScene,
            fields: demoFields,
            weather: fixtureWeather,
            terrain: null,
            base: {
              result: fixtureResult,
              run: fixtureRun,
              artifact: fixtureArtifact,
              checks: baselineReport,
              label: 'r1 基线 · C 合成夹具',
            },
          }),
          loadError: '无法安全恢复本地会话：快照与数据集字段不兼容，已回退演示。',
        };
      }
      return restored;
    }
    case 'dataset_load_error':
      return { ...state, loadError: action.message };
    case 'switch_dataset':
      return state; // 实际加载在 provider 异步完成，再 dispatch dataset_loaded
    default:
      return state;
  }
}

const STORAGE_KEY = 'minus3.session.v1';
const GUIDE_KEY = 'minus3.guide.seen';

function baseInitial(): DemoState {
  return {
  fields: demoFields,
  weather: fixtureWeather,
  history: [
    {
      scene: fixtureScene,
      result: fixtureResult,
      run: fixtureRun,
      artifact: fixtureArtifact,
      label: 'r1 基线 · C 合成夹具',
      origin: 'fixture',
      checks: baselineReport,
      dataset: 'demo',
    },
  ],
  currentIndex: 0,
  selectedFieldIds: [],
  timeMs: ms('2026-11-25T18:00:00+08:00'),
  playing: false,
  drawerOpen: false,
  boxSelectMode: false,
  compareBaseIndex: null,
  activeRun: null,
  activeRequest: null,
  lastFailed: null,
  staleNotice: null,
  failNext: false,
  flyToDemoNonce: 1,
  flyNationalNonce: 0,
  speed: 1,
  veil: 0,
  showLabels: true,
  showRoutes: true,
  showGrid: true,
  savedScenes: [],
  guideOpen: true,
  runSource: RUN_SOURCE,
  gatewayAck: null,
  dataset: 'demo',
  terrain: null,
  fitBounds: null,
  fitNonce: 0,
  loadError: null,
  };
}

export interface PersistedSession {
  dataset?: DatasetId;
  history?: VersionEntry[];
  currentIndex?: number;
  selectedFieldIds?: string[];
  timeMs?: number;
  compareBaseIndex?: number | null;
  savedScenes?: SavedScene[];
}

let initialPersistedSession: PersistedSession | null = null;

export function isDatasetId(value: unknown): value is DatasetId {
  return value === 'demo' || value === 'yudong';
}

export function inferSnapshotDataset(entry: VersionEntry): DatasetId | null {
  if (isDatasetId(entry.dataset)) return entry.dataset;
  const sceneId = entry.scene?.scene_id?.toLowerCase() ?? '';
  if (sceneId.includes('yudong')) return 'yudong';
  if (sceneId === 'fixture-three-fields') return 'demo';
  const fieldIds = [
    ...(entry.scene?.field_refs ?? []).map((field) => field.field_id),
    ...(entry.result?.preparation_tasks ?? []).map((task) => task.field_id),
  ];
  if (fieldIds.some((id) => id.startsWith('ftw-'))) return 'yudong';
  if (fieldIds.some((id) => /^field-[abc]$/.test(id))) return 'demo';
  return null;
}

export function isSnapshotCompatible(entry: VersionEntry, fields: Field[]): boolean {
  const available = new Set(fields.map((field) => field.field_id));
  const referenced = entry.scene?.field_refs?.length
    ? entry.scene.field_refs.map((field) => field.field_id)
    : entry.result?.preparation_tasks?.map((task) => task.field_id) ?? [];
  if (referenced.length === 0) return false;
  if (referenced.some((id) => !available.has(id))) return false;
  return (entry.result?.preparation_tasks ?? []).every((task) => available.has(task.field_id));
}

function isVersionEntry(value: unknown): value is VersionEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as VersionEntry;
  return Boolean(
    entry.scene?.scene_id && entry.result?.result_id && entry.run?.run_id &&
    entry.artifact?.artifact_id && Array.isArray(entry.checks),
  );
}

export function parsePersistedSession(raw: string | null): PersistedSession | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as PersistedSession;
    if (!Array.isArray(parsed.history) || parsed.history.length === 0) return null;
    if (!parsed.history.every(isVersionEntry)) return null;
    return {
      dataset: isDatasetId(parsed.dataset) ? parsed.dataset : undefined,
      history: parsed.history,
      currentIndex: parsed.currentIndex,
      selectedFieldIds: Array.isArray(parsed.selectedFieldIds)
        ? parsed.selectedFieldIds.filter((id): id is string => typeof id === 'string')
        : [],
      timeMs: parsed.timeMs,
      compareBaseIndex: parsed.compareBaseIndex,
      savedScenes: Array.isArray(parsed.savedScenes)
        ? parsed.savedScenes.filter((saved) => saved && isVersionEntry(saved.snapshot))
        : [],
    };
  } catch {
    return null;
  }
}

export function resolvePersistedDataset(session: PersistedSession): DatasetId | null {
  if (isDatasetId(session.dataset)) return session.dataset;
  const index = Math.min(
    Math.max(0, Number(session.currentIndex) || 0),
    (session.history?.length ?? 1) - 1,
  );
  const current = session.history?.[index] ?? session.history?.[0];
  return current ? inferSnapshotDataset(current) : null;
}

export function buildRestoredState(
  base: DemoState,
  dataset: DatasetId,
  loaded: LoadedDataset,
  session: PersistedSession,
): DemoState | null {
  const history = session.history ?? [];
  if (
    history.length === 0 ||
    history.some((entry) =>
      (inferSnapshotDataset(entry) ?? dataset) !== dataset ||
      !isSnapshotCompatible(entry, loaded.fields)
    )
  ) {
    return null;
  }
  const loadedState = stateWithLoadedDataset(base, dataset, loaded);
  const index = Math.min(Math.max(0, Number(session.currentIndex) || 0), history.length - 1);
  const available = new Set(loaded.fields.map((field) => field.field_id));
  return {
    ...loadedState,
    history: history.map((entry) => ({
      ...entry,
      dataset: inferSnapshotDataset(entry) ?? dataset,
    })),
    currentIndex: index,
    selectedFieldIds: (session.selectedFieldIds ?? []).filter((id) => available.has(id)),
    timeMs: typeof session.timeMs === 'number' && Number.isFinite(session.timeMs)
      ? session.timeMs
      : loadedState.timeMs,
    compareBaseIndex:
      typeof session.compareBaseIndex === 'number' &&
      session.compareBaseIndex >= 0 && session.compareBaseIndex < history.length
        ? session.compareBaseIndex
        : null,
    savedScenes: session.savedScenes ?? [],
  };
}

function loadInitial(): DemoState {
  const base = baseInitial();
  try {
    base.guideOpen = localStorage.getItem(GUIDE_KEY) !== '1';
    const raw = localStorage.getItem(STORAGE_KEY);
    initialPersistedSession = parsePersistedSession(raw);
    if (raw && !initialPersistedSession) {
      base.loadError = '本地会话无法解析，已安全回退演示。';
    }
  } catch {
    base.loadError = '本地会话不可读取，已安全回退演示。';
  }
  return base;
}

const initialState: DemoState = loadInitial();

interface StoreValue {
  state: DemoState;
  dispatch: React.Dispatch<DemoAction>;
  current: VersionEntry;
  compareBase: VersionEntry | null;
  submit: (changes: ConstraintChanges, label: string, origin: 'user_edit' | 'goal', priorityFieldIds: string[]) => void;
  retry: () => void;
  switchDataset: (id: DatasetId) => void;
  fixedSample: boolean;
}

export const StoreContext = createContext<StoreValue | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(demoReducer, initialState);
  const counterRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const switchDatasetBusyRef = useRef(false);
  const datasetLoadTokenRef = useRef(0);
  const restoringRef = useRef(true);
  const restoreStartedRef = useRef<Promise<void> | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  const launch = useCallback(
    (request: ActiveRequest, baseResult: Result) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const { requestId, runId, scene, priorityFieldIds } = request;
      const onProgress = (run: Run) => dispatch({ type: 'run_progress', run });
      const onCompleted = (run: Run, result: Result, artifact: Artifact, checks: ContractCheck[]) =>
        dispatch({ type: 'run_completed', run, result, artifact, checks, requestId });
      const onFailed = (run: Run) => dispatch({ type: 'run_failed', run, requestId });
      if (state.runSource === 'remote') {
        void startRemoteRun({
          scene,
          requestId,
          signal: controller.signal,
          simulateBadResult: state.failNext,
          onProgress,
          onCompleted,
          onMismatch: (run, detail) => dispatch({ type: 'run_mismatch', run, detail }),
          onFailed,
        });
      } else {
        startDemoRun({ scene, baseResult, priorityFieldIds, requestId, runId, fail: state.failNext, onProgress, onCompleted, onFailed });
      }
    },
    [state.runSource, state.failNext],
  );

  if (import.meta.env.DEV) {
    (window as unknown as { __minus3dispatch?: React.Dispatch<DemoAction> }).__minus3dispatch = dispatch;
  }

  useEffect(() => {
    if (!restoreStartedRef.current) {
      restoreStartedRef.current = (async () => {
        const persisted = initialPersistedSession;
        if (!persisted) return;
        const dataset = resolvePersistedDataset(persisted);
        if (!dataset) {
          dispatch({
            type: 'dataset_load_error',
            message: '无法判断本地会话的数据集，已安全回退演示。',
          });
          return;
        }
        try {
          const loaded = await loadDataset(dataset);
          dispatch({ type: 'session_restored', dataset, loaded, persisted });
        } catch (error) {
          dispatch({
            type: 'dataset_load_error',
            message: `本地会话恢复失败，已安全回退演示：${String((error as Error)?.message ?? error)}`,
          });
        }
      })();
    }
    let active = true;
    void restoreStartedRef.current.finally(() => {
      if (active) restoringRef.current = false;
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const id = window.setTimeout(() => {
      if (restoringRef.current) return;
      try {
        const payload: PersistedSession = {
          dataset: state.dataset,
          history: state.history,
          currentIndex: state.currentIndex,
          selectedFieldIds: state.selectedFieldIds,
          timeMs: state.timeMs,
          compareBaseIndex: state.compareBaseIndex,
          savedScenes: state.savedScenes,
        };
        localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      } catch {
        // 存储配额/隐私模式失败不阻塞交互
      }
    }, 250);
    return () => window.clearTimeout(id);
  }, [state.dataset, state.history, state.currentIndex, state.selectedFieldIds, state.timeMs, state.compareBaseIndex, state.savedScenes]);

  useEffect(() => {
    try {
      if (state.guideOpen) localStorage.removeItem(GUIDE_KEY);
      else localStorage.setItem(GUIDE_KEY, '1');
    } catch {
      // ignore
    }
  }, [state.guideOpen]);

  const submit = useCallback(
    (changes: ConstraintChanges, label: string, origin: 'user_edit' | 'goal', priorityFieldIds: string[]) => {
      if (state.dataset === 'yudong') {
        dispatch({ type: 'dismiss_stale' });
        dispatch({ type: 'open_saved_rejected', message: '固定样例，不支持改条件' });
        return;
      }
      const base = state.history[state.currentIndex];
      const scene = makeRevisionScene(base.scene, changes, priorityFieldIds);
      counterRef.current += 1;
      const requestId = `req-${Date.now()}-${counterRef.current}`;
      const runId = `run-${Date.now()}-${counterRef.current}`;
      const request: ActiveRequest = {
        requestId,
        runId,
        baseIndex: state.currentIndex,
        scene,
        priorityFieldIds,
        label,
        origin,
      };
      const runtime = state.runSource === 'remote' ? 'sites_functions' : 'local_demo_browser';
      dispatch({ type: 'run_started', run: makeQueuedRun(scene, requestId, runId, runtime), request });
      launch(request, base.result);
    },
    [state.history, state.currentIndex, state.runSource, state.dataset, launch],
  );

  const retry = useCallback(() => {
    if (state.dataset === 'yudong') {
      dispatch({ type: 'open_saved_rejected', message: '固定样例，不支持改条件' });
      return;
    }
    const f = state.lastFailed;
    if (!f) return;
    counterRef.current += 1;
    const requestId = `req-${Date.now()}-${counterRef.current}`;
    const runId = `run-${Date.now()}-${counterRef.current}`;
    const request: ActiveRequest = { ...f, requestId, runId, baseIndex: state.currentIndex };
    const runtime = state.runSource === 'remote' ? 'sites_functions' : 'local_demo_browser';
    dispatch({ type: 'run_started', run: makeQueuedRun(f.scene, requestId, runId, runtime), request });
    launch(request, state.history[state.currentIndex].result);
  }, [state.lastFailed, state.currentIndex, state.history, state.runSource, state.dataset, launch]);

  const switchDataset = useCallback(
    (id: DatasetId) => {
      if (id === stateRef.current.dataset) return;
      const token = ++datasetLoadTokenRef.current;
      switchDatasetBusyRef.current = true;
      loadDataset(id)
        .then((loaded) => {
          if (token === datasetLoadTokenRef.current) {
            dispatch({ type: 'dataset_loaded', dataset: id, loaded });
          }
        })
        .catch((e: unknown) => {
          if (token === datasetLoadTokenRef.current) {
            dispatch({ type: 'dataset_load_error', message: String((e as Error)?.message ?? e) });
          }
        })
        .finally(() => {
          if (token === datasetLoadTokenRef.current) switchDatasetBusyRef.current = false;
        });
    },
    [],
  );

  const openSaved = useCallback((id: string) => {
    const saved = stateRef.current.savedScenes.find((scene) => scene.id === id);
    if (!saved) {
      dispatch({ type: 'open_saved_rejected', message: '已保存场景不存在，未打开。' });
      return;
    }
    const dataset = inferSnapshotDataset(saved.snapshot) ?? saved.dataset;
    if (!dataset) {
      dispatch({
        type: 'open_saved_rejected',
        message: '无法判断已保存场景属于杭州还是豫东，已拒绝打开。',
      });
      return;
    }
    if (dataset === stateRef.current.dataset) {
      if (!isSnapshotCompatible(saved.snapshot, stateRef.current.fields)) {
        dispatch({
          type: 'open_saved_rejected',
          message: '已保存场景与当前字段不兼容，已拒绝打开。',
        });
      } else {
        dispatch({ type: 'open_saved', id });
      }
      return;
    }
    const token = ++datasetLoadTokenRef.current;
    switchDatasetBusyRef.current = true;
    loadDataset(dataset)
      .then((loaded) => {
        if (token !== datasetLoadTokenRef.current) return;
        if (!isSnapshotCompatible(saved.snapshot, loaded.fields)) {
          dispatch({
            type: 'open_saved_rejected',
            message: '已保存场景与目标数据集字段不兼容，已拒绝打开。',
          });
          return;
        }
        dispatch({ type: 'dataset_loaded', dataset, loaded });
        dispatch({ type: 'open_saved', id });
      })
      .catch((error: unknown) => {
        if (token === datasetLoadTokenRef.current) {
          dispatch({
            type: 'open_saved_rejected',
            message: `打开已保存场景失败，当前会话未改变：${String((error as Error)?.message ?? error)}`,
          });
        }
      })
      .finally(() => {
        if (token === datasetLoadTokenRef.current) switchDatasetBusyRef.current = false;
      });
  }, []);

  const safeDispatch = useCallback<React.Dispatch<DemoAction>>((action) => {
    if (action.type === 'open_saved') {
      openSaved(action.id);
      return;
    }
    dispatch(action);
  }, [openSaved]);

  const value = useMemo<StoreValue>(() => {
    const current = state.history[state.currentIndex];
    const compareBase =
      state.compareBaseIndex !== null && state.compareBaseIndex !== state.currentIndex
        ? state.history[state.compareBaseIndex]
        : null;
    return { state, dispatch: safeDispatch, current, compareBase, submit, retry, switchDataset, fixedSample: state.dataset === 'yudong' };
  }, [state, submit, retry, switchDataset, safeDispatch]);

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreValue {
  const v = useContext(StoreContext);
  if (!v) throw new Error('useStore must be used within StoreProvider');
  return v;
}
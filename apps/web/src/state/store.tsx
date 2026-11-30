// 场景版本链与交互状态。过期返回在 reducer 中按 request_id 丢弃，旧结果不被覆盖。
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef } from 'react';
import type { ReactNode } from 'react';
import type { Scene, Field, WeatherSeries, Run, Result, Artifact } from '../contracts/types';
import type { ContractCheck } from '../contracts/fixtures';
import { makeRevisionScene, ms } from '../demo/demoData';
import { aoiBounds, DEMO_DATASET, fieldsBounds, loadDataset } from '../demo/datasets';
import type { DatasetId, LoadedDataset, B01Terrain, ScenePresentation } from '../demo/datasets';
import type { ConstraintChanges } from '../demo/demoData';
import { startDemoRun, makeQueuedRun } from '../demo/runService';
import { RUN_SOURCE } from '../gateway/config';
import type { RunSource } from '../gateway/config';
import { startRemoteRun } from '../gateway/runService';
import { playbackDomain } from '../map/mapUtils';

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
  source: RunSource;
}

export interface SavedScene {
  id: string;
  name: string;
  savedAt: string;
  snapshot: VersionEntry;
  dataset?: DatasetId;
}

interface DemoDraft {
  history: VersionEntry[];
  currentIndex: number;
  compareBaseIndex: number | null;
}

export interface DemoState {
  fields: Field[];
  weather: WeatherSeries;
  history: VersionEntry[];
  currentIndex: number;
  selectedFieldIds: string[];
  boxSelectionCount: number | null;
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
  pendingDataset: DatasetId | null;
  demoDraft: DemoDraft | null;
  presentation: ScenePresentation;
  terrain: B01Terrain | null;
  fitBounds: [[number, number], [number, number]] | null;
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
  | { type: 'finish_box_selection'; fieldIds: string[] }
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
  | { type: 'set_guide'; open: boolean }
  | { type: 'gateway_ack'; ack: GatewayAck }
  | { type: 'run_ack_completed'; run: Run }
  | { type: 'run_mismatch'; run: Run; detail: string }
  | { type: 'clear_ack' }
  | { type: 'dataset_loading'; dataset: DatasetId | null }
  | { type: 'dataset_loaded'; dataset: DatasetId; loaded: LoadedDataset }
  | { type: 'dataset_load_error'; message: string }
  | { type: 'session_restored'; loaded: LoadedDataset; session: PersistedSession };

export function demoReducer(state: DemoState, action: DemoAction): DemoState {
  switch (action.type) {
    case 'toggle_field': {
      const has = state.selectedFieldIds.includes(action.fieldId);
      if (action.additive) {
        return {
          ...state,
          boxSelectionCount: null,
          selectedFieldIds: has
            ? state.selectedFieldIds.filter((f) => f !== action.fieldId)
            : [...state.selectedFieldIds, action.fieldId],
        };
      }
      return { ...state, boxSelectionCount: null, selectedFieldIds: has && state.selectedFieldIds.length === 1 ? [] : [action.fieldId] };
    }
    case 'set_selection':
      return { ...state, selectedFieldIds: action.fieldIds, boxSelectionCount: null };
    case 'finish_box_selection':
      return { ...state, selectedFieldIds: action.fieldIds, boxSelectionCount: action.fieldIds.length, boxSelectMode: false };
    case 'set_time':
      return { ...state, timeMs: action.timeMs };
    case 'set_playing':
      return { ...state, playing: action.playing };
    case 'set_drawer':
      return { ...state, drawerOpen: action.open };
    case 'set_box_mode':
      return { ...state, boxSelectMode: action.on, boxSelectionCount: null };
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
      const savedDataset = inferSnapshotDataset(saved.snapshot) ?? saved.dataset;
      if (savedDataset !== state.dataset || saved.snapshot.scene.scene_id !== state.history[0].scene.scene_id ||
          !isSnapshotCompatible(saved.snapshot, state.fields)) {
        return { ...state, staleNotice: '保存的方案与当前样区不兼容，当前方案已保留。' };
      }
      const { scene, result } = saved.snapshot;
      const { start, end } = playbackDomain(scene, state.weather, result);
      return {
        ...state,
        history: [saved.snapshot],
        currentIndex: 0,
        selectedFieldIds: [],
        boxSelectionCount: null,
        boxSelectMode: false,
        compareBaseIndex: null,
        playing: false,
        timeMs: Math.min(end, Math.max(start, ms(scene.constraints.departure_time))),
        activeRun: null,
        activeRequest: null,
        lastFailed: null,
        staleNotice: null,
        drawerOpen: false,
      };
    }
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
    case 'dataset_loading':
      return { ...state, pendingDataset: action.dataset, loadError: null };
    case 'dataset_loaded': {
      const d = action.loaded;
      const draft = state.dataset === 'demo'
        ? { history: state.history, currentIndex: state.currentIndex, compareBaseIndex: state.compareBaseIndex }
        : state.demoDraft;
      const resume = action.dataset === 'demo' ? draft : null;
      const scene = resume?.history[resume.currentIndex].scene ?? d.scene;
      const result = resume?.history[resume.currentIndex].result ?? d.base.result;
      return {
        ...state,
        dataset: action.dataset,
        pendingDataset: null,
        demoDraft: action.dataset === 'demo' ? null : draft,
        fields: d.fields,
        weather: d.weather,
        presentation: d.presentation,
        terrain: d.terrain,
        loadError: null,
        history: resume?.history ?? [{
          scene: d.scene,
          result: d.base.result,
          run: d.base.run,
          artifact: d.base.artifact,
          label: d.base.label,
          origin: 'fixture',
          checks: d.base.checks,
          dataset: action.dataset,
        }],
        currentIndex: resume?.currentIndex ?? 0,
        selectedFieldIds: [],
        boxSelectionCount: null,
        boxSelectMode: false,
        compareBaseIndex: resume?.compareBaseIndex ?? null,
        playing: false,
        timeMs: playbackDomain(scene, d.weather, result).start,
        activeRun: null,
        activeRequest: null,
        lastFailed: null,
        staleNotice: null,
        gatewayAck: null,
        failNext: false,
        fitBounds: fieldsBounds(d.fields, d.presentation.depot) ?? aoiBounds(d.scene),
        flyToDemoNonce: state.flyToDemoNonce + 1,
      };
    }
    case 'session_restored':
      return buildRestoredState(state, 'yudong', action.loaded, action.session) ??
        { ...state, pendingDataset: null, loadError: '豫东会话的田块与当前数据不一致，已回到杭州。' };
    case 'dataset_load_error':
      return { ...state, pendingDataset: null, loadError: action.message };
    default:
      return state;
  }
}

const STORAGE_KEY = 'minus3.session.v1';

function baseInitial(): DemoState {
  const { scene, fields, weather, presentation, base } = DEMO_DATASET;
  return {
    fields,
    weather,
    history: [
      {
        scene,
        ...base,
        origin: 'fixture',
        dataset: 'demo',
      },
    ],
    currentIndex: 0,
    selectedFieldIds: [],
    boxSelectionCount: null,
    timeMs: playbackDomain(scene, weather, base.result).start,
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
    showGrid: false,
    savedScenes: [],
    guideOpen: false,
    runSource: RUN_SOURCE,
    gatewayAck: null,
    dataset: 'demo',
    pendingDataset: null,
    demoDraft: null,
    presentation,
    terrain: null,
    fitBounds: fieldsBounds(fields, presentation.depot),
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
  demoDraft?: DemoDraft | null;
}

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
    entry.artifact?.artifact_id && entry.run?.execution_environment?.runtime &&
    Array.isArray(entry.scene?.field_refs) && Array.isArray(entry.result?.preparation_tasks) &&
    Array.isArray(entry.checks),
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
      demoDraft: Array.isArray(parsed.demoDraft?.history) && parsed.demoDraft.history.every(isVersionEntry)
        ? parsed.demoDraft : null,
      currentIndex: parsed.currentIndex,
      selectedFieldIds: Array.isArray(parsed.selectedFieldIds)
        ? parsed.selectedFieldIds.filter((id): id is string => typeof id === 'string')
        : [],
      timeMs: parsed.timeMs,
      compareBaseIndex: parsed.compareBaseIndex,
      savedScenes: Array.isArray(parsed.savedScenes)
        ? parsed.savedScenes.filter((saved) => typeof saved?.id === 'string' && typeof saved.name === 'string' &&
          typeof saved.savedAt === 'string' && isVersionEntry(saved.snapshot))
        : [],
    };
  } catch {
    return null;
  }
}

export function resolvePersistedDataset(session: PersistedSession): DatasetId | null {
  if (isDatasetId(session.dataset)) return session.dataset;
  const index = Math.min(
    Math.max(0, Math.trunc(Number(session.currentIndex) || 0)),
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
  const versions = session.history ?? [];
  if (!versions.length || versions.some((entry) =>
    (inferSnapshotDataset(entry) ?? dataset) !== dataset ||
    entry.scene.scene_id !== loaded.scene.scene_id || !isSnapshotCompatible(entry, loaded.fields),
  )) return null;

  const loadedState = demoReducer(base, { type: 'dataset_loaded', dataset, loaded });
  // 豫东是固定回放。旧会话只恢复同一数据集的选中田块和时间，场景与结果从当前发布包读取。
  const history = dataset === 'yudong' ? loadedState.history : versions;
  const currentIndex = Math.min(Math.max(0, Math.trunc(Number(session.currentIndex) || 0)), history.length - 1);
  const entry = history[currentIndex];
  const { start, end } = playbackDomain(entry.scene, loaded.weather, entry.result);
  const fieldIds = new Set(loaded.fields.map((field) => field.field_id));
  const compareIndex = session.compareBaseIndex;
  return {
    ...loadedState,
    history,
    currentIndex,
    selectedFieldIds: (session.selectedFieldIds ?? []).filter((id) => fieldIds.has(id)),
    timeMs: typeof session.timeMs === 'number' && session.timeMs >= start && session.timeMs <= end ? session.timeMs : start,
    compareBaseIndex: typeof compareIndex === 'number' && Number.isInteger(compareIndex) &&
      compareIndex >= 0 && compareIndex < history.length && compareIndex !== currentIndex ? compareIndex : null,
    savedScenes: session.savedScenes ?? [],
  };
}

function loadInitial(): { state: DemoState; restoreYudong: PersistedSession | null } {
  const base = baseInitial();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { state: base, restoreYudong: null };
    const session = parsePersistedSession(raw);
    if (!session) {
      return { state: { ...base, loadError: '本地会话无法读取，已回到杭州演练。' }, restoreYudong: null };
    }
    const dataset = resolvePersistedDataset(session);
    if (dataset === 'yudong') {
      const draft = session.demoDraft && buildRestoredState(base, 'demo', DEMO_DATASET, session.demoDraft);
      return {
        state: { ...(draft ?? base), savedScenes: session.savedScenes ?? [], pendingDataset: 'yudong' },
        restoreYudong: session,
      };
    }
    const restored = dataset === 'demo' ? buildRestoredState(base, 'demo', DEMO_DATASET, session) : null;
    return {
      state: restored ?? { ...base, savedScenes: session.savedScenes ?? [], loadError: '会话中的场景不兼容，已回到杭州演练。' },
      restoreYudong: null,
    };
  } catch {
    return { state: base, restoreYudong: null };
  }
}

const initial = loadInitial();

interface StoreValue {
  state: DemoState;
  dispatch: React.Dispatch<DemoAction>;
  current: VersionEntry;
  compareBase: VersionEntry | null;
  cloudResult: boolean;
  submit: (changes: ConstraintChanges, label: string, origin: 'user_edit' | 'goal', priorityFieldIds: string[], source?: RunSource) => void;
  retry: () => void;
  switchDataset: (id: DatasetId) => void;
}

export const StoreContext = createContext<StoreValue | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(demoReducer, initial.state);
  const counterRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const datasetRequestRef = useRef(0);

  const launch = useCallback(
    (request: ActiveRequest, baseResult: Result) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const { requestId, runId, scene, priorityFieldIds } = request;
      const onProgress = (run: Run) => {
        if (!controller.signal.aborted) dispatch({ type: 'run_progress', run });
      };
      const onCompleted = (run: Run, result: Result, artifact: Artifact, checks: ContractCheck[]) => {
        if (!controller.signal.aborted) dispatch({ type: 'run_completed', run, result, artifact, checks, requestId });
      };
      const onFailed = (run: Run) => {
        if (!controller.signal.aborted) dispatch({ type: 'run_failed', run, requestId });
      };
      if (request.source === 'remote') {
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
    [state.failNext],
  );

  if (import.meta.env.DEV) {
    (window as unknown as { __minus3dispatch?: React.Dispatch<DemoAction> }).__minus3dispatch = dispatch;
  }

  useEffect(() => {
    const session = initial.restoreYudong;
    if (!session || datasetRequestRef.current !== 0) return;
    const request = ++datasetRequestRef.current;
    void loadDataset('yudong')
      .then((loaded) => {
        if (request === datasetRequestRef.current) dispatch({ type: 'session_restored', loaded, session });
      })
      .catch((error: unknown) => {
        if (request !== datasetRequestRef.current) return;
        const detail = error instanceof Error ? error.message : '请稍后重试';
        dispatch({ type: 'dataset_load_error', message: `恢复豫东会话失败：${detail}` });
      });
  }, []);

  useEffect(() => {
    if (state.pendingDataset) return;
    const id = window.setTimeout(() => {
      try {
        const payload: PersistedSession = {
          dataset: state.dataset,
          demoDraft: state.demoDraft,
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
  }, [state.dataset, state.pendingDataset, state.demoDraft, state.history, state.currentIndex, state.selectedFieldIds, state.timeMs, state.compareBaseIndex, state.savedScenes]);

  const submit = useCallback(
    (changes: ConstraintChanges, label: string, origin: 'user_edit' | 'goal', priorityFieldIds: string[], source = state.runSource) => {
      if (state.dataset !== 'demo' || state.pendingDataset || state.activeRequest) return;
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
        source,
      };
      const runtime = source === 'remote' ? 'sites_functions' : 'local_demo_browser';
      dispatch({ type: 'run_started', run: makeQueuedRun(scene, requestId, runId, runtime), request });
      launch(request, base.result);
    },
    [state.history, state.currentIndex, state.dataset, state.pendingDataset, state.activeRequest, state.runSource, launch],
  );

  const retry = useCallback(() => {
    const f = state.lastFailed;
    if (!f || state.pendingDataset || state.dataset !== 'demo' || state.activeRequest) return;
    counterRef.current += 1;
    const requestId = `req-${Date.now()}-${counterRef.current}`;
    const runId = `run-${Date.now()}-${counterRef.current}`;
    const request: ActiveRequest = { ...f, requestId, runId, baseIndex: state.currentIndex };
    const runtime = f.source === 'remote' ? 'sites_functions' : 'local_demo_browser';
    dispatch({ type: 'run_started', run: makeQueuedRun(f.scene, requestId, runId, runtime), request });
    launch(request, state.history[state.currentIndex].result);
  }, [state.lastFailed, state.currentIndex, state.history, state.pendingDataset, state.dataset, state.activeRequest, launch]);

  const switchDataset = useCallback(
    (id: DatasetId) => {
      const request = ++datasetRequestRef.current;
      dispatch({ type: 'dataset_loading', dataset: id === state.dataset ? null : id });
      if (id === state.dataset) return;
      void loadDataset(id)
        .then((loaded) => {
          if (request !== datasetRequestRef.current) return;
          abortRef.current?.abort();
          dispatch({ type: 'dataset_loaded', dataset: id, loaded });
        })
        .catch((error: unknown) => {
          if (request === datasetRequestRef.current) {
            dispatch({ type: 'dataset_load_error', message: error instanceof Error ? error.message : '请稍后重试' });
          }
        });
    },
    [state.dataset],
  );

  const value = useMemo<StoreValue>(() => {
    const current = state.history[state.currentIndex];
    const compareBase =
      state.compareBaseIndex !== null && state.compareBaseIndex !== state.currentIndex
        ? state.history[state.compareBaseIndex]
        : null;
    const cloudResult = current.run.execution_environment.runtime === 'qoder-cloud-agents';
    return { state, dispatch, current, compareBase, cloudResult, submit, retry, switchDataset };
  }, [state, submit, retry, switchDataset]);

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreValue {
  const v = useContext(StoreContext);
  if (!v) throw new Error('useStore must be used within StoreProvider');
  return v;
}

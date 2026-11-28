// 场景版本链与交互状态。过期返回在 reducer 中按 request_id 丢弃，旧结果不被覆盖。
import { createContext, useCallback, useContext, useMemo, useReducer, useRef } from 'react';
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
import type { ConstraintChanges } from '../demo/demoData';
import { startDemoRun, makeQueuedRun } from '../demo/runService';

export interface VersionEntry {
  scene: Scene;
  result: Result;
  run: Run;
  artifact: Artifact;
  label: string;
  origin: 'fixture' | 'user_edit' | 'goal';
  checks: ContractCheck[];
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
  | { type: 'jump'; index: number };

function reducer(state: DemoState, action: DemoAction): DemoState {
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
      };
      const history = [...state.history, entry];
      const jumped = state.currentIndex === req.baseIndex;
      return {
        ...state,
        history,
        currentIndex: jumped ? history.length - 1 : state.currentIndex,
        activeRun: null,
        activeRequest: null,
        compareBaseIndex: jumped ? req.baseIndex : state.compareBaseIndex,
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
  }
}

const initialState: DemoState = {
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
};

interface StoreValue {
  state: DemoState;
  dispatch: React.Dispatch<DemoAction>;
  current: VersionEntry;
  compareBase: VersionEntry | null;
  submit: (changes: ConstraintChanges, label: string, origin: 'user_edit' | 'goal', priorityFieldIds: string[]) => void;
  retry: () => void;
}

const StoreContext = createContext<StoreValue | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, initialState);
  const counterRef = useRef(0);

  if (import.meta.env.DEV) {
    (window as unknown as { __minus3dispatch?: React.Dispatch<DemoAction> }).__minus3dispatch = dispatch;
  }

  const submit = useCallback(
    (changes: ConstraintChanges, label: string, origin: 'user_edit' | 'goal', priorityFieldIds: string[]) => {
      const base = state.history[state.currentIndex];
      const scene = makeRevisionScene(base.scene, changes, priorityFieldIds);
      counterRef.current += 1;
      const requestId = `demo-req-${counterRef.current}`;
      const runId = `demo-run-${counterRef.current}`;
      const request: ActiveRequest = {
        requestId,
        runId,
        baseIndex: state.currentIndex,
        scene,
        priorityFieldIds,
        label,
        origin,
      };
      dispatch({ type: 'run_started', run: makeQueuedRun(scene, requestId, runId), request });
      startDemoRun({
        scene,
        baseResult: base.result,
        priorityFieldIds,
        requestId,
        runId,
        fail: state.failNext,
        onProgress: (run) => dispatch({ type: 'run_progress', run }),
        onCompleted: (run, result, artifact, checks) =>
          dispatch({ type: 'run_completed', run, result, artifact, checks, requestId }),
        onFailed: (run) => dispatch({ type: 'run_failed', run, requestId }),
      });
    },
    [state.history, state.currentIndex, state.failNext],
  );

  const retry = useCallback(() => {
    const f = state.lastFailed;
    if (!f) return;
    counterRef.current += 1;
    const requestId = `demo-req-${counterRef.current}`;
    const runId = `demo-run-${counterRef.current}`;
    const request: ActiveRequest = { ...f, requestId, runId, baseIndex: state.currentIndex };
    dispatch({ type: 'run_started', run: makeQueuedRun(f.scene, requestId, runId), request });
    startDemoRun({
      scene: f.scene,
      baseResult: state.history[state.currentIndex].result,
      priorityFieldIds: f.priorityFieldIds,
      requestId,
      runId,
      fail: false,
      onProgress: (run) => dispatch({ type: 'run_progress', run }),
      onCompleted: (run, result, artifact, checks) =>
        dispatch({ type: 'run_completed', run, result, artifact, checks, requestId }),
      onFailed: (run) => dispatch({ type: 'run_failed', run, requestId }),
    });
  }, [state.lastFailed, state.currentIndex, state.history]);

  const value = useMemo<StoreValue>(() => {
    const current = state.history[state.currentIndex];
    const compareBase =
      state.compareBaseIndex !== null && state.compareBaseIndex !== state.currentIndex
        ? state.history[state.compareBaseIndex]
        : null;
    return { state, dispatch, current, compareBase, submit, retry };
  }, [state, submit, retry]);

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreValue {
  const v = useContext(StoreContext);
  if (!v) throw new Error('useStore must be used within StoreProvider');
  return v;
}
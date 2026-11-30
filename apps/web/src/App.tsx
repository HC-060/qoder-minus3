import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { useStore } from './state/store';
import { MapView } from './map/MapView';
import type { Basemap } from './map/MapView';
import { ColdFrontInset } from './map/ColdFrontLayer';
import { frontBounds, frontFrame } from './map/coldFront';
import type { FieldCamera } from './map/CustomFieldLayer';
import { boundaryBounds, isMapPosition } from './map/fieldGeometry';
import type { DatasetId } from './demo/datasets';
import { Timeline } from './interaction/Timeline';
import { buildCaseReplay, frontHourAt } from './interaction/caseReplay';
import { ControlRail } from './interaction/ControlRail';
import { GoalBar } from './interaction/GoalBar';
import { TaskPanel } from './interaction/TaskPanel';
import { FieldPlannerPanel } from './interaction/FieldPlannerPanel';
import { FieldPlayback } from './interaction/FieldPlayback';
import { useFieldPlanner } from './interaction/useFieldPlanner';
import type { UserField } from './interaction/fieldForecast';
import { ResearchDrawer } from './research/ResearchDrawer';
import { Legend } from './components/Legend';
import { StatusBanner } from './components/StatusBanner';
import { CloudCalculation } from './components/CloudCalculation';
import { Guide } from './components/Guide';
import { SceneManager } from './components/SceneManager';
import { IconSnow, IconGlobe, IconTarget, IconBox, IconPanel, IconFlask, IconLayers, IconParcel, IconPlus, IconUndo } from './components/Icons';

const RUN_LABEL = {
  queued: '排队', fetching: '取数', computing: '计算', validating: '校验',
  completed: '完成', failed: '失败', cancelled: '取消',
};

export default function App() {
  const { state, dispatch, current, switchDataset, cloudResult } = useStore();
  const [panelOpen, setPanelOpen] = useState(() => window.matchMedia('(min-width: 901px)').matches);
  const [legendOpen, setLegendOpen] = useState(false);
  const [sceneOpen, setSceneOpen] = useState(false);
  const [cloudOpen, setCloudOpen] = useState(false);
  const [basemap, setBasemap] = useState<Basemap>('map');
  const [customMode, setCustomMode] = useState(false);
  const [frontOpen, setFrontOpen] = useState(false);
  const [replayStarted, setReplayStarted] = useState(false);
  const [fieldPanelOpen, setFieldPanelOpen] = useState(true);
  const [fieldCamera, setFieldCamera] = useState<FieldCamera | null>(null);
  const [locating, setLocating] = useState(false);
  const [coordinates, setCoordinates] = useState('');
  const [locationError, setLocationError] = useState(false);
  const planner = useFieldPlanner(customMode);
  const { selectField, selected } = planner;
  const drawing = planner.draft !== null;
  const isReplay = state.dataset === 'yudong';
  const runStatus = state.activeRun?.status ?? current.run.status;
  const replay = useMemo(() => buildCaseReplay(state.dataset, state.fields, current.scene, state.weather, current.result),
    [state.dataset, state.fields, current.scene, state.weather, current.result]);
  const frontScenario = !customMode && (frontOpen || replayStarted) ? replay.scenario : null;
  const frontHour = frontHourAt(replay, state.timeMs);
  const front = useMemo(() => frontScenario && frontFrame(frontScenario, frontHour), [frontScenario, frontHour]);
  const regionalOverview = useMemo(() => frontScenario && ({
    scenario: frontScenario, bounds: frontBounds(frontScenario),
  }), [frontScenario]);

  useEffect(() => {
    if (!cloudOpen) return;
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setCloudOpen(false); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [cloudOpen]);

  const resetCaseView = () => {
    setCloudOpen(false);
    setSceneOpen(false);
    setFrontOpen(false);
    setReplayStarted(false);
    dispatch({ type: 'set_playing', playing: false });
    dispatch({ type: 'set_box_mode', on: false });
    dispatch({ type: 'set_drawer', open: false });
  };
  const choose = (dataset: DatasetId) => {
    if (customMode) {
      setCustomMode(false);
      planner.cancel();
      planner.setPlaying(false);
      setLocating(false);
    }
    resetCaseView();
    if (dataset === state.dataset) dispatch({ type: 'fly_to_demo' });
    switchDataset(dataset);
  };
  const selectOnMap = useCallback((id: string) => {
    selectField(id);
    setFieldPanelOpen(true);
  }, [selectField]);
  const locateField = (field: UserField) => {
    selectOnMap(field.id);
    setFieldCamera({ bounds: boundaryBounds(field.vertices) });
  };
  const chooseCustom = () => {
    if (customMode) return;
    resetCaseView();
    setCustomMode(true);
    setBasemap('imagery');
    setLegendOpen(false);
    setFieldCamera(selected ? { bounds: boundaryBounds(selected.vertices) } : null);
  };
  const beginDrawing = (field?: UserField) => {
    setLocating(false);
    setBasemap('imagery');
    if (field) locateField(field);
    planner.begin(field?.id);
  };
  const finishDrawing = () => {
    const field = planner.finish();
    if (field) locateField(field);
  };
  const locateCoordinates = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const point = coordinates.trim().split(/[,，\s]+/).map(Number);
    if (!isMapPosition(point)) { setLocationError(true); return; }
    setFieldCamera({ point });
    setLocating(false);
    setLocationError(false);
  };
  const toggleCasePlayback = () => {
    if (!state.playing) {
      if (!replayStarted || state.timeMs >= replay.end || state.timeMs < replay.start) {
        dispatch({ type: 'set_time', timeMs: replay.start });
      }
      setReplayStarted(true);
      if (replay.scenario) setFrontOpen(true);
    }
    dispatch({ type: 'set_playing', playing: !state.playing });
  };
  const seekCase = (time: number) => {
    setReplayStarted(true);
    if (replay.scenario) setFrontOpen(true);
    dispatch({ type: 'set_playing', playing: false });
    dispatch({ type: 'set_time', timeMs: time });
  };
  const openResearch = () => {
    setCloudOpen(false);
    dispatch({ type: 'set_drawer', open: !state.drawerOpen });
  };
  const openCloud = () => {
    dispatch({ type: 'set_drawer', open: false });
    setCloudOpen(!cloudOpen);
  };
  const showGuide = () => dispatch({ type: 'set_guide', open: true });

  return (
    <div className="app sandbox" data-qoder-hosted={window.location.hostname.endsWith('.qoder.zone') ? '' : undefined}>
      <header className="topbar sandbox-topbar">
        <div className="brand-lockup">
          <span className="brand"><IconSnow size={20} /></span>
          <span className="wordmark"><strong>零下三度</strong><em className="subtitle">多地块低温准备沙盘</em></span>
        </div>
        <div className="status-cluster mono" role="status">
          {customMode ? <span>自选田块 · 已绘制 {planner.fields.length} 块</span> : (
            <>
              <span className="scene-identity">{current.scene.scene_id}</span>
              <span className="scene-revision">r{current.scene.revision}</span>
              <span><i className="run-indicator" data-status={runStatus} />{RUN_LABEL[runStatus] ?? runStatus}</span>
              <span className="scene-source">
                {isReplay ? '历史回放 · ERA5-Land / FTW · B02' : cloudResult ? '杭州合成样例 · 云端占位计算' : '杭州合成样例 · 本地演练'}
              </span>
            </>
          )}
        </div>
        <nav className="seg sandbox-nav" aria-label="视图切换">
          <button type="button" className="seg-btn" aria-label="杭州演练" title="杭州演练" aria-pressed={!customMode && !isReplay} onClick={() => choose('demo')}><IconLayers /><span>杭州</span></button>
          <button type="button" className="seg-btn" aria-label="豫东回放" title="豫东回放" aria-pressed={!customMode && isReplay} onClick={() => choose('yudong')}><IconParcel /><span>豫东</span></button>
          <button type="button" className="seg-btn" aria-label="自选田块" title="自选田块" aria-pressed={customMode} onClick={chooseCustom}><IconPlus /><span>自选田块</span></button>
          <button type="button" className="seg-btn" aria-label="全国视角" title="全国视角" onClick={() => dispatch({ type: 'fly_national' })}><IconGlobe /><span>全国</span></button>
          {!customMode && <>
            <button type="button" className="seg-btn" aria-label="框选已有田块" title="框选已有田块" aria-pressed={state.boxSelectMode} onClick={() => dispatch({ type: 'set_box_mode', on: !state.boxSelectMode })}><IconBox /><span>框选</span></button>
            <button type="button" className="seg-btn" aria-label="任务面板" title="任务面板" aria-expanded={panelOpen} onClick={() => setPanelOpen(!panelOpen)}><IconPanel /><span>任务</span></button>
            <button type="button" className="seg-btn" aria-label="研究视图" title="研究视图" aria-expanded={state.drawerOpen} onClick={openResearch}><IconFlask /><span>研究</span></button>
            {!isReplay && <button type="button" className="seg-btn cloud-tab" aria-expanded={cloudOpen} onClick={openCloud}>云端计算</button>}
          </>}
          {customMode && selected && <button type="button" className="seg-btn" aria-expanded={fieldPanelOpen && !drawing}
            disabled={drawing} onClick={() => setFieldPanelOpen(!fieldPanelOpen)}>田块设置</button>}
          {customMode && <button type="button" className="seg-btn" onClick={showGuide}>帮助</button>}
        </nav>
      </header>
      <main className={customMode ? 'main custom-main' : 'main'}>
        {customMode && fieldPanelOpen && !drawing && (
          <FieldPlannerPanel planner={planner} onClose={() => setFieldPanelOpen(false)} onLocate={locateField} onRedraw={beginDrawing} />
        )}
        {!customMode && panelOpen && (
          <aside className="dock" aria-label="任务面板">
            <button type="button" className="dock-close" onClick={() => setPanelOpen(false)}>收起 ✕</button>
            <TaskPanel source="demo" />
          </aside>
        )}
        <section className="stage" aria-label={customMode ? '自选田块地图' : '案例地图'}>
          <MapView basemap={basemap} front={front}
            custom={customMode ? { planner, camera: fieldCamera, onSelect: selectOnMap } : undefined} />
          {customMode ? (
            <div className="map-toolbar" aria-label="地图操作">
              <div className="map-tool-group">
                <button type="button" className="draw-field-button" disabled={drawing} onClick={() => beginDrawing()}><IconPlus />绘制田块</button>
                <select aria-label="底图" value={basemap} onChange={(event) => setBasemap(event.target.value === 'imagery' ? 'imagery' : 'map')}>
                  <option value="map">地图</option><option value="imagery">卫星影像</option>
                </select>
              </div>
              <div className="map-tool-group">
                <button type="button" aria-expanded={locating} onClick={() => setLocating(!locating)}><IconTarget />按坐标定位</button>
                {selected && !drawing && <button type="button" onClick={() => locateField(selected)}>回田块</button>}
              </div>
            </div>
          ) : (
            <div className="goal-float">
              <GoalBar key={state.dataset} source="demo" />
              {!cloudOpen && <StatusBanner />}
            </div>
          )}
          {customMode && locating && (
            <form className="field-locate" aria-label="按经纬度定位" onSubmit={locateCoordinates}>
              <label>经度，纬度<input type="text" value={coordinates} placeholder="例如 113.64, 34.76" autoFocus
                onChange={(event) => { setCoordinates(event.target.value); setLocationError(false); }} /></label>
              <button type="submit">定位</button>
              {locationError && <p role="alert">请输入有效的经度和纬度，经度在前。</p>}
            </form>
          )}
          {customMode && planner.draft && (
            <div className="draw-steps" aria-label="绘制田块操作">
              <div className="draw-instructions">
                <strong>{planner.draft.fieldId ? '重画田块边界' : '沿田边依次标点'}</strong>
                <span aria-live="polite">{planner.draft.vertices.length} 个边界点 · 至少 3 个点</span>
              </div>
              <div className="draw-actions">
                <button type="button" disabled={!planner.draft.vertices.length} onClick={planner.undo}><IconUndo />撤销一点</button>
                <button type="button" onClick={planner.cancel}>取消</button>
                <button type="button" className="draw-field-button" disabled={planner.draft.vertices.length < 3}
                  onClick={finishDrawing}>完成田块</button>
              </div>
              {planner.drawError && <p className="field-form-error" role="alert">{planner.drawError}</p>}
            </div>
          )}
          {frontOpen && front && regionalOverview &&
            <ColdFrontInset {...regionalOverview} frame={front} onClose={() => setFrontOpen(false)} />}
          {!customMode && cloudOpen && !isReplay && (
            <section className="plan-drawer" aria-label="云端计算">
              <header className="plan-heading">
                <h2>云端计算</h2><button type="button" aria-label="关闭云端计算" onClick={() => setCloudOpen(false)}>关闭</button>
              </header>
              <CloudCalculation onInspect={openResearch} />
            </section>
          )}
          {!customMode && (legendOpen ? (
            <div className="legend-wrap">
              <button type="button" className="legend-close" aria-label="收起图例" onClick={() => setLegendOpen(false)}>✕</button>
              <Legend />
            </div>
          ) : (
            <button type="button" className="legend-open" onClick={() => setLegendOpen(true)}>
              <span className="legend-dots" aria-hidden="true"><i /><i /><i /></span>图例
            </button>
          ))}
          {!customMode && <ResearchDrawer />}
          <Guide />
          <SceneManager open={sceneOpen && !customMode && !isReplay} onClose={() => setSceneOpen(false)} />
        </section>
      </main>
      {customMode ? !drawing && <FieldPlayback planner={planner} /> : (
        <>
          <ControlRail basemap={basemap} onBasemapChange={setBasemap} frontOpen={frontOpen} onToggleFront={() => setFrontOpen(!frontOpen)}
            onOpenScenes={() => setSceneOpen(true)} onOpenGuide={showGuide} />
          <Timeline replay={replay} started={replayStarted} onToggle={toggleCasePlayback} onSeek={seekCase} />
        </>
      )}
    </div>
  );
}

import { useState } from 'react';
import { useStore } from './state/store';
import { MapView, BASEMAP_ATTRIBUTION } from './map/MapView';
import { Timeline } from './interaction/Timeline';
import { ControlRail } from './interaction/ControlRail';
import { GoalBar } from './interaction/GoalBar';
import { TaskPanel } from './interaction/TaskPanel';
import { ResearchDrawer } from './research/ResearchDrawer';
import { Legend } from './components/Legend';
import { StatusBanner } from './components/StatusBanner';
import { Guide } from './components/Guide';
import { SceneManager } from './components/SceneManager';
import { IconSnow, IconGlobe, IconTarget, IconBox, IconPanel, IconFlask, IconLayers, IconParcel } from './components/Icons';

const RUN_LABEL: Record<string, string> = {
  queued: '排队',
  fetching: '取数',
  computing: '计算',
  validating: '校验',
  completed: '完成',
  failed: '失败',
  cancelled: '取消',
};

export default function App() {
  const { state, dispatch, current, switchDataset } = useStore();
  const [panelOpen, setPanelOpen] = useState(() => window.matchMedia('(min-width: 901px)').matches);
  const [legendOpen, setLegendOpen] = useState(false);
  const [sceneOpen, setSceneOpen] = useState(false);
  const runState = state.activeRun?.status ?? current.run.status;
  const yudongHasResult = current.result.input_summary.operation !== 'data_package_preview';
  return (
    <div className="app">
      <header className="topbar">
        <div className="brand-lockup">
          <span className="brand"><IconSnow size={20} /></span>
          <span className="wordmark">
            <strong>零下三度</strong>
            <em className="subtitle">多地块低温准备沙盘</em>
          </span>
        </div>
        <div className="status-cluster mono" role="status" title="scene_id · revision · 最近 run 状态 · 数据性质">
          <span className="sc-seg sc-scene">{current.scene.scene_id}</span>
          <span className="sc-seg sc-rev">r{current.scene.revision}</span>
          <span className="sc-seg sc-run"><i className={`run-dot run-${runState}`} />{RUN_LABEL[runState] ?? runState}</span>
          <span className="sc-seg sc-demo"><i className="demo-dot" />{state.dataset === 'yudong' ? (yudongHasResult ? '真实数据（ERA5-Land / FTW）· B02 计算' : '真实数据（ERA5-Land / FTW）· 结果待接入') : `合成演示 · ${state.runSource === 'remote' ? '实时云端' : '本地推算'} · 占位计算`}</span>
        </div>
        <nav className="seg" aria-label="视图切换">
          <button type="button" className="seg-btn" aria-label="杭州示范区（合成演示）" aria-pressed={state.dataset === 'demo'} onClick={() => switchDataset('demo')}><IconLayers /><span className="btn-label">杭州</span></button>
          <button type="button" className="seg-btn" aria-label="豫东真实数据" aria-pressed={state.dataset === 'yudong'} onClick={() => switchDataset('yudong')}><IconParcel /><span className="btn-label">豫东</span></button>
          <button type="button" className="seg-btn" aria-label="全国视角" onClick={() => dispatch({ type: 'fly_national' })}><IconGlobe /><span className="btn-label">全国</span></button>
          <button type="button" className="seg-btn" aria-label="进入示范区" onClick={() => dispatch({ type: 'fly_to_demo' })}><IconTarget /><span className="btn-label">示范区</span></button>
          <button type="button" className="seg-btn" aria-label="框选田块" aria-pressed={state.boxSelectMode} onClick={() => dispatch({ type: 'set_box_mode', on: !state.boxSelectMode })}><IconBox /><span className="btn-label">框选</span></button>
          <button type="button" className="seg-btn" aria-label="任务面板" aria-expanded={panelOpen} onClick={() => setPanelOpen(!panelOpen)}><IconPanel /><span className="btn-label">任务</span></button>
          <button type="button" className="seg-btn" aria-label="研究视图" aria-expanded={state.drawerOpen} onClick={() => dispatch({ type: 'set_drawer', open: !state.drawerOpen })}><IconFlask /><span className="btn-label">研究</span></button>
        </nav>
      </header>
      <main className="main">
        {panelOpen && (
          <div className="dock">
            <button type="button" className="dock-close" onClick={() => setPanelOpen(false)}>收起 ✕</button>
            <TaskPanel />
          </div>
        )}
        <div className="stage">
          <MapView />
          <div className="map-vignette" aria-hidden="true" />
          <div className="goal-float">
            <GoalBar />
            <StatusBanner />
          </div>
          {legendOpen ? (
            <div className="legend-wrap">
              <button type="button" className="legend-close" aria-label="收起图例" onClick={() => setLegendOpen(false)}>✕</button>
              <Legend />
            </div>
          ) : (
            <button type="button" className="legend-open" onClick={() => setLegendOpen(true)}>
              <span className="legend-dots" aria-hidden="true"><i /><i /><i /></span>图例
            </button>
          )}
          <ResearchDrawer />
          <div className="attribution" title={BASEMAP_ATTRIBUTION}>{BASEMAP_ATTRIBUTION}</div>
          <Guide />
          <SceneManager open={sceneOpen} onClose={() => setSceneOpen(false)} />
        </div>
      </main>
      <ControlRail onOpenScenes={() => setSceneOpen(true)} onOpenGuide={() => dispatch({ type: 'set_guide', open: true })} />
      <Timeline />
    </div>
  );
}
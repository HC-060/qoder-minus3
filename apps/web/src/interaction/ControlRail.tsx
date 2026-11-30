import { useStore } from '../state/store';
import { hhmmIn8, ms, isoIn8 } from '../demo/demoData';
import type { Basemap } from '../map/MapView';
import { exportFieldsGeoJSON, exportNotes, exportWeatherCSV } from '../research/exports';
import {
  IconClock, IconGrid, IconHelp, IconMinus, IconPlus, IconRedo, IconRoad, IconRoute, IconSave, IconTag, IconUndo, IconUsers, IconVeil,
} from '../components/Icons';

const EDGES = [
  { key: 'O–A', from: 'O', to: 'A' },
  { key: 'O–B', from: 'O', to: 'B' },
  { key: 'O–C', from: 'O', to: 'C' },
  { key: 'A–B', from: 'A', to: 'B' },
  { key: 'A–C', from: 'A', to: 'C' },
  { key: 'B–C', from: 'B', to: 'C' },
];

export function ControlRail({ basemap, onBasemapChange, frontOpen, onToggleFront, onOpenScenes, onOpenGuide }: {
  basemap: Basemap; onBasemapChange: (map: Basemap) => void; frontOpen: boolean; onToggleFront: () => void;
  onOpenScenes: () => void; onOpenGuide: () => void;
}) {
  const { state, dispatch, current, submit, cloudResult } = useStore();
  const fixed = state.dataset === 'yudong';
  const busy = state.activeRequest !== null || state.pendingDataset !== null;
  const canEdit = !fixed && !busy;
  const { scene, result, run } = current;
  const { team_count: teams, blocked_edges: blockedEdges } = scene.constraints;
  const departure = ms(scene.constraints.departure_time);
  const date = isoIn8(departure).slice(0, 10);
  const blocked = blockedEdges[0];
  const inWindow = (time: number) => time >= ms(scene.time_window.start_at) && time < ms(scene.time_window.end_at);

  const applyDepart = (time: string) => {
    if (canEdit && inWindow(ms(time))) submit({ departure_time: time }, '出发时间 ' + hhmmIn8(ms(time)), 'user_edit', [], 'demo');
  };
  const changeTeams = (count: number) => submit({ team_count: count }, '队伍数 ' + count, 'user_edit', [], 'demo');

  return (
    <div className="rail" role="toolbar" aria-label="沙盘控制轨">
      <label className="rail-group">
        <span className="rail-label"><IconClock />速度</span>
        <select aria-label="播放速度" value={state.speed} onChange={(event) => dispatch({ type: 'set_speed', speed: Number(event.target.value) as 1 | 2 | 4 })}>
          <option value={1}>1×</option><option value={2}>2×</option><option value={4}>4×</option>
        </select>
      </label>
      <div className="rail-group">
        <span className="rail-label"><IconClock />出发</span>
        <button type="button" className="rail-step" aria-label="出发提前10分钟" disabled={!canEdit || !inWindow(departure - 600_000)} onClick={() => applyDepart(isoIn8(departure - 600_000))}><IconMinus /></button>
        <input type="time" className="rail-time" value={hhmmIn8(departure)} aria-label="出发时间（北京时间）" disabled={!canEdit}
          onChange={(event) => {
            if (event.target.value) applyDepart(date + 'T' + event.target.value + ':00+08:00');
          }} />
        <button type="button" className="rail-step" aria-label="出发推迟10分钟" disabled={!canEdit || !inWindow(departure + 600_000)} onClick={() => applyDepart(isoIn8(departure + 600_000))}><IconPlus /></button>
      </div>
      <div className="rail-group">
        <span className="rail-label"><IconUsers />队伍</span>
        <button type="button" className="rail-step" aria-label="队伍减一" disabled={!canEdit || teams <= 1} onClick={() => changeTeams(teams - 1)}><IconMinus /></button>
        <span className="rail-value">{teams}</span>
        <button type="button" className="rail-step" aria-label="队伍加一" disabled={!canEdit || teams >= 2} onClick={() => changeTeams(teams + 1)}><IconPlus /></button>
      </div>
      <div className="rail-group">
        <label className="rail-label" htmlFor="map-veil"><IconVeil />底图</label>
        <input id="map-veil" type="range" className="rail-range" aria-label="底图遮罩强度" min={0} max={0.4} step={0.04} value={state.veil}
          onChange={(event) => dispatch({ type: 'set_veil', veil: Number(event.target.value) })} />
        <select aria-label="底图" value={basemap} onChange={(event) => onBasemapChange(event.target.value === 'imagery' ? 'imagery' : 'map')}>
          <option value="map">地图</option><option value="imagery">卫星影像</option>
        </select>
      </div>
      <label className="rail-group">
        <span className="rail-label"><IconRoad />阻断</span>
        <select value={blocked ? EDGES.find((edge) => edge.from === blocked.from && edge.to === blocked.to)?.key ?? '' : ''}
          aria-label="道路阻断边（演示）" disabled={!canEdit} onChange={(event) => {
            const edge = EDGES.find((candidate) => candidate.key === event.target.value);
            submit({ blocked_edges: edge ? [{ from: edge.from, to: edge.to }] : [] }, edge ? '道路阻断 ' + edge.key : '清除道路阻断', 'user_edit', [], 'demo');
          }}>
          <option value="">无</option>
          {EDGES.map((edge) => <option key={edge.key} value={edge.key}>{edge.key}</option>)}
        </select>
      </label>
      <div className="rail-group">
        <span className="rail-label">显示</span>
        <button type="button" className="rail-toggle" aria-pressed={state.showLabels} onClick={() => dispatch({ type: 'toggle_labels' })}><IconTag />标签</button>
        <button type="button" className="rail-toggle" aria-pressed={state.showRoutes} onClick={() => dispatch({ type: 'toggle_routes' })}><IconRoute />路线</button>
        <button type="button" className="rail-toggle" aria-pressed={state.showGrid} onClick={() => dispatch({ type: 'toggle_grid' })}><IconGrid />格点</button>
        <button type="button" className="rail-toggle" aria-pressed={frontOpen} onClick={onToggleFront}>寒潮附图</button>
      </div>
      {!fixed && <>
        <label className="rail-group">
          <span className="rail-label">对照</span>
          <select aria-label="对照版本" value={state.compareBaseIndex ?? ''} onChange={(event) => dispatch({ type: 'set_compare', baseIndex: event.target.value === '' ? null : Number(event.target.value) })}>
            <option value="">关闭</option>
            {state.history.map((entry, i) => i !== state.currentIndex && <option key={i} value={i}>r{entry.scene.revision}</option>)}
          </select>
        </label>
        <div className="rail-group">
          <span className="rail-label">版本</span>
          <button type="button" className="rail-step" aria-label="撤销" disabled={state.currentIndex <= 0 || busy} onClick={() => dispatch({ type: 'undo' })}><IconUndo /></button>
          <button type="button" className="rail-step" aria-label="重做" disabled={state.currentIndex >= state.history.length - 1 || busy} onClick={() => dispatch({ type: 'redo' })}><IconRedo /></button>
          <button type="button" className="rail-step" disabled={busy} onClick={() => submit({}, '重算当前场景', 'user_edit', [], 'demo')}>重算</button>
          <span className="rail-value">r{scene.revision}</span>
        </div>
      </>}
      <div className="rail-group">
        <span className="rail-label">导出</span>
        <button type="button" className="rail-step" aria-label="气象 CSV" disabled={cloudResult} onClick={() => exportWeatherCSV(scene, state.weather, result.run_id)}>CSV</button>
        <button type="button" className="rail-step" aria-label="田块 GeoJSON" onClick={() => exportFieldsGeoJSON(scene, result, state.fields)}>GEO</button>
        <button type="button" className="rail-step" aria-label="计算说明 MD" onClick={() => exportNotes(scene, result, run, cloudResult ? null : state.weather)}>MD</button>
      </div>
      <div className="rail-group">
        {!fixed && <button type="button" className="rail-step" onClick={onOpenScenes}><IconSave />场景存取</button>}
        <button type="button" className="rail-step" onClick={onOpenGuide}><IconHelp />操作说明</button>
      </div>
    </div>
  );
}

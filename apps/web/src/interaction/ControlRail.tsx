// 永久可见控制轨：所有调整即时生效（播放速度/出发/队伍/底图veil/显示开关/对照/撤销重做/导出/视角）。
// 窄屏横向滚动，自定义滚动条；不藏进设置模态。
import { useStore } from '../state/store';
import { hhmmIn8, ms, isoIn8 } from '../demo/demoData';
import { exportWeatherCSV, exportFieldsGeoJSON, exportNotes } from '../research/exports';
import {
  IconClock, IconUsers, IconVeil, IconTag, IconRoute, IconGrid, IconCompare,
  IconUndo, IconRedo, IconDownload, IconTarget, IconMinus, IconPlus, IconLock, IconRoad,
  IconSave, IconHelp,
} from '../components/Icons';

const EDGES = [
  { key: 'O–A', from: 'O', to: 'A' },
  { key: 'O–B', from: 'O', to: 'B' },
  { key: 'O–C', from: 'O', to: 'C' },
  { key: 'A–B', from: 'A', to: 'B' },
  { key: 'A–C', from: 'A', to: 'C' },
  { key: 'B–C', from: 'B', to: 'C' },
];

export function ControlRail({ onOpenScenes, onOpenGuide }: { onOpenScenes: () => void; onOpenGuide: () => void }) {
  const { state, dispatch, current, submit, fixedSample } = useStore();
  const busy = state.activeRequest !== null;
  const departMs = ms(current.scene.constraints.departure_time);
  const sceneDate = current.scene.constraints.departure_time.slice(0, 10);
  const blocked = current.scene.constraints.blocked_edges;
  const blockedKey = blocked.length > 0 ? EDGES.find((e) => e.from === blocked[0].from && e.to === blocked[0].to)?.key ?? '' : '';

  const applyBlocked = (key: string) => {
    if (busy) return;
    if (key === '') {
      submit({ blocked_edges: [] }, '清除道路阻断', 'user_edit', []);
      return;
    }
    const edge = EDGES.find((e) => e.key === key);
    if (edge) submit({ blocked_edges: [{ from: edge.from, to: edge.to }] }, `道路阻断 ${edge.key}`, 'user_edit', []);
  };

  const shiftDeparture = (deltaMin: number) => {
    if (busy) return;
    const next = isoIn8(departMs + deltaMin * 60000);
    submit({ departure_time: next }, `出发时间 ${hhmmIn8(ms(next))}`, 'user_edit', []);
  };
  const setTeam = (n: number) => {
    if (busy || n === current.scene.constraints.team_count) return;
    submit({ team_count: n }, `队伍数 ${n}`, 'user_edit', []);
  };

  return (
    <div className="rail" role="toolbar" aria-label="沙盘控制轨">
      {fixedSample && <span className="rail-label" role="status">固定样例，不支持改条件</span>}
      <div className="rail-group">
        <span className="rail-label"><IconClock />速度</span>
        <select
          className="rail-select"
          value={state.speed}
          aria-label="播放速度"
          onChange={(e) => dispatch({ type: 'set_speed', speed: Number(e.target.value) as 1 | 2 | 4 })}
        >
          <option value={1}>1×</option>
          <option value={2}>2×</option>
          <option value={4}>4×</option>
        </select>
      </div>
      <div className="rail-group">
        <span className="rail-label"><IconClock />出发</span>
        <button type="button" className="rail-step" aria-label="出发提前10分钟" disabled={busy || fixedSample} onClick={() => shiftDeparture(-10)}><IconMinus /></button>
        <input
          type="time"
          className="rail-time"
          value={hhmmIn8(departMs)}
          aria-label="出发时间（北京时间）"
          disabled={busy || fixedSample}
          onChange={(e) => {
            if (!e.target.value || busy) return;
            submit({ departure_time: `${sceneDate}T${e.target.value}:00+08:00` }, `出发时间 ${e.target.value}`, 'user_edit', []);
          }}
        />
        <button type="button" className="rail-step" aria-label="出发推迟10分钟" disabled={busy || fixedSample} onClick={() => shiftDeparture(10)}><IconPlus /></button>
      </div>
      <div className="rail-group">
        <span className="rail-label"><IconUsers />队伍</span>
        <button type="button" className="rail-step" aria-label="队伍减一" disabled={busy || fixedSample || current.scene.constraints.team_count <= 1} onClick={() => setTeam(current.scene.constraints.team_count - 1)}><IconMinus /></button>
        <span className="rail-value">{current.scene.constraints.team_count}</span>
        <button type="button" className="rail-step" aria-label="队伍加一" disabled={busy || fixedSample || current.scene.constraints.team_count >= 2} onClick={() => setTeam(current.scene.constraints.team_count + 1)}><IconPlus /></button>
      </div>
      <div className="rail-group">
        <span className="rail-label"><IconVeil />底图</span>
        <input
          type="range"
          className="rail-range"
          min={0}
          max={0.4}
          step={0.04}
          value={state.veil}
          aria-label="底图遮罩强度"
          onChange={(e) => dispatch({ type: 'set_veil', veil: Number(e.target.value) })}
        />
      </div>
      <div className="rail-group">
        <span className="rail-label"><IconRoad />阻断</span>
        <select
          className="rail-select"
          value={blockedKey}
          aria-label="道路阻断边（演示，两端节点间双向不可通行）"
          disabled={busy || fixedSample}
          onChange={(e) => applyBlocked(e.target.value)}
        >
          <option value="">无</option>
          {EDGES.map((e) => <option key={e.key} value={e.key}>{e.key}</option>)}
        </select>
      </div>
      <div className="rail-group">
        <span className="rail-label">显示</span>
        <button type="button" className="rail-toggle" aria-pressed={state.showLabels} title="田块标签" onClick={() => dispatch({ type: 'toggle_labels' })}><IconTag />标签</button>
        <button type="button" className="rail-toggle" aria-pressed={state.showRoutes} title="路线与队伍" onClick={() => dispatch({ type: 'toggle_routes' })}><IconRoute />路线</button>
        <button type="button" className="rail-toggle" aria-pressed={state.showGrid} title="集合点与气象格点" onClick={() => dispatch({ type: 'toggle_grid' })}><IconGrid />格点</button>
      </div>
      <div className="rail-group">
        <span className="rail-label"><IconCompare />对照</span>
        <select
          className="rail-select"
          value={state.compareBaseIndex ?? ''}
          aria-label="对照基线版本"
          onChange={(e) => dispatch({ type: 'set_compare', baseIndex: e.target.value === '' ? null : Number(e.target.value) })}
        >
          <option value="">关闭</option>
          {state.history.map((h, i) =>
            i === state.currentIndex ? null : (
              <option key={h.scene.revision} value={i}>r{h.scene.revision}</option>
            ),
          )}
        </select>
      </div>
      <div className="rail-group">
        <span className="rail-label">版本</span>
        <button type="button" className="rail-step" aria-label="撤销" disabled={state.currentIndex <= 0 || busy} onClick={() => dispatch({ type: 'undo' })}><IconUndo /></button>
        <button type="button" className="rail-step" aria-label="重做" disabled={state.currentIndex >= state.history.length - 1 || busy} onClick={() => dispatch({ type: 'redo' })}><IconRedo /></button>
        {!fixedSample && <button
          type="button"
          className="rail-step"
          aria-label="重算当前场景（不改条件，revision 不变）"
          title="按当前场景重新推演，不修改条件、不递增 revision"
          disabled={busy}
          onClick={() => submit({}, '重算当前场景', 'user_edit', [])}
        >
          重算
        </button>}
        <span className="rail-value mono">r{current.scene.revision}/{state.history.length}</span>
      </div>
      <div className="rail-group">
        <span className="rail-label"><IconDownload />导出</span>
        <button type="button" className="rail-step" title="气象 CSV" onClick={() => exportWeatherCSV(current.scene, state.weather)}>CSV</button>
        <button type="button" className="rail-step" title="田块 GeoJSON" onClick={() => exportFieldsGeoJSON(current.scene, current.result, state.fields)}>GEO</button>
        <button type="button" className="rail-step" title="计算说明 MD" onClick={() => exportNotes(current.scene, current.result, current.run, state.weather)}>MD</button>
      </div>
      <div className="rail-group">
        <span className="rail-label"><IconSave />会话</span>
        <button type="button" className="rail-step" onClick={onOpenScenes} title="场景保存 / 打开"><IconSave /></button>
        <button type="button" className="rail-step" onClick={onOpenGuide} title="操作说明"><IconHelp /></button>
      </div>
      <div className="rail-group">
        <span className="rail-label">预留</span>
        <button type="button" className="rail-step" disabled title="移动集合点：契约仅存 depot_id、无坐标，需先升契约（见交接 CR）"><IconLock /></button>
        <button type="button" className="rail-step" title="回到示范区视角" onClick={() => dispatch({ type: 'fly_to_demo' })}><IconTarget /></button>
      </div>
    </div>
  );
}
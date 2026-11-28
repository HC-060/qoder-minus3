// 操作栏：本轮真正走通“修改出发时间→新版本→比较→撤销”；移动集合点/道路受阻仅预留接口。
import { useState } from 'react';
import { useStore } from '../state/store';
import { hhmmIn8, ms } from '../demo/demoData';

export function OperationBar() {
  const { state, dispatch, current, submit } = useStore();
  const departISO = current.scene.constraints.departure_time;
  const sceneDate = departISO.slice(0, 10);
  const currentHHMM = hhmmIn8(ms(departISO));
  const [depart, setDepart] = useState(currentHHMM);
  const [lastSeen, setLastSeen] = useState(currentHHMM);
  if (lastSeen !== currentHHMM) {
    setLastSeen(currentHHMM);
    setDepart(currentHHMM);
  }
  const busy = state.activeRequest !== null;
  const changed = depart !== currentHHMM && depart !== '';

  const applyDeparture = () => {
    if (!changed || busy) return;
    submit({ departure_time: `${sceneDate}T${depart}:00+08:00` }, `修改出发时间 ${depart}`, 'user_edit', []);
  };

  const compareOn = state.compareBaseIndex !== null && state.compareBaseIndex !== state.currentIndex;

  return (
    <section className="op-bar" aria-label="计划操作">
      <div className="op-row">
        <label>
          出发时间（北京时间）
          <input type="time" value={depart} onChange={(e) => setDepart(e.target.value)} aria-label="修改出发时间" />
        </label>
        <button type="button" className="primary" onClick={applyDeparture} disabled={!changed || busy}>
          应用并重算
        </button>
        <button type="button" disabled title="接口已预留（constraints.depot），本轮未实现，见交接文档">
          移动集合点
        </button>
        <button type="button" disabled title="接口已预留（constraints.blocked_edges），本轮未实现，见交接文档">
          道路受阻
        </button>
      </div>
      <div className="op-row">
        <button type="button" onClick={() => dispatch({ type: 'undo' })} disabled={state.currentIndex <= 0 || busy}>
          ↩ 撤销
        </button>
        <button type="button" onClick={() => dispatch({ type: 'redo' })} disabled={state.currentIndex >= state.history.length - 1 || busy}>
          ↪ 重做
        </button>
        <label className="compare-toggle">
          <input
            type="checkbox"
            checked={compareOn}
            disabled={state.history.length < 2}
            onChange={(e) =>
              dispatch({ type: 'set_compare', baseIndex: e.target.checked ? state.currentIndex - 1 : null })
            }
          />
          与上一版比较
        </label>
        {compareOn && (
          <select
            aria-label="选择对照基线版本"
            value={state.compareBaseIndex ?? 0}
            onChange={(e) => dispatch({ type: 'set_compare', baseIndex: Number(e.target.value) })}
          >
            {state.history.map((h, i) =>
              i === state.currentIndex ? null : (
                <option key={h.scene.revision} value={i}>
                  对照 r{h.scene.revision} · {h.label}
                </option>
              ),
            )}
          </select>
        )}
        <span className="version-chip">
          当前 r{current.scene.revision} / 共 {state.history.length} 版
        </span>
      </div>
    </section>
  );
}
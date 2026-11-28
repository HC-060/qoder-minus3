// 底部时间轴：视图窗口 17:00–21:00（北京时间）。温度只在有效时刻有值，其余显示未知，不插值。
import { useEffect } from 'react';
import { useStore } from '../state/store';
import { TIMELINE_START_MS, TIMELINE_END_MS, TIMELINE_STEP_MS, hhmmIn8, ms } from '../demo/demoData';
import { tempAt } from '../map/mapUtils';

const HOUR_TICKS = [17, 18, 19, 20, 21].map((h) => ms(`2026-11-25T${String(h).padStart(2, '0')}:00:00+08:00`));

export function Timeline() {
  const { state, dispatch, current } = useStore();
  const { timeMs, playing } = state;

  useEffect(() => {
    if (!playing) return;
    const step = TIMELINE_STEP_MS * state.speed;
    const id = window.setInterval(() => {
      const next = Math.min(timeMs + step, TIMELINE_END_MS);
      dispatch({ type: 'set_time', timeMs: next });
      if (next >= TIMELINE_END_MS) dispatch({ type: 'set_playing', playing: false });
    }, 400);
    return () => window.clearInterval(id);
  }, [playing, timeMs, dispatch, state.speed]);

  const temp = tempAt(state.weather, timeMs);
  const pct = (t: number) => ((t - TIMELINE_START_MS) / (TIMELINE_END_MS - TIMELINE_START_MS)) * 100;
  const departureMs = ms(current.scene.constraints.departure_time);
  const deadlines = Object.entries(current.scene.constraints.task_deadlines);

  return (
    <section className="timeline" aria-label="时间轴">
      <button
        type="button"
        className="play-btn"
        aria-pressed={playing}
        onClick={() => {
          if (!playing && timeMs >= TIMELINE_END_MS) dispatch({ type: 'set_time', timeMs: TIMELINE_START_MS });
          dispatch({ type: 'set_playing', playing: !playing });
        }}
      >
        {playing ? '⏸ 暂停' : '▶ 播放'}
      </button>
      <div className="timeline-track">
        <div className="timeline-marks" aria-hidden="true">
          {HOUR_TICKS.map((t) => (
            <span key={t} className="hour-tick" style={{ left: `${pct(t)}%` }}>{hhmmIn8(t)}</span>
          ))}
          <span className="event-tick departure" style={{ left: `${pct(departureMs)}%` }} title={`出发 ${hhmmIn8(departureMs)}`}>出发</span>
          {deadlines.map(([fid, iso]) => (
            <span key={fid} className="event-tick deadline" style={{ left: `${pct(ms(iso))}%` }} title={`${fid} 截止 ${hhmmIn8(ms(iso))}`}>
              {fid.replace('field-', '').toUpperCase()}止
            </span>
          ))}
          {state.weather.valid_times.map((iso) => (
            <span key={iso} className="event-tick weather" style={{ left: `${pct(ms(iso))}%` }} title={`气象有效时刻 ${hhmmIn8(ms(iso))}`}>
              温
            </span>
          ))}
        </div>
        <input
          type="range"
          className="timeline-slider"
          min={TIMELINE_START_MS}
          max={TIMELINE_END_MS}
          step={TIMELINE_STEP_MS}
          value={timeMs}
          aria-label="场景时间（北京时间）"
          aria-valuetext={`11月25日 ${hhmmIn8(timeMs)} 北京时间`}
          onChange={(e) => dispatch({ type: 'set_time', timeMs: Number(e.target.value) })}
        />
      </div>
      <div className="timeline-readout">
        <strong>11-25 {hhmmIn8(timeMs)}</strong>
        <span className="tz">北京时间</span>
        <span className={temp === null ? 'temp unknown' : 'temp'}>
          {temp === null ? '温度未知（无该时刻数据，不插值）' : `格点气温 ${temp} °C（三田块共用）`}
        </span>
      </div>
    </section>
  );
}
// 底部时间轴：域由当前 WeatherSeries 的有效时刻推导（演示 2 点 / 豫东 24 点自适应）。
// 温度只在有效时刻有值，其余显示未知，不插值。
import { useEffect } from 'react';
import { useStore } from '../state/store';
import { hhmmIn8, ms } from '../demo/demoData';
import { tempAt, weatherDomain } from '../map/mapUtils';

export function Timeline() {
  const { state, dispatch, current } = useStore();
  const { timeMs, playing } = state;
  const { start, end } = weatherDomain(state.weather);
  const step = Math.max(60_000, Math.round((end - start) / 40));
  const hourTicks: number[] = [];
  {
    const h0 = Math.ceil(start / 3600_000) * 3600_000;
    for (let t = h0; t <= end; t += 3600_000) hourTicks.push(t);
    if (hourTicks.length > 12) {
      for (let i = hourTicks.length - 1; i >= 0; i -= 2) hourTicks.splice(i, 1);
    }
  }

  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      const next = Math.min(timeMs + step * state.speed, end);
      dispatch({ type: 'set_time', timeMs: next });
      if (next >= end) dispatch({ type: 'set_playing', playing: false });
    }, 400);
    return () => window.clearInterval(id);
  }, [playing, timeMs, dispatch, state.speed, step, end]);

  const temp = tempAt(state.weather, timeMs);
  const pct = (t: number) => ((t - start) / (end - start)) * 100;
  const departureMs = ms(current.scene.constraints.departure_time);
  const deadlines = Object.entries(current.scene.constraints.task_deadlines);

  return (
    <section className="timeline" aria-label="时间轴">
      <button
        type="button"
        className="play-btn"
        aria-pressed={playing}
        onClick={() => {
          if (!playing && timeMs >= end) dispatch({ type: 'set_time', timeMs: start });
          dispatch({ type: 'set_playing', playing: !playing });
        }}
      >
        {playing ? '⏸ 暂停' : '▶ 播放'}
      </button>
      <div className="timeline-track">
        <div className="timeline-marks" aria-hidden="true">
          {hourTicks.map((t) => (
            <span key={t} className="hour-tick" style={{ left: `${pct(t)}%` }}>{hhmmIn8(t)}</span>
          ))}
          {departureMs >= start && departureMs <= end && (
            <span className="event-tick departure" style={{ left: `${pct(departureMs)}%` }} title={`出发 ${hhmmIn8(departureMs)}`}>出发</span>
          )}
          {deadlines.map(([fid, iso]) => {
            const t = ms(iso);
            if (t < start || t > end) return null;
            return (
              <span key={fid} className="event-tick deadline" style={{ left: `${pct(t)}%` }} title={`${fid} 截止 ${hhmmIn8(t)}`}>
                {fid.replace('field-', '').slice(0, 2).toUpperCase()}止
              </span>
            );
          })}
          {state.weather.valid_times.map((iso) => {
            const t = ms(iso);
            if (t < start || t > end) return null;
            return <span key={iso} className="event-tick weather" style={{ left: `${pct(t)}%` }} title={`气象有效时刻 ${hhmmIn8(t)}`}>温</span>;
          })}
        </div>
        <input
          type="range"
          className="timeline-slider"
          min={start}
          max={end}
          step={step}
          value={Math.min(Math.max(timeMs, start), end)}
          aria-label="场景时间（北京时间）"
          aria-valuetext={`${hhmmIn8(timeMs)} 北京时间`}
          onChange={(e) => dispatch({ type: 'set_time', timeMs: Number(e.target.value) })}
        />
      </div>
      <div className="timeline-readout">
        <strong>{hhmmIn8(timeMs)}</strong>
        <span className="tz">北京时间</span>
        <span className={temp === null ? 'temp unknown' : 'temp'}>
          {temp === null ? '温度未知（无该时刻数据，不插值）' : `气温 ${temp} °C`}
        </span>
      </div>
    </section>
  );
}
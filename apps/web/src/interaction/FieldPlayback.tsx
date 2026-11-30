import { isoIn8 } from '../demo/demoData';
import { fieldDateTime } from './fieldForecast';
import type { FieldPlanner } from './useFieldPlanner';

export function FieldPlayback({ planner }: { planner: FieldPlanner }) {
  const { playback, timeMs, playing } = planner;
  if (!playback || timeMs === null) return null;
  return (
    <section className="timeline field-timeline" aria-label="田块到达时间轴">
      <div className="timeline-main">
        <button type="button" className="play-btn" aria-pressed={playing} onClick={planner.togglePlayback}>
          {playing ? '暂停到达推演' : '播放到达推演'}
        </button>
        <div className="timeline-readout">
          <time dateTime={isoIn8(timeMs)}><strong>{fieldDateTime(timeMs)}</strong><span className="tz"> 北京时间</span></time>
        </div>
        <div className="timeline-track">
          <input type="range" className="timeline-slider" aria-label="田块推演时间（北京时间）"
            min={playback.start} max={playback.end} step={1000} value={timeMs}
            aria-valuetext={fieldDateTime(timeMs) + ' 北京时间'} onChange={(event) => planner.setTime(Number(event.target.value))} />
          <div className="timeline-ticks" aria-hidden="true">
            <span>{fieldDateTime(playback.start)}</span><span>{fieldDateTime(playback.end)}</span>
          </div>
        </div>
      </div>
    </section>
  );
}

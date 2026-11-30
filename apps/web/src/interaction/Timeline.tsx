import { useEffect, useMemo } from 'react';
import { IconPause, IconPlay } from '../components/Icons';
import { useStore } from '../state/store';
import { hhmmIn8, isoIn8, ms } from '../demo/demoData';
import { fieldName, teamName, teamSteps, weatherFrameAt } from '../map/mapUtils';
import { CASE_SLIDER_MAX, caseSliderAt, caseTimeAt } from './caseReplay';
import type { CaseReplay } from './caseReplay';

const MINUTE = 60_000;
const FRONT_PASSAGE_HALF_MS = 90_000;
const FRONT_PASSAGE_STEP_MS = 10_000;

export function Timeline({ replay, started, onToggle, onSeek }: {
  replay: CaseReplay; started: boolean; onToggle: () => void; onSeek: (time: number) => void;
}) {
  const { state, dispatch, current, cloudResult } = useStore();
  const { timeMs, playing, speed, weather, presentation } = state;
  const { scene, result } = current;
  const { start, localStart, end, arrivalAt } = replay;
  const shownTime = timeMs >= start && timeMs <= end ? timeMs : localStart;
  const beforeLocal = shownTime < localStart;
  const localStep = Math.max(MINUTE, Math.ceil((end - localStart) / 55 / MINUTE) * MINUTE);
  const regionalStep = Math.max(MINUTE, Math.ceil((localStart - start) / 42 / MINUTE) * MINUTE);
  const departure = ms(scene.constraints.departure_time);
  const nearPassage = arrivalAt !== null && timeMs >= arrivalAt - FRONT_PASSAGE_HALF_MS && timeMs < arrivalAt + FRONT_PASSAGE_HALF_MS;
  const checkpoints = useMemo(() => [
    localStart, departure, ...weather.valid_times.map(ms),
    ...(arrivalAt === null ? [] : [arrivalAt - FRONT_PASSAGE_HALF_MS, arrivalAt, arrivalAt + FRONT_PASSAGE_HALF_MS]),
    ...result.preparation_tasks.flatMap((task) => [
      ms(task.deadline), ...(task.planned_start ? [ms(task.planned_start)] : []),
      ...(task.planned_end ? [ms(task.planned_end)] : []),
    ]),
  ].sort((a, b) => a - b), [arrivalAt, departure, localStart, weather, result]);
  const scheduledTeams = teamSteps(result, departure, shownTime);
  const moving = scheduledTeams.some(({ phase }) => phase === '转场');

  useEffect(() => {
    if (shownTime !== timeMs) {
      dispatch({ type: 'set_time', timeMs: shownTime });
      return;
    }
    if (!playing) return;
    const tick = window.setTimeout(() => {
      const nextEvent = checkpoints.find((checkpoint) => checkpoint > timeMs) ?? end;
      let stride = moving ? Math.min(localStep, 3 * MINUTE) : localStep;
      if (beforeLocal) stride = regionalStep;
      if (nearPassage) stride = FRONT_PASSAGE_STEP_MS;
      const next = Math.min(end, timeMs + stride * speed, nextEvent);
      dispatch({ type: 'set_time', timeMs: next });
      if (next >= end) dispatch({ type: 'set_playing', playing: false });
    }, 185);
    return () => window.clearTimeout(tick);
  }, [beforeLocal, checkpoints, dispatch, end, localStep, moving, nearPassage, playing, regionalStep, shownTime, speed, timeMs]);

  const frame = weatherFrameAt(weather, shownTime);
  const missed = result.preparation_tasks.filter((task) => task.status === 'unscheduled');
  const timeLabel = isoIn8(shownTime).slice(5, 16).replace('T', ' ');
  const openPercent = caseSliderAt(replay, localStart) / 10;

  return (
    <section className="timeline case-timeline" aria-label="同步回放时间轴">
      <div className="timeline-main">
        <button type="button" className="play-btn case-play-btn" aria-pressed={playing} onClick={onToggle}>
          {playing ? <IconPause /> : <IconPlay />}{playing ? '暂停' : '播放'}
        </button>
        <div className="case-film">
          <div className="case-film-labels" aria-hidden="true">
            {start < localStart && <span>寒潮南下</span>}
            <span style={{ left: openPercent + '%' }}>作业 {hhmmIn8(localStart)}</span>
            <span>结束 {hhmmIn8(end)}</span>
          </div>
          <input type="range" className="timeline-slider" min={0} max={CASE_SLIDER_MAX} step="any"
            value={caseSliderAt(replay, shownTime)} aria-label="场景时间（北京时间）"
            aria-valuetext={timeLabel + ' 北京时间'} onInput={(event) => onSeek(caseTimeAt(replay, Number(event.currentTarget.value)))} />
        </div>
        <div className="timeline-readout case-readout">
          <time dateTime={isoIn8(shownTime)}><strong>{hhmmIn8(shownTime)}</strong><span className="tz"> {timeLabel.slice(0, 5)} 北京时间</span></time>
          <span className={frame?.temperature == null ? 'temp unknown' : 'temp'}>
            {beforeLocal ? '作业窗口尚未开始' : frame?.temperature == null ? '本时刻无气温样本'
              : `${cloudResult ? '杭州合成参考' : '格点'} ${frame.temperature} °C`}
          </span>
        </div>
      </div>
      {started && (
        <div className="timeline-teams" aria-label="当前时刻的计划">
          {scheduledTeams.map(({ teamId, task, phase }) => (
            <div className="team-progress" key={teamId} data-team={teamId}>
              <b>{teamName(teamId)} → {fieldName(presentation, task.field_id)}</b>
              <span>
                {phase} · 预计 {hhmmIn8(ms(task.planned_end))} 完工 · 截止 {hhmmIn8(ms(task.deadline))}
                {task.slack_s !== null && (task.slack_s >= 0 ? ` · 余 ${task.slack_s / 60} 分` : ` · 超 ${-task.slack_s / 60} 分`)}
              </span>
            </div>
          ))}
          {missed.length > 0 && <div className="team-progress unassigned">
            <b>{missed.map(({ field_id }) => fieldName(presentation, field_id)).join('、')} 未排程</b>
          </div>}
        </div>
      )}
    </section>
  );
}

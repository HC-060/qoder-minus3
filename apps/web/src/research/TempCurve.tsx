// 温度曲线：只画有效时刻的实测点（合成夹具值），虚线连接仅为示意，不插值。
// 与时间轴共用 timeMs；点击曲线设置时间。阈值缺失，不画阈值线。
import { useStore } from '../state/store';
import { TIMELINE_START_MS, TIMELINE_END_MS, TIMELINE_STEP_MS, hhmmIn8, ms } from '../demo/demoData';

const W = 320;
const H = 150;
const PAD = { l: 34, r: 10, t: 12, b: 24 };
const T_MIN = -5;
const T_MAX = 1;

export function TempCurve() {
  const { state, dispatch } = useStore();
  const x = (t: number) => PAD.l + ((t - TIMELINE_START_MS) / (TIMELINE_END_MS - TIMELINE_START_MS)) * (W - PAD.l - PAD.r);
  const y = (c: number) => PAD.t + ((T_MAX - c) / (T_MAX - T_MIN)) * (H - PAD.t - PAD.b);

  const points = state.weather.temperatures
    .filter((p) => p.temperature_c !== null)
    .map((p) => ({ t: ms(p.valid_at), c: p.temperature_c as number }));

  const onClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    const frac = (px - PAD.l) / (W - PAD.l - PAD.r);
    const raw = TIMELINE_START_MS + frac * (TIMELINE_END_MS - TIMELINE_START_MS);
    const snapped = Math.round(raw / TIMELINE_STEP_MS) * TIMELINE_STEP_MS;
    dispatch({ type: 'set_time', timeMs: Math.max(TIMELINE_START_MS, Math.min(TIMELINE_END_MS, snapped)) });
  };

  return (
    <figure className="temp-curve">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        onClick={onClick}
        role="img"
        aria-label={`格点气温曲线，仅 ${points.length} 个有效时刻，点击设置时间`}
      >
        {[0, -1, -2, -3, -4].map((c) => (
          <g key={c}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(c)} y2={y(c)} stroke="#d7e2e8" strokeWidth={1} />
            <text x={PAD.l - 4} y={y(c) + 3} textAnchor="end" fontSize={9} fill="#6b838c">{c}</text>
          </g>
        ))}
        {[17, 18, 19, 20, 21].map((h) => {
          const t = ms(`2026-11-25T${String(h).padStart(2, '0')}:00:00+08:00`);
          return (
            <text key={h} x={x(t)} y={H - 8} textAnchor="middle" fontSize={9} fill="#6b838c">{h}:00</text>
          );
        })}
        {points.length >= 2 && (
          <line
            x1={x(points[0].t)} y1={y(points[0].c)}
            x2={x(points[points.length - 1].t)} y2={y(points[points.length - 1].c)}
            stroke="#1b7fbf" strokeWidth={1.5} strokeDasharray="4 3"
          />
        )}
        {points.map((p) => (
          <circle key={p.t} cx={x(p.t)} cy={y(p.c)} r={4} fill="#1b7fbf" />
        ))}
        <line x1={x(state.timeMs)} x2={x(state.timeMs)} y1={PAD.t} y2={H - PAD.b} stroke="#e8930c" strokeWidth={1.5} />
        <text x={Math.min(x(state.timeMs) + 3, W - 40)} y={PAD.t + 8} fontSize={9} fill="#c67a06">
          {hhmmIn8(state.timeMs)}
        </text>
        <text x={PAD.l} y={H - 8} fontSize={8} fill="#6b838c">°C</text>
      </svg>
      <figcaption>
        格点 {state.weather.native_grid_id}（{state.weather.native_grid_resolution_m} m 合成格点，三田块共用）。
        仅 {points.length} 个有效时刻有值；虚线为示意连接，<strong>不插值</strong>；其余时刻温度未知。
        阈值缺失，不画阈值线。当前时间 {hhmmIn8(state.timeMs)}（北京时间）。
      </figcaption>
    </figure>
  );
}
// 温度曲线：只画有效时刻的实测/再分析点，虚线连接仅为示意，不插值。
// 与时间轴共用 timeMs；点击曲线设置时间。阈值缺失，不画阈值线。
import { useStore } from '../state/store';
import { hhmmIn8, ms } from '../demo/demoData';
import { weatherDomain } from '../map/mapUtils';

const W = 320;
const H = 150;
const PAD = { l: 34, r: 10, t: 12, b: 24 };

export function TempCurve() {
  const { state, dispatch } = useStore();
  const { start, end } = weatherDomain(state.weather);
  const points = state.weather.temperatures
    .filter((p) => p.temperature_c !== null)
    .map((p) => ({ t: ms(p.valid_at), c: p.temperature_c as number }))
    .sort((a, b) => a.t - b.t);
  const vals = points.map((p) => p.c);
  const tMax = Math.max(...vals, 0) + 1;
  const tMin = Math.min(...vals, 0) - 1;
  const x = (t: number) => PAD.l + ((t - start) / (end - start)) * (W - PAD.l - PAD.r);
  const y = (c: number) => PAD.t + ((tMax - c) / (tMax - tMin)) * (H - PAD.t - PAD.b);
  const gridVals = Array.from({ length: 5 }, (_, i) => tMin + ((tMax - tMin) * i) / 4);
  const xTicks = Array.from({ length: 5 }, (_, i) => start + ((end - start) * i) / 4);

  const onClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    const frac = Math.min(1, Math.max(0, (px - PAD.l) / (W - PAD.l - PAD.r)));
    dispatch({ type: 'set_time', timeMs: start + frac * (end - start) });
  };

  if (points.length === 0) {
    return <p className="demo-note">当前气象序列没有有效温度点。</p>;
  }

  return (
    <figure className="temp-curve">
      <svg viewBox={`0 0 ${W} ${H}`} onClick={onClick} role="img" aria-label={`气温曲线，共 ${points.length} 个有效时刻，点击设置时间`}>
        {gridVals.map((c) => (
          <g key={c}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(c)} y2={y(c)} stroke="#d7e2e8" strokeWidth={1} />
            <text x={PAD.l - 4} y={y(c) + 3} textAnchor="end" fontSize={9} fill="#6b838c">{c.toFixed(1)}</text>
          </g>
        ))}
        {xTicks.map((t) => (
          <text key={t} x={x(t)} y={H - 8} textAnchor="middle" fontSize={9} fill="#6b838c">{hhmmIn8(t)}</text>
        ))}
        {points.length >= 2 && (
          <polyline
            points={points.map((p) => `${x(p.t)},${y(p.c)}`).join(' ')}
            fill="none" stroke="#1b7fbf" strokeWidth={1.5} strokeDasharray="4 3"
          />
        )}
        {points.map((p) => (
          <circle key={p.t} cx={x(p.t)} cy={y(p.c)} r={3} fill="#1b7fbf" />
        ))}
        <line x1={x(state.timeMs)} x2={x(state.timeMs)} y1={PAD.t} y2={H - PAD.b} stroke="#e8930c" strokeWidth={1.5} />
        <text x={Math.min(x(state.timeMs) + 3, W - 40)} y={PAD.t + 8} fontSize={9} fill="#c67a06">{hhmmIn8(state.timeMs)}</text>
        <text x={PAD.l} y={H - 8} fontSize={8} fill="#6b838c">°C</text>
      </svg>
      <figcaption>
        格点 {state.weather.native_grid_id ?? state.weather.native_grid_location.coordinates.join(',')}
        （{state.weather.native_grid_resolution_m ?? '?'} m，{state.weather.dataset ?? '未知数据集'}）。
        仅 {points.length} 个有效时刻有值；虚线为示意连接，<strong>不插值</strong>；其余时刻温度未知。
        阈值缺失，不画阈值线。当前 {hhmmIn8(state.timeMs)}（北京时间）。
      </figcaption>
    </figure>
  );
}
import { useState } from 'react';
import type { FormEvent } from 'react';
import type { UserField } from './fieldForecast';
import { FORECAST_MODEL, forecastArrival, parseBeijingArrival } from './fieldForecast';
import { isoIn8, ms } from '../demo/demoData';
import type { FieldPlanner } from './useFieldPlanner';

function BeijingTime({ at }: { at: number }) {
  const iso = isoIn8(at);
  return <time dateTime={iso}>{iso.slice(0, 16).replace('T', ' ')}</time>;
}

function FieldArrivalSettings({ field, planner }: { field: UserField; planner: FieldPlanner }) {
  const [thresholdText, setThresholdText] = useState(String(field.thresholdC));
  const [arrivalText, setArrivalText] = useState(field.manualArrivalAt?.slice(0, 16) ?? '');
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const query = planner.forecasts[field.id];
  const forecast = query?.forecast;
  const arrival = forecast ? forecastArrival(forecast, field.thresholdC) : null;
  const manualAt = field.manualArrivalAt ? ms(field.manualArrivalAt) : null;
  const changed = thresholdText !== String(field.thresholdC) || arrivalText !== (field.manualArrivalAt?.slice(0, 16) ?? '');

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const thresholdC = Number(thresholdText);
    const manualArrivalAt = arrivalText ? parseBeijingArrival(arrivalText) : null;
    if (!thresholdText.trim() || !Number.isFinite(thresholdC)) {
      setFormError('请输入有效的气温阈值。');
      return;
    }
    if (arrivalText && !manualArrivalAt) {
      setFormError('请输入有效的北京时间。');
      return;
    }
    planner.revise(field, { thresholdC, manualArrivalAt });
    setThresholdText(String(thresholdC));
    setFormError(null);
    setSaved(true);
  };

  return (
    <>
      <div className="arrival-result" aria-live="polite">
        <span>低温到达时间 · 北京时间</span>
        {manualAt !== null ? <><b><BeijingTime at={manualAt} /></b><small>手动设定 · 用于时间轴推演</small></>
          : arrival?.kind === 'crossing' ? <><b><BeijingTime at={arrival.at} /></b><small>预报首次低于 {field.thresholdC} °C</small></>
          : arrival?.kind === 'starts-below' ? <><b>首个时段已低于阈值</b><small><BeijingTime at={arrival.at} /> · 到达时刻未知</small></>
          : arrival?.kind === 'incomplete' ? <><b>到达时刻无法确定</b><small><BeijingTime at={arrival.at} /> · 已知首个低温样本，之前有缺测</small></>
          : arrival?.kind === 'none' ? <><b>72 小时内未低于阈值</b><small>按 {field.thresholdC} °C 计算</small></>
          : arrival?.kind === 'unknown' ? <><b>格点预报有缺测</b><small>到达时间无法确定</small></>
          : <b>查询预报或手动设定</b>}
        {manualAt !== null && arrival && (
          <small>{arrival.kind === 'crossing' ? <>格点预计 <BeijingTime at={arrival.at} /> 低于阈值</>
            : arrival.kind === 'starts-below' ? '格点首个时段已低于阈值'
            : arrival.kind === 'none' ? '格点预报 72 小时内未低于阈值' : '格点到达时刻无法确定'}</small>
        )}
      </div>
      <button type="button" className="forecast-button" disabled={query?.status === 'loading'}
        onClick={() => void planner.requestForecast(field)}>
        {query?.status === 'loading' ? '正在获取逐小时预报…' : forecast ? '更新 72 小时格点预报' : '查询 72 小时格点预报'}
      </button>
      {query?.status === 'error' && <p className="field-form-error" role="alert">{query.message}{forecast && ' 下方仍可查看上次获取的预报。'}</p>}
      {forecast ? (
        <details className="forecast-source">
          <summary>Open-Meteo · 约 9 km 格点 · 2 米气温</summary>
          <p>模型为 {FORECAST_MODEL}，采用逐小时样本。预报覆盖时间从 <BeijingTime at={ms(forecast.temperatures[0].valid_at)} /> 到 <BeijingTime at={ms(forecast.temperatures.at(-1)!.valid_at)} />（北京时间）。</p>
          <p>格点经纬度为 {forecast.grid[0].toFixed(3)}°, {forecast.grid[1].toFixed(3)}°。格点海拔 {forecast.elevationM === null ? '未提供' : forecast.elevationM + ' m'}，未进行田块高程订正。</p>
          <p>获取于 <BeijingTime at={ms(forecast.retrievedAt)} />（北京时间），模型发布时间未提供。</p>
          <p><a href="https://open-meteo.com/en/docs/ecmwf-api" target="_blank" rel="noreferrer">Open-Meteo / ECMWF</a> · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a></p>
        </details>
      ) : <p className="field-data-note">按所在格点估算。查询时向 Open-Meteo 发送约 0.01° 精度的代表点。</p>}
      <form className="arrival-settings" onSubmit={submit} noValidate>
        <label>低温阈值（°C）
          <input type="number" inputMode="decimal" step="any" value={thresholdText}
            onInput={(event) => { setThresholdText(event.currentTarget.value); setFormError(null); setSaved(false); }} />
        </label>
        <label>手动到达时间（北京时间）
          <input type="datetime-local" value={arrivalText}
            onInput={(event) => { setArrivalText(event.currentTarget.value); setFormError(null); setSaved(false); }} />
        </label>
        <p className="field-data-note">阈值由你设定。留空手动时间可使用格点预报。</p>
        <button type="submit" disabled={!changed}>应用到达设置</button>
        {formError && <p className="field-form-error" role="alert">{formError}</p>}
        {saved && <small role="status">已应用到达设置</small>}
      </form>
    </>
  );
}

export function FieldPlannerPanel({ planner, onClose, onLocate, onRedraw }: {
  planner: FieldPlanner;
  onClose: () => void;
  onLocate: (field: UserField) => void;
  onRedraw: (field: UserField) => void;
}) {
  const { fields, selected } = planner;
  if (!selected) return null;
  return (
    <aside className="dock field-planner" aria-label="自选田块设置">
      <header className="dock-heading">
        <h2>自选田块</h2><button type="button" className="dock-close" onClick={onClose}>收起</button>
      </header>
      <label className="field-picker">
        当前田块
        <select value={selected.id} onChange={(event) => {
          const field = fields.find(({ id }) => id === event.target.value);
          if (field) onLocate(field);
        }}>
          {fields.map((field) => <option key={field.id} value={field.id}>{field.name}</option>)}
        </select>
      </label>
      <FieldArrivalSettings key={selected.id} field={selected} planner={planner} />
      <div className="field-boundary-actions">
        <button type="button" onClick={() => onRedraw(selected)}>重画边界</button>
        <button type="button" onClick={() => {
          if (window.confirm('移除' + selected.name + '及其到达设置？')) planner.remove(selected);
        }}>移除田块</button>
      </div>
      <p className="field-data-note">{planner.storageFailed ? '当前浏览器无法保存边界，刷新后会丢失。' : '绘制边界和到达设置保存在此浏览器。'}</p>
    </aside>
  );
}

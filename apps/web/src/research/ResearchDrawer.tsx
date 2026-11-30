// 研究抽屉：与普通视图共享 scene_id/选区/时间/结果版本；打开关闭不重置场景。
// 展示来源、原始分辨率、阈值缺失原因、版本链、契约校验与导出。
import { useEffect } from 'react';
import { useStore } from '../state/store';
import { TempCurve } from './TempCurve';
import { exportWeatherCSV, exportFieldsGeoJSON, exportNotes } from './exports';
import { hhmmIn8, isoIn8, ms } from '../demo/demoData';
import type { WeatherSeries } from '../contracts/types';

const WEATHER_META: { key: keyof WeatherSeries; label: string; unit?: string }[] = [
  { key: 'provider', label: 'provider' },
  { key: 'dataset', label: 'dataset' },
  { key: 'dataset_version', label: 'dataset_version' },
  { key: 'source_url', label: 'source_url' },
  { key: 'license_ref', label: 'license_ref' },
  { key: 'retrieved_at', label: 'retrieved_at（抓取）' },
  { key: 'issued_at', label: 'issued_at（发布）' },
  { key: 'available_at', label: 'available_at（可用）' },
  { key: 'valid_times', label: 'valid_times（有效）' },
  { key: 'native_grid_id', label: 'native_grid_id' },
  { key: 'native_grid_resolution_m', label: 'native_grid_resolution_m', unit: 'm' },
  { key: 'native_grid_elevation_m', label: 'native_grid_elevation_m', unit: 'm' },
  { key: 'target_elevation_m', label: 'target_elevation_m', unit: 'm' },
  { key: 'elevation_processing', label: 'elevation_processing' },
  { key: 'missing_fraction', label: 'missing_fraction' },
  { key: 'method_version', label: 'method_version' },
];

function MetaValue({ weather, k, unit }: { weather: WeatherSeries; k: keyof WeatherSeries; unit?: string }) {
  const v = weather[k];
  if (v === null) {
    const reason = weather.missing_reasons[k as string];
    return <span className="null-value">null（缺失）{reason ? <em title={reason}> ⓘ</em> : null}</span>;
  }
  if (Array.isArray(v)) return <span>{v.map((x) => hhmmIn8(ms(String(x)))).join('、')}（+08:00）</span>;
  return <span>{String(v)}{unit ? ` ${unit}` : ''}</span>;
}

export function ResearchDrawer() {
  const { state, dispatch, current, compareBase, submit, fixedSample } = useStore();
  const busy = state.activeRequest !== null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dispatch({ type: 'set_drawer', open: false });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dispatch]);

  if (!state.drawerOpen) return null;
  const { scene, result, run, artifact } = current;
  const w = state.weather;

  return (
    <aside className="research-drawer" aria-label="研究视图">
      <header>
        <h2>研究视图</h2>
        <span className="mono chip">{scene.scene_id} · r{scene.revision}</span>
        <button type="button" aria-label="关闭研究视图" onClick={() => dispatch({ type: 'set_drawer', open: false })}>✕</button>
      </header>
      <div className="drawer-body">
        {state.dataset === 'yudong' && (
          <details open>
            <summary>豫东真实数据来源</summary>
            <dl className="kv">
              <dt>范围 WGS84</dt><dd className="mono">{scene.aoi.coordinates[0].slice(0, 4).map((p) => p.join(',')).join(' / ')}</dd>
              <dt>田块</dt><dd>{String(scene.data_sources.find((s) => s.data_kind === 'remote_sensing_inference')?.version ?? 'FTW 2024')}（遥感推断边界，非经营边界；CC-BY-4.0）</dd>
              <dt>气温</dt><dd>{state.weather.dataset ?? 'ERA5-Land'}（reanalysis），{state.weather.native_grid_resolution_m ?? '?'} m 格点，{state.weather.temperatures.length} 个有效时刻</dd>
              <dt>地形 DEM</dt><dd>{state.terrain ? `${state.terrain.tile}（${state.terrain.vertical_datum}）：min ${state.terrain.min_m} / p05 ${state.terrain.p05_m} / median ${state.terrain.median_m} / p95 ${state.terrain.p95_m} / max ${state.terrain.max_m}；高差 ${state.terrain.p95_minus_p05_m} m` : '未提供'}</dd>
            </dl>
            <h4>田块样本（FTW 推断）</h4>
            <table className="mini">
              <thead><tr><th>field_id</th><th>area_m2</th><th>area_crs</th><th>crop/stage</th></tr></thead>
              <tbody>
                {state.fields.map((f) => (
                  <tr key={f.field_id}>
                    <td className="mono">{f.field_id}</td>
                    <td>{f.area_m2 === null ? `null（${f.missing_reasons.area_m2 ?? '缺失'}）` : Math.round(f.area_m2)}</td>
                    <td>{f.area_crs ?? '缺失'}</td>
                    <td>{f.crop === 'unknown' ? '未知' : f.crop} / {f.stage === 'unknown' ? '未知' : f.stage}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="demo-note">FTW 2024 遥感图斑、ERA5-Land 逐时气温、Copernicus DEM 30 m 统计；缺失值按 null + 原因。作物/阶段未知；推断分数非校准概率。</p>
          </details>
        )}
        <details open>
          <summary>版本与串联（scene_id + revision + run_id）</summary>
          <dl className="kv">
            <dt>scene_id</dt><dd className="mono">{scene.scene_id}</dd>
            <dt>revision</dt><dd>{scene.revision}（parent: {scene.parent_revision ?? '无，基线'}）</dd>
            <dt>run_id</dt><dd className="mono">{run.run_id}</dd>
            <dt>request_id</dt><dd className="mono">{run.request_id}</dd>
            <dt>result_id</dt><dd className="mono">{result.result_id}</dd>
            <dt>artifact_id</dt><dd className="mono">{artifact.artifact_id}</dd>
            <dt>operation</dt><dd>{run.operation}</dd>
            <dt>Run 执行窗口</dt><dd className="mono">{run.started_at ?? 'null'} → {run.ended_at ?? 'null'}</dd>
            <dt>执行环境</dt><dd>{run.execution_environment.runtime} {run.execution_environment.version}</dd>
            <dt>时间窗</dt><dd className="mono">{scene.time_window.start_at} → {scene.time_window.end_at}</dd>
          </dl>
          <p className="demo-note">Run 执行窗口是规划执行时间；当日作业时间只在 preparation_tasks。两类时间不混同。</p>
          <h4>版本链（不覆盖基线）</h4>
          <ol className="version-list">
            {state.history.map((h, i) => (
              <li key={h.scene.revision}>
                <button
                  type="button"
                  className={i === state.currentIndex ? 'current' : ''}
                  onClick={() => dispatch({ type: 'jump', index: i })}
                >
                  r{h.scene.revision} · {h.label}（{h.origin === 'fixture' ? 'C 夹具' : h.origin === 'goal' ? '目标输入' : '用户修改'}）
                </button>
              </li>
            ))}
          </ol>
          {compareBase && <p className="demo-note">正在对照 r{compareBase.scene.revision}；地图灰虚线为旧方案。</p>}
        </details>

        <details open>
          <summary>契约校验（contracts/v0.1 r4.1）</summary>
          <ul className="checks">
            {current.checks.map((c) => (
              <li key={c.name} className={c.ok ? 'ok' : 'fail'}>
                {c.ok ? '✓' : '✗'} {c.name} <span>{c.detail}</span>
              </li>
            ))}
          </ul>
          <p className="demo-note">浏览器内 ajv（draft 2020-12）结构校验；权威门禁为 python contracts/v0.1/checks/validate.py（见交接记录）。</p>
        </details>

        <details>
          <summary>田块与来源{state.selectedFieldIds.length > 0 ? `（已选 ${state.selectedFieldIds.length}）` : ''}</summary>
          {state.fields.map((f) => (
            <div key={f.field_id} className={`field-card ${state.selectedFieldIds.includes(f.field_id) ? 'selected' : ''}`}>
              <h4 className="mono">{f.field_id}{f.sources.some((s) => s.processing_type === 'a_local_demo_geometry') ? '（A 本地演示几何）' : '（C 夹具）'}</h4>
              <dl className="kv">
                <dt>crop / stage</dt><dd>{f.crop === 'unknown' ? '未知' : f.crop} / {f.stage === 'unknown' ? '未知' : f.stage}</dd>
                <dt>area_m2</dt><dd>{f.area_m2 === null ? `null（${f.missing_reasons.area_m2 ?? '缺失'}）` : `${f.area_m2} m²`}</dd>
                <dt>geometry_source</dt><dd className="mono">{f.geometry_source ?? '未绑定'}</dd>
              </dl>
              <p className="quality-note">{f.quality.quality_note}</p>
              <table className="mini">
                <thead><tr><th>source_id</th><th>data_kind</th><th>processing_type</th><th>version</th><th>retrieved_at</th></tr></thead>
                <tbody>
                  {f.sources.map((s) => (
                    <tr key={s.source_id}>
                      <td className="mono">{s.source_id}</td><td>{s.data_kind}</td><td>{s.processing_type}</td><td>{s.version}</td><td className="mono">{s.retrieved_at}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </details>

        <details>
          <summary>气象依据（16 项元数据 + 处理记录）</summary>
          <table className="mini">
            <tbody>
              {WEATHER_META.map(({ key, label, unit }) => (
                <tr key={key}><th scope="row">{label}</th><td><MetaValue weather={w} k={key} unit={unit} /></td></tr>
              ))}
            </tbody>
          </table>
          <h4>温度序列（°C，缺失为 null）</h4>
          <table className="mini">
            <thead><tr><th>valid_at</th><th>temperature_c</th><th>missing_reason</th></tr></thead>
            <tbody>
              {w.temperatures.map((p) => (
                <tr key={p.valid_at}>
                  <td className="mono">{p.valid_at}</td>
                  <td>{p.temperature_c === null ? 'null' : p.temperature_c}</td>
                  <td>{p.missing_reason ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h4>处理记录</h4>
          <ul>
            {w.processing_history.map((p) => (
              <li key={p.performed_at}>{p.processing_type} {p.version} @ {p.performed_at}：{p.description}</li>
            ))}
          </ul>
          <p className="demo-note">
            公里级格点绘制到田块不意味着田块独立观测；三田块共用 {w.native_grid_id}。
            未插值、未降尺度、未做高程处理。发布/抓取/有效时间分列，不混同。
          </p>
          {state.dataset === 'demo' && state.runSource !== 'demo' && (
            <p className="warn">
              注意：以上气象元数据与温度序列为<b>本地合成夹具</b>，不是本次云端 Result 的一部分，仅用于展示字段口径。
            </p>
          )}
          <p className="demo-note">
            地形剖面 / 高程：本场景未提供 DEM（native_grid_elevation_m、target_elevation_m 均为 null 且有原因），
            剖面缺失，不以合成数据代替。
          </p>
        </details>

        <details open>
          <summary>温度曲线{state.dataset === 'yudong' ? '（ERA5-Land 逐时，与时间轴联动）' : state.runSource === 'demo' ? '（与时间轴/选区联动）' : ''}</summary>
          {state.dataset === 'yudong' ? (
            <TempCurve />
          ) : state.runSource === 'demo' ? (
            <TempCurve />
          ) : (
            <p className="demo-note">
              当前为云端结果模式：温度序列/曲线来自<b>本地合成夹具</b>（WeatherSeries），与云端 Result 不同源，
              已隐藏以免误导。云端暂未返回温度序列（受控文件/曲线端点未实现），阀值与逐时温度待结果补齐后再展示。
            </p>
          )}
        </details>

        <details>
          <summary>阈值与缺失（不做风险分级）</summary>
          <dl className="kv">
            <dt>threshold_c</dt><dd>{result.metrics.threshold_c === null ? `null（${result.missing_reasons.threshold_c ?? ''}）` : result.metrics.threshold_c}</dd>
            <dt>threshold_source</dt><dd>{result.metrics.threshold_source ?? 'null'}</dd>
            <dt>t_min_c</dt><dd>{result.metrics.t_min_c === null ? `null（${result.missing_reasons.t_min_c ?? ''}）` : result.metrics.t_min_c}</dd>
            <dt>below_threshold_duration_s</dt><dd>{result.metrics.below_threshold_duration_s === null ? `null（${result.missing_reasons.below_threshold_duration_s ?? ''}）` : result.metrics.below_threshold_duration_s}</dd>
            <dt>missing_fraction</dt><dd>{result.metrics.missing_fraction === null ? 'null（未执行温度评估）' : result.metrics.missing_fraction}</dd>
            <dt>spatial_representativeness</dt><dd>{result.metrics.spatial_representativeness ?? 'null（未执行空间温度评估）'}</dd>
          </dl>
          <p className="warn">无有依据阈值：界面不显示“安全/零风险”，温度未知时刻显示未知。</p>
        </details>

        <details>
          <summary>排程核算与求解状态</summary>
          <dl className="kv">
            <dt>solver_status</dt><dd>{result.solver.solver_status}（已知四值之一；无证明不标 optimal）</dd>
            <dt>solver_version</dt><dd>{result.solver.solver_version ?? 'null（未运行求解器）'}</dd>
            <dt>objective_value</dt><dd>{result.solver.objective_value}（按时完成数）</dd>
            <dt>proof_reference</dt><dd>{result.solver.proof_reference ?? 'null'}</dd>
            <dt>blocked_edges</dt><dd>{scene.constraints.blocked_edges.length > 0 ? scene.constraints.blocked_edges.map((e) => `${e.from}–${e.to}（双向）`).join('、') : '无'}</dd>
            <dt>completed_tasks</dt><dd>{scene.constraints.completed_tasks.length > 0 ? scene.constraints.completed_tasks.join('、') : '无'}</dd>
          </dl>
          <h4>限制</h4>
          <ul>{result.solver.limitations.map((l) => <li key={l}>{l}</li>)}</ul>
          <h4>假设</h4>
          <ul>{result.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
          <h4>敏感性试验（另建 revision，不覆盖基线）</h4>
          {fixedSample ? (
            <p className="demo-note" role="status">固定样例，不支持改条件</p>
          ) : (
            <div className="export-row">
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  submit(
                    { departure_time: isoIn8(ms(scene.constraints.departure_time) + 10 * 60000) },
                    '敏感性试验：出发+10分',
                    'user_edit',
                    [],
                  )
                }
              >
                出发 +10 分
              </button>
              <button
                type="button"
                disabled={busy || scene.constraints.team_count >= 2}
                onClick={() => submit({ team_count: scene.constraints.team_count + 1 }, '敏感性试验：队伍+1', 'user_edit', [])}
              >
                队伍 +1
              </button>
            </div>
          )}
          <p className="demo-note">试验是人为扰动情景，不是置信区间；基线与旧版本保留在版本链。</p>
          <h4>质量</h4>
          <p>{result.quality.quality_status}：{result.quality.quality_note}</p>
        </details>

        <details>
          <summary>导出（与当前版本同源）</summary>
          <div className="export-row">
            <button type="button" onClick={() => exportWeatherCSV(scene, w)}>气象 CSV</button>
            <button type="button" onClick={() => exportFieldsGeoJSON(scene, result, state.fields)}>田块 GeoJSON</button>
            <button type="button" onClick={() => exportNotes(scene, result, run, w)}>计算说明 MD</button>
          </div>
          <p className="demo-note">文件名含 scene_id + revision；null 导出为空值并附原因，不用 0。前端即时生成，非受控 Artifact 文件。</p>
        </details>

        <details>
          <summary>演示控制</summary>
          <label className="fail-toggle">
            <input
              type="checkbox"
              checked={state.failNext}
              onChange={(e) => dispatch({ type: 'set_fail_next', on: e.target.checked })}
            />
            模拟下一次云端结果异常（验证 ajv 拒绝、旧结果保留、validation_error 提示）
          </label>
          <p className="demo-note">
            过期保护：连续提交两次请求，先发出的返回会被丢弃（状态条提示），不覆盖最新结果。
            本轮未实现：移动集合点、道路受阻、锁定已完成（接口已预留）。
          </p>
        </details>
      </div>
    </aside>
  );
}
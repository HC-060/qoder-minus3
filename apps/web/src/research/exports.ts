// 研究导出：CSV / GeoJSON / 计算说明。导出与显示同源（同一 scene_id + revision + run_id）。
// null 导出为空值并附原因列，不用 0 代替。前端即时生成，不属于契约 Artifact 受控文件。
import type { Scene, Result, Run, Field, WeatherSeries } from '../contracts/types';

function download(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function csvCell(v: string | number | null): string {
  if (v === null) return '';
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function exportWeatherCSV(scene: Scene, weather: WeatherSeries, runId: string) {
  const header = [
    'series_id', 'native_grid_id', 'valid_at', 'temperature_c', 'missing_reason',
    'dataset', 'dataset_version', 'method_version', 'issued_at', 'retrieved_at', 'data_kind', 'scene_id', 'revision', 'run_id',
  ];
  const rows = weather.temperatures.map((p) => [
    weather.series_id, weather.native_grid_id, p.valid_at, p.temperature_c, p.missing_reason ?? '',
    weather.dataset, weather.dataset_version, weather.method_version, weather.issued_at, weather.retrieved_at,
    weather.data_kind ?? '', scene.scene_id, scene.revision, runId,
  ]);
  const csv = [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\n');
  download(`${scene.scene_id}_r${scene.revision}_weather.csv`, csv, 'text/csv;charset=utf-8');
}

export function exportFieldsGeoJSON(scene: Scene, result: Result, fields: Field[]) {
  const fc = {
    type: 'FeatureCollection',
    features: fields.map((f) => {
      const task = result.preparation_tasks.find((t) => t.field_id === f.field_id);
      return {
        type: 'Feature',
        properties: {
          field_id: f.field_id,
          crop: f.crop,
          stage: f.stage,
          area_m2: f.area_m2,
          area_missing_reason: f.missing_reasons.area_m2 ?? null,
          data_kind: f.data_kind ?? null,
          quality_note: f.quality.quality_note,
          scene_id: scene.scene_id,
          revision: scene.revision,
          result_id: result.result_id,
          run_id: result.run_id,
          task_id: task?.task_id ?? null,
          task_status: task?.status ?? null,
          planned_start: task?.planned_start ?? null,
          planned_end: task?.planned_end ?? null,
          slack_s: task?.slack_s ?? null,
        },
        geometry: f.geometry,
      };
    }),
  };
  download(`${scene.scene_id}_r${scene.revision}_fields.geojson`, JSON.stringify(fc, null, 2), 'application/geo+json');
}

export function exportNotes(scene: Scene, result: Result, run: Run, weather: WeatherSeries | null) {
  const lines = [
    `# 计算说明`,
    ``,
    `- scene_id: ${scene.scene_id} / revision: ${scene.revision} / parent_revision: ${scene.parent_revision}`,
    `- run_id: ${run.run_id} / request_id: ${run.request_id} / operation: ${run.operation}`,
    `- result_id: ${result.result_id} / artifact_id: ${result.schedule.artifact_ref.artifact_id}`,
    `- 案例来源: ${run.execution_environment.runtime === 'b02-compute' ? '豫东历史回放，含演示排程' : '杭州合成案例'}`,
    `- 执行环境: ${run.execution_environment.runtime} ${run.execution_environment.version}`,
    `- Run 执行窗口: ${run.started_at} → ${run.ended_at}（规划执行窗口，不是作业时间）`,
    `- 契约: contracts/v0.1 r4.1；单位 °C / 秒 / 米 / m²；时间 ISO 8601 带时区`,
    ``,
    `## 约束（Scene.constraints）`,
    `- team_count: ${scene.constraints.team_count}`,
    `- departure_time: ${scene.constraints.departure_time}`,
    `- 场景时间窗: ${scene.time_window.start_at} → ${scene.time_window.end_at}`,
    `- depot: ${scene.constraints.depot.depot_id}`,
    `- task_durations_s: ${JSON.stringify(scene.constraints.task_durations_s)}`,
    `- task_deadlines: ${JSON.stringify(scene.constraints.task_deadlines)}`,
    `- travel_time_matrix_s: ${JSON.stringify(scene.constraints.travel_time_matrix_s)}`,
    `- blocked_edges: ${JSON.stringify(scene.constraints.blocked_edges)} / completed_tasks: ${JSON.stringify(scene.constraints.completed_tasks)}`,
    `- priority_rule: ${scene.constraints.priority_rule}`,
    ``,
    `## 假设`,
    ...scene.assumptions.map((a) => `- ${a}`),
    ...result.assumptions.map((a) => `- ${a}`),
    ``,
    `## 求解状态与限制`,
    `- solver_status: ${result.solver.solver_status}（无最优性证明，不标 optimal）`,
    `- objective_value: ${result.solver.objective_value}`,
    ...result.solver.limitations.map((l) => `- ${l}`),
    ``,
    `## 气象依据`,
    ...(weather ? [
      `- dataset: ${weather.dataset} ${weather.dataset_version} / method: ${weather.method_version}`,
      `- native_grid: ${weather.native_grid_id} @ ${weather.native_grid_resolution_m} m，位置 ${JSON.stringify(weather.native_grid_location.coordinates)}`,
      `- issued_at: ${weather.issued_at} / retrieved_at: ${weather.retrieved_at} / available_at: ${weather.available_at}`,
      `- 播放按逐小时样本显示。田块共用格点数据。`,
    ] : ['- 云端未附逐时气温。']),
    `- threshold_c: ${result.metrics.threshold_c} / threshold_source: ${result.metrics.threshold_source}`,
    ``,
    `## 缺失值（null + 原因，0 不代替缺失）`,
    ...Object.entries(result.missing_reasons).map(([k, v]) => `- ${k}: ${v}`),
    ``,
    `## 来源`,
    ...result.sources.map((s) => `- ${s.data_kind} / ${s.processing_type} / ${s.version} / ${s.retrieved_at}`),
  ];
  download(`${scene.scene_id}_r${scene.revision}_notes.md`, lines.join('\n'), 'text/markdown;charset=utf-8');
}

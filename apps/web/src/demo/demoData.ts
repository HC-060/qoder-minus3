// 演示数据组装：C 夹具为基线；field-b/c 几何为 A 本地演示合成（显式标注，待 C 统一样例）。
// 所有时间存储 ISO 8601 带时区；场景作业时间按 +08:00（Asia/Shanghai）解释。
import type { Scene, Field, Position, Artifact, Result, PreparationTask, Run } from '../contracts/types';
import { fixtureFieldA } from '../contracts/fixtures';

export const DEMO_CENTER: Position = [120.0, 30.0];
export const DEPOT_COORD: Position = [119.9915, 29.9915];
export const TIMELINE_START_MS = Date.parse('2026-11-25T17:00:00+08:00');
export const TIMELINE_END_MS = Date.parse('2026-11-25T21:00:00+08:00');
export const TIMELINE_STEP_MS = 5 * 60 * 1000;
export const DEMO_SCHEDULER_VERSION = 'demo-fixture-scheduler-0.1';

export const NODE_BY_FIELD: Record<string, string> = {
  'field-a': 'A',
  'field-b': 'B',
  'field-c': 'C',
};

const pad = (n: number) => String(n).padStart(2, '0');

export function ms(iso: string): number {
  return Date.parse(iso);
}

export function isoIn8(t: number): string {
  const d = new Date(t + 8 * 3600_000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}+08:00`;
}

export function hhmmIn8(t: number): string {
  const d = new Date(t + 8 * 3600_000);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

export function nowIsoLocal(): string {
  const d = new Date();
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const a = Math.abs(off);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}

function demoField(fieldId: string, ring: Position[]): Field {
  const sourceId = `a-local-demo-geometry-${fieldId}`;
  const retrieved = nowIsoLocal();
  return {
    field_id: fieldId,
    geometry: { type: 'Polygon', coordinates: [ring] },
    geometry_source: sourceId,
    area_m2: null,
    area_method: null,
    area_crs: null,
    sources: [
      {
        source_id: sourceId,
        data_kind: 'synthetic',
        processing_type: 'a_local_demo_geometry',
        version: '0.1.0',
        retrieved_at: retrieved,
      },
    ],
    quality: {
      quality_note:
        'A 本地演示几何：合成矩形，不是 C 夹具、经营边界或遥感推断边界；待 C 提供统一多田块样例后替换。未计算面积。',
    },
    crop: 'unknown',
    stage: 'unknown',
    missing_reasons: {
      area_m2: '本地演示几何未运行经确认的面积算法，也未记录 CRS；保留 null，不用 0。',
      area_method: '本地演示几何未运行经确认的面积算法；保留 null。',
      area_crs: '本地演示几何未记录面积计算 CRS；保留 null。',
    },
    data_kind: 'synthetic',
  };
}

export const demoFields: Field[] = [
  fixtureFieldA,
  demoField('field-b', [
    [119.992, 30.002],
    [119.998, 30.002],
    [119.998, 30.008],
    [119.992, 30.008],
    [119.992, 30.002],
  ]),
  demoField('field-c', [
    [120.002, 29.992],
    [120.008, 29.992],
    [120.008, 29.998],
    [120.002, 29.998],
    [120.002, 29.992],
  ]),
];

export function fieldCentroid(f: Field): Position {
  const ring = f.geometry.coordinates[0];
  const pts = ring.slice(0, -1);
  const lon = pts.reduce((s, p) => s + p[0], 0) / pts.length;
  const lat = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  return [lon, lat];
}

export interface ConstraintChanges {
  team_count?: number;
  departure_time?: string;
  completed_tasks?: string[];
  blocked_edges?: { from: string; to: string }[];
}

export function makeRevisionScene(
  base: Scene,
  changes: ConstraintChanges,
  priorityFieldIds: string[],
): Scene {
  const changedKeys = (Object.keys(changes) as (keyof ConstraintChanges)[]).filter(
    (k) => changes[k] !== undefined,
  );
  // 无实际约束变化（仅重新推演）时不递增 revision，保持与场景文件/服务端 result 的 revision 一致，
  // 避免实时计算返回的 result（同 revision）被 scene_mismatch 丢弃。
  if (changedKeys.length === 0 && priorityFieldIds.length === 0) {
    return { ...base, constraints: { ...base.constraints, ...changes } };
  }
  const revision = base.revision + 1;
  const sourceId = `user-input-r${revision}`;
  const constraints = { ...base.constraints, ...changes };
  const provenance = { ...base.constraints.constraint_provenance };
  for (const k of changedKeys) {
    provenance[k] = { source_id: sourceId, is_demo_assumption: false };
  }
  const describe: Record<string, string> = {
    team_count: '队伍数',
    departure_time: '出发时间',
    completed_tasks: '已完成锁定',
    blocked_edges: '道路受阻',
  };
  const assumptions = [
    ...base.assumptions,
    `r${revision}：用户经界面修改 ${changedKeys.map((k) => describe[k] ?? k).join('、')}（user_input，演示场景）。`,
  ];
  if (priorityFieldIds.length > 0) {
    assumptions.push(
      `r${revision}：用户优先田块 ${priorityFieldIds.join('、')}；演示中仅用于同分路线排序，不改变 max_on_time_tasks 目标。`,
    );
  }
  return {
    ...base,
    revision,
    parent_revision: base.revision,
    data_sources: [
      ...base.data_sources,
      {
        source_id: sourceId,
        data_kind: 'user_input',
        processing_type: 'ui_constraint_edit',
        version: '0.1.0',
        retrieved_at: nowIsoLocal(),
      },
    ],
    constraints,
    assumptions,
  };
}

export function buildDemoArtifact(run: Run, scene: Scene): Artifact {
  const artifactId = `demo-schedule-${scene.scene_id}-r${scene.revision}`;
  return {
    artifact_id: artifactId,
    purpose: 'preparation_schedule',
    format: 'application/json',
    controlled_read_url: `https://example.invalid/artifacts/${artifactId}`,
    byte_count: null,
    checksum: { algorithm: 'sha256', value: null },
    source_run_id: run.run_id,
    valid_until: isoIn8(Date.now() + 7 * 24 * 3600_000),
    missing_reasons: {
      byte_count: '本地演示未生成受控文件；研究导出由前端即时生成，不属于该 Artifact。',
      checksum_value: '本地演示未生成受控文件，无法计算校验摘要。',
    },
    data_kind: 'synthetic',
  };
}

export interface DemoResultInput {
  scene: Scene;
  run: Run;
  artifactId: string;
  tasks: PreparationTask[];
  onTimeCount: number;
  completedCount: number;
  routeSummary: string[];
  priorityFieldIds: string[];
}

export function buildDemoResult(input: DemoResultInput): Result {
  const { scene, run, artifactId, tasks, onTimeCount, completedCount, routeSummary } = input;
  const missingReasons: Record<string, string> = {
    temperature_variable: '本地演示仅排程算术，未执行温度评估。',
    elevation_m: '本地演示仅排程算术，未执行高度统计。',
    t_min_c: '本地演示仅排程算术，未执行温度评估。',
    threshold_c: '未提供有依据的阈值，不用 0 代替缺失；界面不做风险分级。',
    threshold_source: '阈值为 null，因此无阈值依据。',
    below_threshold_duration_s: '阈值与温度评估缺失，不计算积分。',
    missing_fraction: '未执行温度评估，不编造完整率。',
    spatial_representativeness: '未执行空间温度评估；三田块共用同一合成格点。',
    solver_version: '本地演示算术，未运行求解器。',
    proof_reference: '未获得求解器最优性证明，不标 optimal。',
  };
  for (const t of tasks) {
    if (t.status === 'unscheduled') {
      missingReasons[`${t.task_id}.planned_start`] = `${t.field_id} 未排程，未分配开始时间。`;
      missingReasons[`${t.task_id}.planned_end`] = `${t.field_id} 未排程，未分配结束时间。`;
      missingReasons[`${t.task_id}.slack_s`] = `${t.field_id} 未排程，无法计算余量；保留 null。`;
    }
  }
  const limitations = [
    `本地演示算术（${DEMO_SCHEDULER_VERSION}），未运行云端求解器，无最优性证明，不标 optimal。`,
    '任务时长与旅行时间来自 C 合成夹具（07 §7），不是农事常数或真实路网。',
    '演示约定：预计超截止的任务跳过不排程；同分取完成时刻总和最小，再按路线字典序。',
    ...routeSummary.map((r) => `演示路线：${r}`),
  ];
  if (input.priorityFieldIds.length > 0) {
    limitations.push(`用户优先田块 ${input.priorityFieldIds.join('、')} 仅用于同分排序。`);
  }
  return {
    result_id: `demo-result-${scene.scene_id}-r${scene.revision}`,
    run_id: run.run_id,
    input_summary: {
      request_id: run.request_id,
      scene_id: scene.scene_id,
      revision: scene.revision,
      operation: run.operation,
    },
    spatial_layers: [],
    curves: [],
    schedule: { artifact_ref: { artifact_id: artifactId } },
    preparation_tasks: tasks,
    metrics: {
      team_count: scene.constraints.team_count,
      completed_task_count: completedCount,
      on_time_task_count: onTimeCount,
      temperature_variable: null,
      elevation_m: null,
      t_min_c: null,
      threshold_c: null,
      threshold_source: null,
      below_threshold_duration_s: null,
      intervals: [],
      missing_fraction: null,
      spatial_representativeness: null,
    },
    quality: {
      quality_status: 'partial',
      quality_note: '本地演示：仅排程算术可核算；温度评估、空间层/曲线产物与受控文件缺失，按 null 保留。',
    },
    solver: {
      solver_status: 'feasible',
      solver_version: null,
      objective_value: onTimeCount,
      limitations,
      proof_reference: null,
    },
    assumptions: [
      'synthetic：当天无回仓要求，车辆/物资充足。',
      'synthetic：任务不可拆分，每队每次只能服务一个田块。',
      '目标为按时完成任务数量最大（max_on_time_tasks）。',
      '本地演示推算，非云端计算；数值可由 07 §7 矩阵独立复核。',
    ],
    sources: [
      {
        data_kind: 'synthetic',
        processing_type: 'local_demo_fixture_arithmetic',
        version: '0.1.0',
        retrieved_at: nowIsoLocal(),
      },
    ],
    missing_reasons: missingReasons,
    data_kind: 'synthetic',
  };
}
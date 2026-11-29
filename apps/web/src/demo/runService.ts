// 本地演示 Run 生命周期：queued→fetching→computing→validating→completed/failed。
// 这是浏览器内的演示程序，不是云端调用；validating 阶段真实运行 ajv 契约校验。
// Run 执行窗口使用真实本地时钟；作业时间只留在 Result.preparation_tasks。
import type { Scene, Result, Run, Artifact } from '../contracts/types';
import { checkObject } from '../contracts/fixtures';
import type { ContractCheck } from '../contracts/fixtures';
import { computeDemoSchedule } from './scheduler';
import { buildDemoResult, buildDemoArtifact, nowIsoLocal } from './demoData';

export interface DemoRunOptions {
  scene: Scene;
  baseResult: Result | null;
  priorityFieldIds: string[];
  requestId: string;
  runId: string;
  fail: boolean;
  onProgress: (run: Run) => void;
  onCompleted: (run: Run, result: Result, artifact: Artifact, checks: ContractCheck[]) => void;
  onFailed: (run: Run) => void;
}

export function makeQueuedRun(scene: Scene, requestId: string, runId: string, runtime = 'local_demo_browser'): Run {
  return {
    run_id: runId,
    request_id: requestId,
    scene_id: scene.scene_id,
    revision: scene.revision,
    operation: 'plan_preparation',
    status: 'queued',
    started_at: null,
    ended_at: null,
    execution_environment: { runtime, version: '0.1.0' },
    error: null,
    missing_reasons: {
      started_at: '演示任务尚未开始执行。',
      ended_at: '演示任务尚未结束。',
    },
    data_kind: 'synthetic',
  };
}

function baseRun(opts: DemoRunOptions): Run {
  return makeQueuedRun(opts.scene, opts.requestId, opts.runId);
}

export function startDemoRun(opts: DemoRunOptions): void {
  const run = baseRun(opts);
  opts.onProgress({ ...run });

  window.setTimeout(() => {
    run.status = 'fetching';
    run.started_at = nowIsoLocal();
    run.missing_reasons = { ended_at: '演示任务尚未结束。' };
    opts.onProgress({ ...run });
  }, 350);

  window.setTimeout(() => {
    run.status = 'computing';
    opts.onProgress({ ...run });
  }, 1050);

  window.setTimeout(() => {
    run.status = 'validating';
    opts.onProgress({ ...run });

    if (opts.fail) {
      run.status = 'failed';
      run.ended_at = nowIsoLocal();
      run.error = {
        code: 'DEMO_FAILURE',
        message: '演示开关触发的模拟失败（非云端错误）；旧结果保留，可重试。',
      };
      opts.onFailed({ ...run });
      return;
    }

    const schedule = computeDemoSchedule(opts.scene, opts.baseResult, opts.priorityFieldIds);
    const artifact = buildDemoArtifact(run, opts.scene);
    const result = buildDemoResult({
      scene: opts.scene,
      run,
      artifactId: artifact.artifact_id,
      tasks: schedule.tasks,
      onTimeCount: schedule.onTimeCount,
      completedCount: schedule.completedCount,
      routeSummary: schedule.routeSummary,
      priorityFieldIds: opts.priorityFieldIds,
    });
    run.status = 'completed';
    run.ended_at = nowIsoLocal();
    run.missing_reasons = undefined;

    const checks: ContractCheck[] = [
      checkObject('scene', opts.scene, `r${opts.scene.revision} Scene`),
      checkObject('result', result, `r${opts.scene.revision} Result`),
      checkObject('run', run, `r${opts.scene.revision} Run（completed）`),
      checkObject('artifact', artifact, `r${opts.scene.revision} Artifact`),
    ];
    const failed = checks.filter((c) => !c.ok);
    if (failed.length > 0) {
      run.status = 'failed';
      run.error = {
        code: 'CONTRACT_INVALID',
        message: `契约校验未通过：${failed.map((c) => `${c.name}: ${c.detail}`).join(' | ')}`,
      };
      opts.onFailed({ ...run });
      return;
    }
    opts.onCompleted({ ...run }, result, artifact, checks);
  }, 2050);
}
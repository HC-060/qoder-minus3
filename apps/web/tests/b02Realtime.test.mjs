import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import b02Input from '../../../data/catalog/b01/b02-yudong-input.json' with { type: 'json' };
import b02Result from '../../../data/catalog/b01/b02-yudong-result.json' with { type: 'json' };
import publicYudong from '../public/scenes/b01-yudong.json' with { type: 'json' };

let server;
let client;
let runService;
let datasets;
let statusBanner;
let fixtures;
let goalBar;
let taskPanel;
let controlRail;
let store;

class MemoryStorage {
  values = new Map();
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
}

before(async () => {
  globalThis.localStorage = new MemoryStorage();
  server = await createServer({
    root: process.cwd(),
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  });
  client = await server.ssrLoadModule('/src/gateway/client.ts');
  runService = await server.ssrLoadModule('/src/gateway/runService.ts');
  datasets = await server.ssrLoadModule('/src/demo/datasets.ts');
  statusBanner = await server.ssrLoadModule('/src/components/StatusBanner.tsx');
  fixtures = await server.ssrLoadModule('/src/contracts/fixtures.ts');
  goalBar = await server.ssrLoadModule('/src/interaction/GoalBar.tsx');
  taskPanel = await server.ssrLoadModule('/src/interaction/TaskPanel.tsx');
  controlRail = await server.ssrLoadModule('/src/interaction/ControlRail.tsx');
  store = await server.ssrLoadModule('/src/state/store.tsx');
});

after(async () => {
  await server?.close();
});

test('create_run carries the complete current Scene and priority fields', async () => {
  const previousFetch = globalThis.fetch;
  let sent;
  globalThis.fetch = async (_input, init = {}) => {
    sent = JSON.parse(String(init.body));
    return Response.json({ run_id: 'sess_frontend_test', status: 'queued' });
  };
  try {
    const scene = structuredClone(fixtures.fixtureScene);
    scene.assumptions.push('r2：用户优先田块 field-a、field-c；演示中仅用于同分路线排序。');
    await client.gatewayCreateRun(scene, 'request-full-scene', 'fixture');
    assert.equal(sent.scene.scene_id, scene.scene_id);
    assert.equal(sent.scene.revision, scene.revision);
    assert.equal(sent.scene.parent_revision, scene.parent_revision);
    assert.deepEqual(sent.scene.time_window, scene.time_window);
    assert.deepEqual(sent.scene.field_refs, scene.field_refs);
    assert.deepEqual(sent.scene.constraints, scene.constraints);
    assert.deepEqual(sent.scene.priority_field_ids, ['field-a', 'field-c']);
    assert.equal(sent.request_id, 'request-full-scene');
    assert.equal(sent.parameters.team_count, scene.constraints.team_count);
    assert.equal(sent.parameters.departure_time, scene.constraints.departure_time);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test('runService rejects a Result with a different request_id', async () => {
  const previousFetch = globalThis.fetch;
  const result = structuredClone(fixtures.fixtureResult);
  result.input_summary.request_id = 'other-request';
  let getCount = 0;
  globalThis.fetch = async (_input, init = {}) => {
    if ((init.method ?? 'GET') === 'POST') return Response.json({ run_id: 'sess_request_mismatch' });
    getCount += 1;
    return Response.json({
      run_id: 'sess_request_mismatch',
      status: 'completed',
      started_at: null,
      ended_at: null,
      missing_reasons: { started_at: 'missing', ended_at: 'missing' },
      result,
    });
  };
  let completed = false;
  let failureCode = '';
  try {
    await runService.startRemoteRun({
      scene: structuredClone(fixtures.fixtureScene),
      requestId: 'expected-request',
      signal: new AbortController().signal,
      pollIntervalMs: 0,
      timeoutMs: 1000,
      onProgress: () => {},
      onCompleted: () => { completed = true; },
      onMismatch: () => { completed = true; },
      onFailed: (run) => { failureCode = run.error?.code; },
    });
    assert.equal(getCount, 1, `expected one GET; failure=${failureCode}`);
    assert.equal(completed, false);
    assert.equal(failureCode, 'request_mismatch');
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test('scene/request mismatch never offers same-request retry', () => {
  assert.equal(statusBanner.failActionForCode('scene_mismatch').retry, false);
  assert.equal(statusBanner.failActionForCode('request_mismatch').retry, false);
});

test('static B02 Result is rejected when the Scene fingerprint differs', async () => {
  const sampleScene = structuredClone(b02Input.scene);
  const sampleResult = structuredClone(b02Result);
  assert.equal(datasets.b02ResultMatchesScene(sampleResult, sampleScene), true);
  sampleScene.constraints.departure_time = '2024-01-22T18:30:00+08:00';
  assert.equal(datasets.b02ResultMatchesScene(sampleResult, sampleScene), false);

  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.endsWith('/scenes/b01-yudong.json')) {
      return Response.json({
        ...publicYudong,
        scene: sampleScene,
      });
    }
    if (url.endsWith('/scenes/b02-yudong-result.json')) return Response.json(sampleResult);
    return Response.json({}, { status: 404 });
  };
  try {
    await assert.rejects(() => datasets.loadDataset('yudong'), /豫东场景、田块或排程版本不一致/);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test('public Yudong r1 time window matches the fixed B02 input', () => {
  assert.equal(publicYudong.scene.revision, 1);
  assert.equal(publicYudong.scene.constraints.departure_time, b02Input.scene.constraints.departure_time);
  assert.deepEqual(publicYudong.scene.time_window, b02Input.scene.time_window);
  assert.equal(publicYudong.scene.constraints.departure_time, '2024-01-22T18:00:00+08:00');
  assert.equal(publicYudong.scene.time_window.end_at, '2024-01-23T00:00:00Z');
  assert.equal(datasets.b02ResultMatchesScene(b02Result, publicYudong.scene), true);
});

function fixedSampleStoreValue() {
  const scene = structuredClone(b02Input.scene);
  const result = structuredClone(b02Result);
  return {
    state: {
      dataset: 'yudong',
      presentation: {
        depot: publicYudong.presentation.depot_coordinates,
        fieldNodes: publicYudong.presentation.field_nodes,
      },
      activeRequest: null,
      pendingDataset: null,
      selectedFieldIds: [],
      timeMs: Date.parse('2024-01-22T18:00:00+08:00'),
      runSource: 'demo',
      showLabels: true,
      showRoutes: true,
      showGrid: true,
      veil: 0,
      speed: 1,
      history: [],
      currentIndex: 0,
      compareBaseIndex: null,
    },
    current: { scene, result, run: {}, artifact: {}, label: 'fixed', origin: 'fixture', checks: [] },
    compareBase: null,
    dispatch: () => {},
    submit: () => {},
    retry: () => {},
    switchDataset: () => {},
    fixedSample: true,
  };
}

test('Yudong fixed-sample UI hides submission and shows the loaded B02 Result', () => {
  const value = fixedSampleStoreValue();
  const render = (element) => renderToStaticMarkup(
    React.createElement(store.StoreContext.Provider, { value }, element),
  );
  const goal = render(React.createElement(goalBar.GoalBar, { source: 'demo' }));
  assert.equal(goal.includes('提交计算'), false);
  assert.equal(goal.includes('豫东固定样例'), true);
  const rail = render(React.createElement(controlRail.ControlRail, {
    basemap: 'map', frontOpen: false, onBasemapChange: () => {}, onToggleFront: () => {},
    onOpenScenes: () => {}, onOpenGuide: () => {},
  }));
  assert.equal(rail.includes('重算'), false);
  const panel = render(React.createElement(taskPanel.TaskPanel, { source: 'demo' }));
  assert.ok(b02Result.preparation_tasks.every((task) => panel.includes(task.field_id)));
  assert.match(panel, /预计按时 2\/3 块/);
  assert.equal(panel.includes('>锁定<'), false);
});

test('B02 failure keeps the existing history and Result', () => {
  const entry = {
    scene: structuredClone(b02Input.scene),
    result: structuredClone(b02Result),
    run: structuredClone(b02Result),
    artifact: {},
    label: 'fixed',
    origin: 'fixture',
    checks: [],
    dataset: 'yudong',
  };
  const initial = {
    ...fixedSampleStoreValue().state,
    history: [entry],
    currentIndex: 0,
    activeRequest: {
      requestId: 'fixed-request',
      runId: 'fixed-run',
      baseIndex: 0,
      scene: entry.scene,
      priorityFieldIds: [],
      label: 'fixed',
      origin: 'user_edit',
    },
  };
  const next = store.demoReducer(initial, {
    type: 'run_failed',
    run: { request_id: 'fixed-request', status: 'failed', error: { code: 'b02_execution_failed' } },
    requestId: 'fixed-request',
  });
  assert.equal(next.history, initial.history);
  assert.equal(next.currentIndex, 0);
  assert.equal(next.activeRequest, null);
});

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer } from 'vite';

let server;
let mapUtils;
let store;
let fixtures;
let ErrorBoundary;
let demoData;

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
  mapUtils = await server.ssrLoadModule('/src/map/mapUtils.ts');
  store = await server.ssrLoadModule('/src/state/store.tsx');
  fixtures = await server.ssrLoadModule('/src/contracts/fixtures.ts');
  demoData = await server.ssrLoadModule('/src/demo/demoData.ts');
  ErrorBoundary = await server.ssrLoadModule('/src/components/ErrorBoundary.tsx');
});

after(async () => {
  await server?.close();
});

function fixtureEntry() {
  return {
    scene: structuredClone(fixtures.fixtureScene),
    result: structuredClone(fixtures.fixtureResult),
    run: structuredClone(fixtures.fixtureRun),
    artifact: structuredClone(fixtures.fixtureArtifact),
    label: 'fixture',
    origin: 'fixture',
    checks: structuredClone(fixtures.baselineReport),
  };
}

function yudongEntry() {
  const entry = fixtureEntry();
  entry.scene.scene_id = 'b02-yudong-replay-20240122';
  entry.scene.field_refs = [{ field_id: 'ftw-test-a' }];
  entry.result.preparation_tasks = [{
    task_id: 'task-a',
    field_id: 'ftw-test-a',
    team_id: 'team-1',
    planned_start: '2024-01-22T18:00:00+08:00',
    planned_end: '2024-01-22T18:30:00+08:00',
    deadline: '2024-01-22T19:00:00+08:00',
    slack_s: 1800,
    status: 'scheduled',
    reason: 'synthetic test',
  }];
  return entry;
}

test('mapUtils skips preparation tasks whose field is absent', () => {
  const result = structuredClone(fixtures.fixtureResult);
  result.preparation_tasks.push({
    task_id: 'missing-field-task',
    field_id: 'missing-field',
    team_id: 'team-1',
    planned_start: '2026-11-25T17:30:00+08:00',
    planned_end: '2026-11-25T18:00:00+08:00',
    deadline: '2026-11-25T19:00:00+08:00',
    slack_s: 3600,
    status: 'scheduled',
    reason: 'synthetic missing-field regression',
  });
  const positions = mapUtils.teamPositions(
    result,
    demoData.demoFields,
    fixtures.fixtureScene,
    demoData.DEPOT_COORD,
    Date.parse('2026-11-25T18:00:00+08:00'),
  );
  assert.equal(positions.length, 1);
  assert.equal(positions[0].teamId, 'team-1');
});

test('dataset inference and field compatibility are explicit', () => {
  assert.equal(store.inferSnapshotDataset(fixtureEntry()), 'demo');
  assert.equal(store.inferSnapshotDataset(yudongEntry()), 'yudong');
  assert.equal(store.isSnapshotCompatible(fixtureEntry(), demoData.demoFields), true);
  assert.equal(store.isSnapshotCompatible(yudongEntry(), demoData.demoFields), false);
  const yudongFields = demoData.demoFields.map((field, index) => ({
    ...field,
    field_id: index === 0 ? 'ftw-test-a' : `ftw-test-${index}`,
  }));
  assert.equal(store.isSnapshotCompatible(yudongEntry(), yudongFields), true);
});

test('persisted session restores the matching dataset before history', () => {
  const entry = yudongEntry();
  const fields = demoData.demoFields.map((field, index) => ({
    ...field,
    field_id: index === 0 ? 'ftw-test-a' : `ftw-test-${index}`,
  }));
  const scene = structuredClone(fixtures.fixtureScene);
  scene.scene_id = entry.scene.scene_id;
  scene.field_refs = entry.scene.field_refs;
  const loaded = {
    scene,
    fields,
    weather: structuredClone(fixtures.fixtureWeather),
    terrain: null,
    presentation: { depot: null, fieldNodes: {} },
    base: {
      result: structuredClone(fixtures.fixtureResult),
      run: structuredClone(fixtures.fixtureRun),
      artifact: structuredClone(fixtures.fixtureArtifact),
      checks: structuredClone(fixtures.baselineReport),
      label: 'test',
    },
  };
  const persisted = store.parsePersistedSession(JSON.stringify({
    history: [entry],
    currentIndex: 0,
    savedScenes: [],
  }));
  assert.ok(persisted);
  assert.equal(store.resolvePersistedDataset(persisted), 'yudong');
  const base = {
    ...fixtureEntry(),
    fields: demoData.demoFields,
    weather: structuredClone(fixtures.fixtureWeather),
    history: [fixtureEntry()],
    currentIndex: 0,
    selectedFieldIds: [],
    timeMs: 0,
    playing: false,
    drawerOpen: false,
    boxSelectMode: false,
    compareBaseIndex: null,
    activeRun: null,
    activeRequest: null,
    lastFailed: null,
    staleNotice: null,
    failNext: false,
    flyToDemoNonce: 0,
    flyNationalNonce: 0,
    speed: 1,
    veil: 0,
    showLabels: true,
    showRoutes: true,
    showGrid: true,
    savedScenes: [],
    guideOpen: false,
    runSource: 'demo',
    gatewayAck: null,
    dataset: 'demo',
    terrain: null,
    fitBounds: null,
    fitNonce: 0,
    loadError: null,
  };
  const restored = store.buildRestoredState(base, 'yudong', loaded, persisted);
  assert.ok(restored);
  assert.equal(restored.dataset, 'yudong');
  assert.equal(restored.history[0].scene.scene_id, 'b02-yudong-replay-20240122');
  assert.equal(store.buildRestoredState(base, 'demo', loaded, persisted), null);
});

test('ErrorBoundary exposes a recoverable error state', () => {
  const state = ErrorBoundary.ErrorBoundary.getDerivedStateFromError(new TypeError('synthetic'));
  assert.equal(state.error.message, 'synthetic');
});

test('map initialization converts WebGL failures into a visible fallback', () => {
  const failed = mapUtils.tryInitializeMap(() => { throw new Error('WebGL disabled'); });
  assert.equal(failed.map, null);
  assert.match(failed.error, /WebGL 不可用/);
  const fakeMap = {};
  const succeeded = mapUtils.tryInitializeMap(() => fakeMap);
  assert.equal(succeeded.map, fakeMap);
  assert.equal(succeeded.error, null);
});

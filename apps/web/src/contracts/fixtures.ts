// 直接消费 contracts/v0.1 的 schema 与 C 提供的 synthetic 样例，不另建接口。
// 加载时用 ajv（draft 2020-12）做真实结构校验；结果在研究抽屉展示。
import Ajv2020 from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import type { ValidateFunction } from 'ajv';
import sceneSchema from '../../../../contracts/v0.1/schemas/scene.schema.json';
import fieldSchema from '../../../../contracts/v0.1/schemas/field.schema.json';
import weatherSchema from '../../../../contracts/v0.1/schemas/weather-series.schema.json';
import runSchema from '../../../../contracts/v0.1/schemas/run.schema.json';
import resultSchema from '../../../../contracts/v0.1/schemas/result.schema.json';
import artifactSchema from '../../../../contracts/v0.1/schemas/artifact.schema.json';
import sceneSample from '../../../../contracts/v0.1/samples/synthetic/scene.json';
import fieldSample from '../../../../contracts/v0.1/samples/synthetic/field.json';
import weatherSample from '../../../../contracts/v0.1/samples/synthetic/weather-series.json';
import resultSample from '../../../../contracts/v0.1/samples/synthetic/result.json';
import runSample from '../../../../contracts/v0.1/samples/synthetic/run.json';
import artifactSample from '../../../../contracts/v0.1/samples/synthetic/artifact.json';
import type { Scene, Field, WeatherSeries, Run, Result, Artifact } from './types';

export type ObjectKind = 'scene' | 'field' | 'weather-series' | 'run' | 'result' | 'artifact';

export interface ContractCheck {
  name: string;
  ok: boolean;
  detail: string;
}

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);

const validators: Record<ObjectKind, ValidateFunction> = {
  scene: ajv.compile(sceneSchema),
  field: ajv.compile(fieldSchema),
  'weather-series': ajv.compile(weatherSchema),
  run: ajv.compile(runSchema),
  result: ajv.compile(resultSchema),
  artifact: ajv.compile(artifactSchema),
};

export function checkObject(kind: ObjectKind, obj: unknown, name?: string): ContractCheck {
  const validate = validators[kind];
  const ok = validate(obj);
  const detail = ok
    ? '通过 contracts/v0.1 schema'
    : (validate.errors ?? [])
        .map((e) => `${e.instancePath || '/'} ${e.message ?? ''}`)
        .join('; ');
  return { name: name ?? kind, ok, detail };
}

export const fixtureScene = sceneSample as unknown as Scene;
export const fixtureFieldA = fieldSample as unknown as Field;
export const fixtureWeather = weatherSample as unknown as WeatherSeries;
export const fixtureResult = resultSample as unknown as Result;
export const fixtureRun = runSample as unknown as Run;
export const fixtureArtifact = artifactSample as unknown as Artifact;

export const baselineReport: ContractCheck[] = [
  { name: 'schema 编译（6 个，draft 2020-12）', ok: true, detail: 'ajv 8 编译 contracts/v0.1/schemas 全部成功' },
  checkObject('scene', fixtureScene, 'C 样例 scene.json'),
  checkObject('field', fixtureFieldA, 'C 样例 field.json（field-a）'),
  checkObject('weather-series', fixtureWeather, 'C 样例 weather-series.json'),
  checkObject('run', fixtureRun, 'C 样例 run.json'),
  checkObject('result', fixtureResult, 'C 样例 result.json'),
  checkObject('artifact', fixtureArtifact, 'C 样例 artifact.json'),
];
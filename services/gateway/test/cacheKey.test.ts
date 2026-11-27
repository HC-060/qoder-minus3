import { describe, expect, it } from 'vitest';
import {
  createCacheKey,
  createDataVersion,
  type CacheKeyInput,
} from '../src/core/cacheKey';
import type { JsonValue } from '../src/core/canonical';
import { sha256Hex } from '../src/core/sha256';

// All coordinates, versions, fields and identifiers in this file are synthetic fixtures.
const syntheticAoi: JsonValue = {
  type: 'Polygon',
  coordinates: [[[110, 30], [111, 30], [111, 31], [110, 30]]],
};

const syntheticFields: JsonValue[] = [
  { field_id: 'synthetic-field-001', crop: 'unknown', stage: 'unknown' },
  { field_id: 'synthetic-field-002', crop: 'unknown', stage: 'unknown' },
];

const baseInput: CacheKeyInput = {
  sceneId: 'synthetic-scene-001',
  revision: 1,
  aoi: syntheticAoi,
  dataVersions: [
    'model:qmodel_38max@v1',
    'method:temp-decay@v0.1',
    'source:synthetic-weather-v2',
  ],
  fields: syntheticFields,
};

describe('cacheKey', () => {
  it('正常：组合场景、修订、AOI、带标签版本与 Field 摘要', () => {
    const key = createCacheKey(baseInput);

    expect(key).toContain('v1:synthetic-scene-001:1:');
    expect(key).toMatch(/:aoi-[0-9a-f]{16}:data-[0-9a-f]{8}$/);
  });

  it('必需维度：同时提供 model: 与 method: 时正常生成键', () => {
    expect(
      createCacheKey({
        ...baseInput,
        dataVersions: ['model:qmodel_38max@v1', 'method:temp-decay@v0.1'],
      }),
    ).toMatch(/:data-[0-9a-f]{8}$/);
  });

  it('必需维度：只给 dataset: 缺少 model: 时拒绝', () => {
    expect(() =>
      createCacheKey({
        ...baseInput,
        dataVersions: ['dataset:weather-v1', 'method:temp-decay@v0.1'],
      }),
    ).toThrow(/model:/);
  });

  it('必需维度：只给 model: 缺少 method: 时拒绝', () => {
    expect(() =>
      createCacheKey({
        ...baseInput,
        dataVersions: ['model:qmodel_38max@v1', 'source:weather-v1'],
      }),
    ).toThrow(/method:/);
  });

  it('数据版本：标签版本排序拼接后取 SHA-256 前 8 位', () => {
    // Expected value independently calculated with Python hashlib.
    expect(createDataVersion(['source:weather-v2', 'source:field-v1'])).toBe('0da5bc2d');
  });

  it('数据版本：来源顺序不影响结果且不修改输入数组', () => {
    const versions = ['source:weather-v2', 'source:field-v1'];
    const originalOrder = [...versions];

    expect(createDataVersion(versions)).toBe(createDataVersion([...versions].reverse()));
    expect(versions).toEqual(originalOrder);
  });

  it('数据版本：长度前缀避免不同来源列表拼接歧义', () => {
    expect(createDataVersion(['source:a', 'source:bc'])).not.toBe(
      createDataVersion(['source:ab', 'source:c']),
    );
    expect(
      createDataVersion(['source:field-v1', 'source:field-v1']),
    ).not.toBe(createDataVersion(['source:field-v1']));
  });

  it('版本标签：拒绝没有 label:value 格式的版本字符串', () => {
    expect(() => createDataVersion(['qmodel_38max@v1'])).toThrow(TypeError);
    expect(() => createDataVersion(['model:'])).toThrow(TypeError);
  });

  it('SHA-256：匹配空串、abc 与双块消息的独立已知向量', () => {
    expect(sha256Hex('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );
  });

  it('边界：AOI 对象键顺序不同但语义相同', () => {
    const reordered: JsonValue = {
      coordinates: [[[110, 30], [111, 30], [111, 31], [110, 30]]],
      type: 'Polygon',
    };

    expect(createCacheKey({ ...baseInput, aoi: reordered })).toBe(
      createCacheKey(baseInput),
    );
  });

  it('等价超限边界：revision 低于契约最小值时拒绝', () => {
    expect(createCacheKey({ ...baseInput, revision: 1 })).toContain(':1:');
    expect(() => createCacheKey({ ...baseInput, revision: 0 })).toThrow(TypeError);
    expect(() => createCacheKey({ ...baseInput, revision: 1.5 })).toThrow(TypeError);
  });

  it('任一缓存维度变化都生成不同键', () => {
    const original = createCacheKey(baseInput);
    const variants: CacheKeyInput[] = [
      { ...baseInput, sceneId: 'synthetic-scene-002' },
      { ...baseInput, revision: 2 },
      {
        ...baseInput,
        aoi: {
          type: 'Polygon',
          coordinates: [[[110, 30], [112, 30], [111, 31], [110, 30]]],
        },
      },
      {
        ...baseInput,
        dataVersions: [
          'model:qmodel_38max@v2',
          'method:temp-decay@v0.1',
          'source:synthetic-weather-v2',
        ],
      },
    ];

    for (const variant of variants) {
      expect(createCacheKey(variant)).not.toBe(original);
    }
  });

  it('Field 变更：同一 Scene 只改一个 Field，缓存键必须不同', () => {
    const changedFields: JsonValue[] = [
      { field_id: 'synthetic-field-001', crop: 'synthetic-crop-b', stage: 'unknown' },
      syntheticFields[1]!,
    ];

    expect(createCacheKey({ ...baseInput, fields: changedFields })).not.toBe(
      createCacheKey(baseInput),
    );
  });

  it('Field 集合：数组顺序不影响键', () => {
    expect(createCacheKey({ ...baseInput, fields: [...syntheticFields].reverse() })).toBe(
      createCacheKey(baseInput),
    );
  });

  it('模型标签：模型版本不同，缓存键必须不同', () => {
    const original = createCacheKey(baseInput);
    const changed = createCacheKey({
      ...baseInput,
      dataVersions: [
        'model:qmodel_38max@v2',
        'method:temp-decay@v0.1',
        'source:synthetic-weather-v2',
      ],
    });

    expect(changed).not.toBe(original);
  });

  it('维度标签：model 与 method 的版本值互换也生成不同键', () => {
    expect(
      createCacheKey({
        ...baseInput,
        dataVersions: ['model:v1', 'method:v2'],
      }),
    ).not.toBe(
      createCacheKey({
        ...baseInput,
        dataVersions: ['model:v2', 'method:v1'],
      }),
    );
  });

  it('重复：相同输入重复调用结果稳定', () => {
    expect(createCacheKey(baseInput)).toBe(createCacheKey(baseInput));
  });

  it('缺失边界：null 不会被当作 0 参与哈希', () => {
    const withNull = createCacheKey({ ...baseInput, aoi: { value: null } });
    const withZero = createCacheKey({ ...baseInput, aoi: { value: 0 } });

    expect(withNull).not.toBe(withZero);
  });

  it('缺失边界：没有版本、Field 标识缺失或重复时拒绝猜测', () => {
    expect(() => createDataVersion([])).toThrow(TypeError);
    expect(() => createCacheKey({ ...baseInput, dataVersions: [] })).toThrow(TypeError);
    expect(() =>
      createCacheKey({ ...baseInput, fields: [{ crop: 'unknown' }] }),
    ).toThrow(TypeError);
    expect(() =>
      createCacheKey({
        ...baseInput,
        fields: [syntheticFields[0]!, syntheticFields[0]!],
      }),
    ).toThrow(TypeError);
  });

  it('非法边界：循环、undefined 与稀疏数组不被静默规范化', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;

    expect(() =>
      createCacheKey({ ...baseInput, aoi: cyclic as unknown as JsonValue }),
    ).toThrow(TypeError);
    expect(() =>
      createCacheKey({
        ...baseInput,
        aoi: { value: undefined } as unknown as JsonValue,
      }),
    ).toThrow(TypeError);
    expect(() =>
      createCacheKey({ ...baseInput, aoi: new Array<JsonValue>(1) }),
    ).toThrow(TypeError);
  });
});

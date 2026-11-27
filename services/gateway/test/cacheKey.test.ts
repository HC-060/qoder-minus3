import { describe, expect, it } from 'vitest';
import {
  createCacheKey,
  createDataVersion,
  type CacheKeyInput,
} from '../src/core/cacheKey';
import type { JsonValue } from '../src/core/canonical';
import { sha256Hex } from '../src/core/sha256';

// All coordinates, versions and identifiers in this file are synthetic fixtures.
const syntheticAoi: JsonValue = {
  type: 'Polygon',
  coordinates: [[[110, 30], [111, 30], [111, 31], [110, 30]]],
};

const baseInput: CacheKeyInput = {
  sceneId: 'synthetic-scene-001',
  revision: 1,
  aoi: syntheticAoi,
  dataVersions: ['synthetic-weather-v2', 'synthetic-field-v1'],
};

describe('cacheKey', () => {
  it('正常：组合场景、修订、AOI 哈希与 8 位数据版本', () => {
    const key = createCacheKey(baseInput);

    expect(key).toContain('v1:synthetic-scene-001:1:');
    expect(key).toMatch(/:aoi-[0-9a-f]{16}:data-[0-9a-f]{8}$/);
    expect(key).toContain(`data-${createDataVersion(baseInput.dataVersions)}`);
  });

  it('数据版本：排序拼接后取 SHA-256 前 8 位', () => {
    // Expected value independently calculated with Python hashlib.
    expect(createDataVersion(['weather-v2', 'field-v1'])).toBe('e8fe8fef');
  });

  it('数据版本：来源顺序不影响结果且不修改输入数组', () => {
    const versions = ['weather-v2', 'field-v1'];
    const originalOrder = [...versions];

    expect(createDataVersion(versions)).toBe(createDataVersion([...versions].reverse()));
    expect(versions).toEqual(originalOrder);
  });

  it('数据版本：长度前缀避免不同来源列表拼接歧义', () => {
    expect(createDataVersion(['a', 'bc'])).not.toBe(createDataVersion(['ab', 'c']));
    expect(createDataVersion(['field-v1', 'field-v1'])).not.toBe(
      createDataVersion(['field-v1']),
    );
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
      { ...baseInput, dataVersions: ['synthetic-weather-v3', 'synthetic-field-v1'] },
    ];

    for (const variant of variants) {
      expect(createCacheKey(variant)).not.toBe(original);
    }
  });

  it('重复：相同输入重复调用结果稳定', () => {
    expect(createCacheKey(baseInput)).toBe(createCacheKey(baseInput));
  });

  it('缺失边界：null 不会被当作 0 参与哈希', () => {
    const withNull = createCacheKey({ ...baseInput, aoi: { value: null } });
    const withZero = createCacheKey({ ...baseInput, aoi: { value: 0 } });

    expect(withNull).not.toBe(withZero);
  });

  it('缺失边界：没有来源版本或版本为空时拒绝猜测', () => {
    expect(() => createDataVersion([])).toThrow(TypeError);
    expect(() => createDataVersion([''])).toThrow(TypeError);
    expect(() => createCacheKey({ ...baseInput, dataVersions: [] })).toThrow(TypeError);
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

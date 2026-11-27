import { describe, expect, it } from 'vitest';
import { createCacheKey, type CacheKeyInput } from '../src/core/cacheKey';
import type { JsonValue } from '../src/core/canonical';

// All coordinates and identifiers in this file are synthetic test fixtures.
const syntheticAoi: JsonValue = {
  type: 'Polygon',
  coordinates: [[[110, 30], [111, 30], [111, 31], [110, 30]]],
};

const baseInput: CacheKeyInput = {
  sceneId: 'synthetic-scene-001',
  revision: 1,
  aoi: syntheticAoi,
  dataVersion: 'synthetic-weather-v1',
};

describe('cacheKey', () => {
  it('正常：组合场景、修订、AOI 哈希与数据版本', () => {
    const key = createCacheKey(baseInput);

    expect(key).toContain('v1:synthetic-scene-001:1:');
    expect(key).toMatch(/:aoi-[0-9a-f]{16}:data-synthetic-weather-v1$/);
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
      { ...baseInput, aoi: { type: 'Polygon', coordinates: [[[110, 30], [112, 30], [111, 31], [110, 30]]] } },
      { ...baseInput, dataVersion: 'synthetic-weather-v2' },
    ];

    for (const variant of variants) {
      expect(createCacheKey(variant)).not.toBe(original);
    }
  });

  it('重复：相同输入重复调用结果稳定', () => {
    const first = createCacheKey(baseInput);
    const second = createCacheKey(baseInput);

    expect(second).toBe(first);
  });

  it('缺失边界：null 不会被当作 0 参与哈希', () => {
    const withNull = createCacheKey({ ...baseInput, aoi: { value: null } });
    const withZero = createCacheKey({ ...baseInput, aoi: { value: 0 } });

    expect(withNull).not.toBe(withZero);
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

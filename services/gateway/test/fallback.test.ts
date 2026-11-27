import { describe, expect, it } from 'vitest';
import { chooseFallback } from '../src/core/fallback';

describe('fallback', () => {
  it('正常：真实计算可用时优先真实计算', () => {
    expect(
      chooseFallback({
        computationAvailable: true,
        computationUnavailableReason: null,
        presetAvailable: true,
      }),
    ).toEqual({
      choice: 'real_computation',
      label: '真实计算',
      reason: '真实计算可用，优先使用真实计算',
      presetDataKind: null,
    });
  });

  it('边界：真实计算不可用时回退到明确标记的 synthetic 预置数据', () => {
    expect(
      chooseFallback({
        computationAvailable: false,
        computationUnavailableReason: 'synthetic 场景中的计算依赖不可用',
        presetAvailable: true,
      }),
    ).toEqual({
      choice: 'preset_data',
      label: '预置数据',
      reason: 'synthetic 场景中的计算依赖不可用',
      presetDataKind: 'synthetic',
    });
  });

  it('超限等价边界：真实计算与预置数据均不可用时明确失败', () => {
    expect(() =>
      chooseFallback({
        computationAvailable: false,
        computationUnavailableReason: 'synthetic 场景中的计算依赖不可用',
        presetAvailable: false,
      }),
    ).toThrow('没有可用回退');
  });

  it('重复：相同可用性与理由得到相同决策', () => {
    const input = {
      computationAvailable: false,
      computationUnavailableReason: 'synthetic 场景中的计算依赖不可用',
      presetAvailable: true,
    };

    expect(chooseFallback(input)).toEqual(chooseFallback(input));
  });

  it('缺失边界：真实计算不可用但理由为 null 时拒绝猜测', () => {
    expect(() =>
      chooseFallback({
        computationAvailable: false,
        computationUnavailableReason: null,
        presetAvailable: true,
      }),
    ).toThrow(TypeError);
  });
});

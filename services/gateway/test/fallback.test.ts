import { describe, expect, it } from 'vitest';
import { chooseFallback, type DataKind } from '../src/core/fallback';

const unavailableReason = 'synthetic 场景中的计算依赖不可用';

describe('fallback', () => {
  it('正常：真实计算可用时优先真实计算', () => {
    expect(
      chooseFallback({
        computationAvailable: true,
        computationUnavailableReason: null,
        presetItems: [{ data_kind: 'observation', value: { cached: true } }],
      }),
    ).toEqual({
      choice: 'real_computation',
      label: '真实计算',
      reason: '真实计算可用，优先使用真实计算',
      presetItems: null,
    });
  });

  it('边界：真正合成的预置项保持 synthetic', () => {
    const decision = chooseFallback({
      computationAvailable: false,
      computationUnavailableReason: unavailableReason,
      presetItems: [{ data_kind: 'synthetic', value: { fixture: 'synthetic-001' } }],
    });

    expect(decision).toMatchObject({
      choice: 'preset_data',
      label: '预置数据',
      presetItems: [{ data_kind: 'synthetic' }],
    });
  });

  it('真实来源：缓存的真实观测结果不得被标记为 synthetic', () => {
    const decision = chooseFallback({
      computationAvailable: false,
      computationUnavailableReason: unavailableReason,
      presetItems: [
        { data_kind: 'observation', value: { resultId: 'cached-observation-001' } },
      ],
    });

    expect(decision.choice).toBe('preset_data');
    if (decision.choice === 'preset_data') {
      expect(decision.presetItems[0]?.data_kind).toBe('observation');
      expect(decision.presetItems[0]?.data_kind).not.toBe('synthetic');
    }
  });

  it('混合来源：每个预置项分别保留自己的 data_kind', () => {
    const decision = chooseFallback({
      computationAvailable: false,
      computationUnavailableReason: unavailableReason,
      presetItems: [
        { data_kind: 'forecast', value: { seriesId: 'forecast-001' } },
        { data_kind: 'reanalysis', value: { seriesId: 'reanalysis-001' } },
        { data_kind: 'synthetic', value: { fixture: 'synthetic-002' } },
      ],
    });

    expect(decision.choice).toBe('preset_data');
    if (decision.choice === 'preset_data') {
      expect(decision.presetItems.map((item) => item.data_kind)).toEqual([
        'forecast',
        'reanalysis',
        'synthetic',
      ]);
    }
  });

  it('超限等价边界：真实计算与预置数据均不可用时明确失败', () => {
    expect(() =>
      chooseFallback({
        computationAvailable: false,
        computationUnavailableReason: unavailableReason,
        presetItems: [],
      }),
    ).toThrow('没有可用回退');
  });

  it('重复：相同可用性、理由与预置项得到相同决策', () => {
    const input = {
      computationAvailable: false,
      computationUnavailableReason: unavailableReason,
      presetItems: [{ data_kind: 'forecast' as const, value: { seriesId: 'forecast-001' } }],
    };

    expect(chooseFallback(input)).toEqual(chooseFallback(input));
  });

  it('缺失边界：真实计算不可用但理由为 null 时拒绝猜测', () => {
    expect(() =>
      chooseFallback({
        computationAvailable: false,
        computationUnavailableReason: null,
        presetItems: [{ data_kind: 'observation', value: null }],
      }),
    ).toThrow(TypeError);
  });

  it('契约边界：拒绝缺失或超出六值枚举的 data_kind', () => {
    expect(() =>
      chooseFallback({
        computationAvailable: false,
        computationUnavailableReason: unavailableReason,
        presetItems: [{ data_kind: 'cached', value: null } as unknown as {
          data_kind: DataKind;
          value: unknown;
        }],
      }),
    ).toThrow(TypeError);
  });
});

import { describe, expect, it } from 'vitest';
import { setCircuitState, type CircuitState } from '../src/core/circuit';

describe('circuit', () => {
  it('正常：手动从正常切换到已熔断', () => {
    expect(setCircuitState('normal', 'open')).toEqual({
      previousState: 'normal',
      state: 'open',
      changed: true,
      reason: 'manual_open',
    });
  });

  it('边界：正常状态下重复请求保持正常', () => {
    expect(setCircuitState('normal', 'normal')).toEqual({
      previousState: 'normal',
      state: 'normal',
      changed: false,
      reason: 'already_normal',
    });
  });

  it('超限等价边界：已熔断状态下重复请求保持熔断', () => {
    expect(setCircuitState('open', 'open')).toEqual({
      previousState: 'open',
      state: 'open',
      changed: false,
      reason: 'already_open',
    });
  });

  it('重复：连续两次手动打开结果一致', () => {
    const first = setCircuitState('normal', 'open');
    const second = setCircuitState('normal', 'open');

    expect(second).toEqual(first);
  });

  it('恢复：支持手动从已熔断切回正常', () => {
    expect(setCircuitState('open', 'normal')).toEqual({
      previousState: 'open',
      state: 'normal',
      changed: true,
      reason: 'manual_close',
    });
  });

  it('非法边界：不存在第三态', () => {
    expect(() => setCircuitState('normal', 'half_open' as CircuitState)).toThrow(
      TypeError,
    );
  });
});

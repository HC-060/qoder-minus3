import { describe, expect, it } from 'vitest';
import { checkRateLimit } from '../src/core/rateLimit';

// The global cap below is a synthetic scenario assumption, not a production threshold.
const SCENARIO_GLOBAL_LIMIT = 5;

describe('rateLimit', () => {
  it('正常：会话与全局计数均低于上限时允许', () => {
    expect(
      checkRateLimit({
        sessionRequestCount: 0,
        globalRequestCount: 0,
        globalLimit: SCENARIO_GLOBAL_LIMIT,
      }),
    ).toEqual({
      allowed: true,
      reason: 'within_limits',
      sessionLimit: 1,
      sessionRequestCount: 0,
      globalRequestCount: 0,
      globalLimit: SCENARIO_GLOBAL_LIMIT,
    });
  });

  it('边界：单会话第 1 个请求已达上限', () => {
    const decision = checkRateLimit({
      sessionRequestCount: 1,
      globalRequestCount: 1,
      globalLimit: SCENARIO_GLOBAL_LIMIT,
    });

    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe('session_limit');
  });

  it('超限：全局计数等于外部上限时拒绝', () => {
    const decision = checkRateLimit({
      sessionRequestCount: 0,
      globalRequestCount: SCENARIO_GLOBAL_LIMIT,
      globalLimit: SCENARIO_GLOBAL_LIMIT,
    });

    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe('global_limit');
  });

  it('超限：全局计数超过外部上限时仍拒绝', () => {
    const decision = checkRateLimit({
      sessionRequestCount: 0,
      globalRequestCount: SCENARIO_GLOBAL_LIMIT + 1,
      globalLimit: SCENARIO_GLOBAL_LIMIT,
    });

    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe('global_limit');
  });

  it('重复：函数不持有或递增计数', () => {
    const input = {
      sessionRequestCount: 0,
      globalRequestCount: 2,
      globalLimit: SCENARIO_GLOBAL_LIMIT,
    };

    const first = checkRateLimit(input);
    const second = checkRateLimit(input);

    expect(second).toEqual(first);
    expect(input.globalRequestCount).toBe(2);
    expect(first.allowed).toBe(true);
  });

  it('非法边界：负数或非整数计数被拒绝', () => {
    expect(() =>
      checkRateLimit({
        sessionRequestCount: -1,
        globalRequestCount: 0,
        globalLimit: SCENARIO_GLOBAL_LIMIT,
      }),
    ).toThrow(TypeError);
    expect(() =>
      checkRateLimit({
        sessionRequestCount: 0,
        globalRequestCount: 0.5,
        globalLimit: SCENARIO_GLOBAL_LIMIT,
      }),
    ).toThrow(TypeError);
  });
});

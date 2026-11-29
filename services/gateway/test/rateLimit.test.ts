import { describe, expect, it } from 'vitest';
import {
  checkRateLimit,
  validateSession,
  type SessionValidationInput,
} from '../src/core/rateLimit';

// Synthetic UTC epoch-millisecond fixtures; production values must come from the caller.
const NOW = 1_800_000_000_000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const RATE_LIMIT_EFFECTIVE_FROM = Date.parse('2026-11-30T18:00:00+08:00');
const validSession: SessionValidationInput = {
  sessionId: 'synthetic-anonymous-session-001',
  issuedAt: NOW - 1_000,
  expiresAt: NOW - 1_000 + SESSION_TTL_MS,
  now: NOW,
};

describe('rateLimit', () => {
  it('正常：有效会话且两项计数为 0 时允许', () => {
    const decision = checkRateLimit({
      session: validSession,
      sessionRequestCount: 0,
      globalRequestCount: 0,
    });

    expect(decision).toMatchObject({
      allowed: true,
      reason: 'within_limits',
      sessionLimit: 5,
      globalLimit: 30,
    });
  });

  it('启用时间：生效前 1ms 不计数并直接放行', () => {
    const now = RATE_LIMIT_EFFECTIVE_FROM - 1;
    const session: SessionValidationInput = {
      sessionId: 'synthetic-before-effective',
      issuedAt: now - 1_000,
      expiresAt: now - 1_000 + SESSION_TTL_MS,
      now,
    };

    expect(
      checkRateLimit({
        session,
        sessionRequestCount: 100,
        globalRequestCount: 100,
      }),
    ).toMatchObject({ allowed: true, reason: 'within_limits' });
  });

  it('启用时间：生效时刻开始按会话与全局上限拒绝', () => {
    const now = RATE_LIMIT_EFFECTIVE_FROM;
    const session: SessionValidationInput = {
      sessionId: 'synthetic-at-effective',
      issuedAt: now - 1_000,
      expiresAt: now - 1_000 + SESSION_TTL_MS,
      now,
    };

    expect(
      checkRateLimit({
        session,
        sessionRequestCount: 5,
        globalRequestCount: 0,
      }).reason,
    ).toBe('session_limit');
    expect(
      checkRateLimit({
        session,
        sessionRequestCount: 0,
        globalRequestCount: 30,
      }).reason,
    ).toBe('global_limit');
  });

  it('会话边界：4 次通过、5 次拒绝', () => {
    expect(
      checkRateLimit({
        session: validSession,
        sessionRequestCount: 4,
        globalRequestCount: 29,
      }).allowed,
    ).toBe(true);

    const decision = checkRateLimit({
      session: validSession,
      sessionRequestCount: 5,
      globalRequestCount: 5,
    });

    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe('session_limit');
  });

  it('全局边界：29 次通过、30 次拒绝', () => {
    expect(
      checkRateLimit({
        session: validSession,
        sessionRequestCount: 0,
        globalRequestCount: 29,
      }).allowed,
    ).toBe(true);

    const decision = checkRateLimit({
      session: validSession,
      sessionRequestCount: 0,
      globalRequestCount: 30,
    });

    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe('global_limit');
  });

  it('全局超限：计数为 31 时仍拒绝', () => {
    expect(
      checkRateLimit({
        session: validSession,
        sessionRequestCount: 0,
        globalRequestCount: 31,
      }).reason,
    ).toBe('global_limit');
  });

  it('总量语义：跨天仍使用同一全局累计计数，不重置', () => {
    const nextDay = NOW + 24 * 60 * 60 * 1000;
    const nextDaySession: SessionValidationInput = {
      sessionId: 'synthetic-anonymous-session-002',
      issuedAt: nextDay,
      expiresAt: nextDay + SESSION_TTL_MS,
      now: nextDay,
    };

    expect(
      checkRateLimit({
        session: nextDaySession,
        sessionRequestCount: 0,
        globalRequestCount: 30,
      }).reason,
    ).toBe('global_limit');
  });

  it('重复：函数不持有或递增计数', () => {
    const input = {
      session: validSession,
      sessionRequestCount: 0,
      globalRequestCount: 2,
    };

    const first = checkRateLimit(input);
    const second = checkRateLimit(input);

    expect(second).toEqual(first);
    expect(input.globalRequestCount).toBe(2);
    expect(first.allowed).toBe(true);
  });

  it('会话边界：签发时刻有效、过期前 1ms 有效、过期时刻拒绝', () => {
    expect(validateSession({ ...validSession, now: validSession.issuedAt }).valid).toBe(
      true,
    );
    expect(
      validateSession({ ...validSession, now: validSession.expiresAt! - 1 }).valid,
    ).toBe(true);
    expect(validateSession({ ...validSession, now: validSession.expiresAt })).toMatchObject({
      valid: false,
      reason: 'expired',
    });
  });

  it('会话边界：过期时间必须恰好为签发时间加 7 天', () => {
    expect(
      validateSession({
        ...validSession,
        expiresAt: validSession.expiresAt! + 1,
      }),
    ).toMatchObject({ valid: false, reason: 'invalid_expiry' });
    expect(validateSession({ ...validSession, now: validSession.issuedAt! - 1 }).reason).toBe(
      'not_yet_valid',
    );
  });

  it('缺失边界：会话标识或时间为 null 时返回 missing_reason', () => {
    expect(validateSession({ ...validSession, sessionId: null })).toMatchObject({
      valid: false,
      reason: 'missing_session_id',
      missingReason: 'session_id',
    });
    expect(validateSession({ ...validSession, issuedAt: null })).toMatchObject({
      valid: false,
      reason: 'missing_issued_at',
      missingReason: 'issued_at',
    });
    expect(validateSession({ ...validSession, expiresAt: null })).toMatchObject({
      valid: false,
      reason: 'missing_expires_at',
      missingReason: 'expires_at',
    });
    expect(validateSession({ ...validSession, now: null })).toMatchObject({
      valid: false,
      reason: 'missing_now',
      missingReason: 'now',
    });
    expect(
      validateSession({ sessionId: validSession.sessionId } as SessionValidationInput),
    ).toMatchObject({
      valid: false,
      reason: 'missing_issued_at',
      missingReason: 'issued_at',
    });
    expect(
      checkRateLimit({
        session: { ...validSession, sessionId: null },
        sessionRequestCount: 0,
        globalRequestCount: 0,
      }).reason,
    ).toBe('invalid_session');
  });

  it('时间口径：固定 epoch 会话边界不依赖进程时区且不解析 ISO', () => {
    // Run under TZ=UTC and TZ=Asia/Shanghai; the core receives only epoch numbers.
    const epoch = 1_800_000_000_000;
    const session: SessionValidationInput = {
      sessionId: 'synthetic-anonymous-session-epoch',
      issuedAt: epoch - 1_000,
      expiresAt: epoch - 1_000 + SESSION_TTL_MS,
      now: epoch,
    };

    expect(validateSession(session)).toMatchObject({ valid: true, reason: 'valid' });
    expect(
      validateSession({
        ...session,
        now: '2027-01-15T08:00:00+08:00' as unknown as number,
      }),
    ).toMatchObject({ valid: false, reason: 'invalid_time' });
  });

  it('非法边界：负数或非整数计数被拒绝', () => {
    expect(() =>
      checkRateLimit({
        session: validSession,
        sessionRequestCount: -1,
        globalRequestCount: 0,
      }),
    ).toThrow(TypeError);
    expect(() =>
      checkRateLimit({
        session: validSession,
        sessionRequestCount: 0,
        globalRequestCount: 0.5,
      }),
    ).toThrow(TypeError);
  });
});

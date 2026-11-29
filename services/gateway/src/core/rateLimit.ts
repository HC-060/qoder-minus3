const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_LIMIT = 5;
const GLOBAL_LIMIT = 30;
const RATE_LIMIT_EFFECTIVE_FROM = Date.parse('2026-11-30T18:00:00+08:00');

export interface SessionValidationInput {
  sessionId: string | null;
  /** UTC epoch milliseconds, supplied by the caller. */
  issuedAt: number | null;
  /** UTC epoch milliseconds, supplied by the caller. */
  expiresAt: number | null;
  /** UTC epoch milliseconds, explicitly supplied for this decision. */
  now: number | null;
}

export interface SessionValidationDecision {
  valid: boolean;
  reason:
    | 'valid'
    | 'missing_session_id'
    | 'missing_issued_at'
    | 'missing_expires_at'
    | 'missing_now'
    | 'invalid_time'
    | 'invalid_expiry'
    | 'not_yet_valid'
    | 'expired';
  expiresAt: number | null;
  missingReason: string | null;
}

export interface RateLimitInput {
  session: SessionValidationInput;
  /** Total accepted requests for this anonymous session; no time window. */
  sessionRequestCount: number;
  /** Total accepted requests globally; no daily or time-window reset. */
  globalRequestCount: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  reason: 'invalid_session' | 'session_limit' | 'global_limit' | 'within_limits';
  session: SessionValidationDecision;
  sessionLimit: 5;
  sessionRequestCount: number;
  globalRequestCount: number;
  globalLimit: 30;
}

/** Validates an externally issued anonymous session against the fixed 7-day TTL. */
export function validateSession(input: SessionValidationInput): SessionValidationDecision {
  if (input === null || typeof input !== 'object') {
    throw new TypeError('Session input must be an object');
  }
  if (typeof input.sessionId !== 'string' || input.sessionId.length === 0) {
    return invalid('missing_session_id', null, 'session_id');
  }
  if (input.issuedAt === null || input.issuedAt === undefined) {
    return invalid('missing_issued_at', null, 'issued_at');
  }
  if (input.expiresAt === null || input.expiresAt === undefined) {
    return invalid('missing_expires_at', null, 'expires_at');
  }
  if (input.now === null || input.now === undefined) {
    return invalid('missing_now', null, 'now');
  }
  if (
    !isTimestamp(input.issuedAt) ||
    !isTimestamp(input.expiresAt) ||
    !isTimestamp(input.now)
  ) {
    return invalid('invalid_time', null, null);
  }
  if (input.issuedAt > Number.MAX_SAFE_INTEGER - SESSION_TTL_MS) {
    return invalid('invalid_time', null, null);
  }

  const expectedExpiresAt = input.issuedAt + SESSION_TTL_MS;
  if (input.expiresAt !== expectedExpiresAt) {
    return invalid('invalid_expiry', expectedExpiresAt, null);
  }
  if (input.now < input.issuedAt) {
    return invalid('not_yet_valid', expectedExpiresAt, null);
  }
  if (input.now >= expectedExpiresAt) {
    return invalid('expired', expectedExpiresAt, null);
  }

  return {
    valid: true,
    reason: 'valid',
    expiresAt: expectedExpiresAt,
    missingReason: null,
  };
}

/** Stateless admission check. Counts are never read, created or mutated here. */
export function checkRateLimit(input: RateLimitInput): RateLimitDecision {
  if (input === null || typeof input !== 'object') {
    throw new TypeError('Rate limit input must be an object');
  }

  assertNonNegativeInteger(input.sessionRequestCount, 'sessionRequestCount');
  assertNonNegativeInteger(input.globalRequestCount, 'globalRequestCount');

  const session = validateSession(input.session);
  const counts = {
    session,
    sessionLimit: SESSION_LIMIT as 5,
    sessionRequestCount: input.sessionRequestCount,
    globalRequestCount: input.globalRequestCount,
    globalLimit: GLOBAL_LIMIT as 30,
  };

  if (!session.valid) {
    return { allowed: false, reason: 'invalid_session', ...counts };
  }
  if (input.session.now! < RATE_LIMIT_EFFECTIVE_FROM) {
    return { allowed: true, reason: 'within_limits', ...counts };
  }
  if (input.sessionRequestCount >= SESSION_LIMIT) {
    return { allowed: false, reason: 'session_limit', ...counts };
  }
  if (input.globalRequestCount >= GLOBAL_LIMIT) {
    return { allowed: false, reason: 'global_limit', ...counts };
  }
  return { allowed: true, reason: 'within_limits', ...counts };
}

function invalid(
  reason: SessionValidationDecision['reason'],
  expiresAt: number | null,
  missingReason: string | null,
): SessionValidationDecision {
  return { valid: false, reason, expiresAt, missingReason };
}

function isTimestamp(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function assertNonNegativeInteger(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new TypeError(`${name} must be a non-negative safe integer`);
  }
}

export interface RateLimitInput {
  /** Requests already accepted for this session in the caller-defined window. */
  sessionRequestCount: number;
  /** Requests already accepted globally in the same caller-defined window. */
  globalRequestCount: number;
  /** Configured global cap for that window; supplied by the caller. */
  globalLimit: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  reason: 'within_limits' | 'session_limit' | 'global_limit';
  sessionLimit: 1;
  sessionRequestCount: number;
  globalRequestCount: number;
  globalLimit: number;
}

/** Stateless admission check. Counts are never read, created or mutated here. */
export function checkRateLimit(input: RateLimitInput): RateLimitDecision {
  if (input === null || typeof input !== 'object') {
    throw new TypeError('Rate limit input must be an object');
  }

  assertNonNegativeInteger(input.sessionRequestCount, 'sessionRequestCount');
  assertNonNegativeInteger(input.globalRequestCount, 'globalRequestCount');
  assertNonNegativeInteger(input.globalLimit, 'globalLimit');

  const counts = {
    sessionLimit: 1 as const,
    sessionRequestCount: input.sessionRequestCount,
    globalRequestCount: input.globalRequestCount,
    globalLimit: input.globalLimit,
  };

  if (input.sessionRequestCount >= 1) {
    return { allowed: false, reason: 'session_limit', ...counts };
  }
  if (input.globalRequestCount >= input.globalLimit) {
    return { allowed: false, reason: 'global_limit', ...counts };
  }
  return { allowed: true, reason: 'within_limits', ...counts };
}

function assertNonNegativeInteger(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new TypeError(`${name} must be a non-negative safe integer`);
  }
}

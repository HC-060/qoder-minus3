import { canonicalStringify } from './canonical';

const RETENTION_MS = 24 * 60 * 60 * 1000;

export interface IdempotencyRecord<TResult> {
  requestId: string;
  input: unknown;
  result: TResult;
  /** UTC epoch milliseconds, supplied by the caller when the record is created. */
  createdAt: number;
}

export type IdempotencyDecision<TResult> =
  | { status: 'new' }
  | { status: 'replayed'; result: TResult }
  | { status: 'conflict'; reason: 'request_id_input_mismatch' }
  | { status: 'expired'; reason: 'retention_elapsed'; expiredAt: number };

/**
 * Resolves a request against a caller-owned idempotency record with a fixed
 * 24-hour retention period. Scope, persistence and deletion remain external.
 */
export function resolveIdempotency<TResult>(
  requestId: string,
  input: unknown,
  existing: IdempotencyRecord<TResult> | null,
  now: number,
): IdempotencyDecision<TResult> {
  if (typeof requestId !== 'string' || requestId.length === 0) {
    throw new TypeError('requestId must be a non-empty string');
  }
  assertTimestamp(now, 'now');
  if (existing === null) {
    return { status: 'new' };
  }
  if (existing.requestId !== requestId) {
    throw new TypeError('The supplied record belongs to a different requestId');
  }

  assertTimestamp(existing.createdAt, 'createdAt');
  if (existing.createdAt > Number.MAX_SAFE_INTEGER - RETENTION_MS) {
    throw new TypeError('createdAt is too large to calculate retention');
  }
  if (now < existing.createdAt) {
    throw new TypeError('now cannot be earlier than createdAt');
  }

  const expiredAt = existing.createdAt + RETENTION_MS;
  if (now >= expiredAt) {
    return { status: 'expired', reason: 'retention_elapsed', expiredAt };
  }

  const inputFingerprint = canonicalStringify(input);
  const existingFingerprint = canonicalStringify(existing.input);
  if (inputFingerprint !== existingFingerprint) {
    return { status: 'conflict', reason: 'request_id_input_mismatch' };
  }

  return { status: 'replayed', result: existing.result };
}

function assertTimestamp(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new TypeError(`${name} must be a non-negative safe integer`);
  }
}

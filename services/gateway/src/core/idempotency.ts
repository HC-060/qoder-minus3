import { canonicalStringify } from './canonical';

export interface IdempotencyRecord<TResult> {
  requestId: string;
  input: unknown;
  result: TResult;
}

export type IdempotencyDecision<TResult> =
  | { status: 'new' }
  | { status: 'replayed'; result: TResult }
  | { status: 'conflict'; reason: 'request_id_input_mismatch' };

/**
 * Resolves a request against a caller-owned idempotency record.
 * Scope, persistence and retention are deliberately outside this pure function.
 */
export function resolveIdempotency<TResult>(
  requestId: string,
  input: unknown,
  existing: IdempotencyRecord<TResult> | null,
): IdempotencyDecision<TResult> {
  if (typeof requestId !== 'string' || requestId.length === 0) {
    throw new TypeError('requestId must be a non-empty string');
  }
  if (existing === null) {
    return { status: 'new' };
  }
  if (existing.requestId !== requestId) {
    throw new TypeError('The supplied record belongs to a different requestId');
  }

  const inputFingerprint = canonicalStringify(input);
  const existingFingerprint = canonicalStringify(existing.input);
  if (inputFingerprint !== existingFingerprint) {
    return { status: 'conflict', reason: 'request_id_input_mismatch' };
  }

  return { status: 'replayed', result: existing.result };
}

import { describe, expect, it } from 'vitest';
import {
  resolveIdempotency,
  type IdempotencyRecord,
} from '../src/core/idempotency';

// All identifiers and payloads in this file are synthetic test fixtures.
const originalResult = { runId: 'synthetic-run-001', status: 'queued' };
const originalInput = { sceneId: 'synthetic-scene-001', revision: 1 };
const record: IdempotencyRecord<typeof originalResult> = {
  requestId: 'synthetic-request-001',
  input: originalInput,
  result: originalResult,
};

describe('idempotency', () => {
  it('正常：没有已有记录时允许新请求', () => {
    expect(resolveIdempotency(record.requestId, originalInput, null)).toEqual({
      status: 'new',
    });
  });

  it('边界：同 ID 同语义输入返回原结果对象', () => {
    const reorderedInput = { revision: 1, sceneId: 'synthetic-scene-001' };
    const decision = resolveIdempotency<typeof originalResult>(
      record.requestId,
      reorderedInput,
      record,
    );

    expect(decision.status).toBe('replayed');
    if (decision.status === 'replayed') {
      expect(decision.result).toBe(originalResult);
    }
  });

  it('超限等价边界：同 ID 不同输入返回冲突', () => {
    expect(
      resolveIdempotency(record.requestId, { ...originalInput, revision: 2 }, record),
    ).toEqual({ status: 'conflict', reason: 'request_id_input_mismatch' });
  });

  it('重复：同一记录多次解析均返回原结果', () => {
    const first = resolveIdempotency(record.requestId, originalInput, record);
    const second = resolveIdempotency(record.requestId, originalInput, record);

    expect(first).toEqual(second);
    expect(first).toEqual({ status: 'replayed', result: originalResult });
  });

  it('非法边界：空 request_id 被拒绝', () => {
    expect(() => resolveIdempotency('', originalInput, null)).toThrow(TypeError);
  });

  it('调用边界：传入其他请求的记录被拒绝', () => {
    expect(() =>
      resolveIdempotency('synthetic-request-002', originalInput, record),
    ).toThrow(TypeError);
  });
});

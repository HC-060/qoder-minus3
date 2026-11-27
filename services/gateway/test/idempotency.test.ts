import { describe, expect, it } from 'vitest';
import {
  resolveIdempotency,
  type IdempotencyRecord,
} from '../src/core/idempotency';

// All identifiers, payloads and timestamps in this file are synthetic fixtures.
const CREATED_AT = 1_800_000_000_000;
const RETENTION_MS = 24 * 60 * 60 * 1000;
const originalResult = { runId: 'synthetic-run-001', status: 'queued' };
const originalInput = { sceneId: 'synthetic-scene-001', revision: 1 };
const record: IdempotencyRecord<typeof originalResult> = {
  requestId: 'synthetic-request-001',
  input: originalInput,
  result: originalResult,
  createdAt: CREATED_AT,
};

describe('idempotency', () => {
  it('正常：没有已有记录时允许新请求', () => {
    expect(resolveIdempotency(record.requestId, originalInput, null, CREATED_AT)).toEqual({
      status: 'new',
    });
  });

  it('边界：同 ID 同语义输入返回原结果对象', () => {
    const reorderedInput = { revision: 1, sceneId: 'synthetic-scene-001' };
    const decision = resolveIdempotency<typeof originalResult>(
      record.requestId,
      reorderedInput,
      record,
      CREATED_AT + 1_000,
    );

    expect(decision.status).toBe('replayed');
    if (decision.status === 'replayed') {
      expect(decision.result).toBe(originalResult);
    }
  });

  it('超限等价边界：同 ID 不同输入返回冲突', () => {
    expect(
      resolveIdempotency(
        record.requestId,
        { ...originalInput, revision: 2 },
        record,
        CREATED_AT + 1_000,
      ),
    ).toEqual({ status: 'conflict', reason: 'request_id_input_mismatch' });
  });

  it('保留边界：24 小时前 1ms 仍返回原结果', () => {
    expect(
      resolveIdempotency(
        record.requestId,
        originalInput,
        record,
        CREATED_AT + RETENTION_MS - 1,
      ),
    ).toEqual({ status: 'replayed', result: originalResult });
  });

  it('保留边界：恰好 24 小时时记录过期', () => {
    expect(
      resolveIdempotency(
        record.requestId,
        originalInput,
        record,
        CREATED_AT + RETENTION_MS,
      ),
    ).toEqual({
      status: 'expired',
      reason: 'retention_elapsed',
      expiredAt: CREATED_AT + RETENTION_MS,
    });
  });

  it('超限：超过 24 小时后即使输入变化也按过期处理', () => {
    expect(
      resolveIdempotency(
        record.requestId,
        { ...originalInput, revision: 2 },
        record,
        CREATED_AT + RETENTION_MS + 1,
      ).status,
    ).toBe('expired');
  });

  it('重复：同一记录与显式时间多次解析结果一致', () => {
    const first = resolveIdempotency(
      record.requestId,
      originalInput,
      record,
      CREATED_AT + 1_000,
    );
    const second = resolveIdempotency(
      record.requestId,
      originalInput,
      record,
      CREATED_AT + 1_000,
    );

    expect(first).toEqual(second);
  });

  it('非法边界：时间早于记录创建时间或不是安全整数时拒绝', () => {
    expect(() =>
      resolveIdempotency(record.requestId, originalInput, record, CREATED_AT - 1),
    ).toThrow(TypeError);
    expect(() =>
      resolveIdempotency(record.requestId, originalInput, record, Number.NaN),
    ).toThrow(TypeError);
  });

  it('调用边界：空 request_id 或其他请求的记录被拒绝', () => {
    expect(() => resolveIdempotency('', originalInput, null, CREATED_AT)).toThrow(
      TypeError,
    );
    expect(() =>
      resolveIdempotency('synthetic-request-002', originalInput, record, CREATED_AT),
    ).toThrow(TypeError);
  });
});

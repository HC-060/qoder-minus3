import { describe, expect, it } from 'vitest';
import { parseIsoToEpoch, toIsoString } from '../src/core/time';

describe('time', () => {
  it('同一时刻：+08:00 与 Z 转换得到相同 epoch', () => {
    expect(parseIsoToEpoch('2026-11-27T10:00:00+08:00')).toBe(1795744800000);
    expect(parseIsoToEpoch('2026-11-27T10:00:00+08:00')).toBe(
      parseIsoToEpoch('2026-11-27T02:00:00Z'),
    );
  });

  it('不同时刻：相同钟点但 +08:00 与 Z 相差 8 小时', () => {
    const plusEight = parseIsoToEpoch('2026-11-27T10:00:00+08:00');
    const utc = parseIsoToEpoch('2026-11-27T10:00:00Z');

    expect(plusEight).not.toBe(utc);
    expect(utc! - plusEight!).toBe(8 * 60 * 60 * 1000);
  });

  it('非法输入：缺少时区、非法日期与垃圾字符串返回 null', () => {
    expect(parseIsoToEpoch('2026-11-27T10:00:00')).toBeNull();
    expect(parseIsoToEpoch('2026-02-30T10:00:00Z')).toBeNull();
    expect(parseIsoToEpoch('not-an-iso-date')).toBeNull();
    expect(parseIsoToEpoch('2026-11-27T10:00:00+24:00')).toBeNull();
    expect(parseIsoToEpoch(null as unknown as string)).toBeNull();
  });

  it('往返：整秒 epoch → ISO → epoch 保持值', () => {
    for (const epochMs of [0, -1000, 1795744800000, 1795773600000]) {
      expect(parseIsoToEpoch(toIsoString(epochMs))).toBe(epochMs);
    }
  });

  it('格式化：输出秒精度 UTC，不出现毫秒段', () => {
    const iso = toIsoString(1795744800000);

    expect(iso).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    expect(iso).not.toMatch(/\.\d{3}/);
  });

  it('非法 epoch：拒绝 NaN、小数、非整秒与超出四位年份范围', () => {
    expect(() => toIsoString(Number.NaN)).toThrow(TypeError);
    expect(() => toIsoString(1.5)).toThrow(TypeError);
    expect(() => toIsoString(1795744800001)).toThrow(RangeError);
    expect(() => toIsoString(253402300800000)).toThrow(RangeError);
  });
});

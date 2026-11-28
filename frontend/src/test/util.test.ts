import { describe, expect, it } from 'vitest';
import { addDays, atTime, dayKey, durLabel, fmtTime, keyToMs, maskPhone, money } from '../lib/util';

describe('util (Ghana time = UTC)', () => {
  it('day keys and arithmetic', () => {
    expect(dayKey(Date.UTC(2026, 0, 31, 23, 59))).toBe('2026-01-31');
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(keyToMs('2026-02-01')).toBe(Date.UTC(2026, 1, 1));
  });
  it('atTime + fmtTime round-trip in UTC', () => {
    const ms = atTime('2026-05-10', '09:30');
    expect(ms).toBe(Date.UTC(2026, 4, 10, 9, 30));
    expect(fmtTime(ms)).toBe('09:30');
  });
  it('formats money, durations and masks phones', () => {
    expect(money(1500)).toBe('GHS 1,500');
    expect(money(12.5)).toBe('GHS 12.5');
    expect(durLabel(45)).toBe('45 min');
    expect(durLabel(90)).toBe('1h 30m');
    expect(durLabel(120)).toBe('2h');
    expect(maskPhone('0244000001')).toBe('024****001');
    expect(maskPhone()).toBe('—');
  });
});

import { describe, expect, it } from 'vitest';
import { shiftFor } from '../lib/shifts';
import { atTime } from '../lib/util';
import type { TeamMember } from '../pages/staffTypes';

// 2026-05-11 is a Monday (day 1).
const MON = '2026-05-11';
const base = (over: Record<string, unknown> = {}) => ({
  id: 's1', name: 'Yaw', role: 'barber', status: 'active', locationIds: ['home', 'other'],
  shifts: [{ day: 1, start: '09:00', end: '17:00' }], extraShifts: [], absences: [], ...over,
}) as unknown as TeamMember;

describe('shiftFor (mirrors the server rule)', () => {
  it('weekly shift applies at the home location only', () => {
    expect(shiftFor(base(), 'home', MON)).toEqual({ start: atTime(MON, '09:00'), end: atTime(MON, '17:00') });
    expect(shiftFor(base(), 'other', MON)).toBeNull();
    expect(shiftFor(base(), 'home', '2026-05-12')).toBeNull();
  });
  it('an extra shift at a location wins, and absences cancel everything', () => {
    const extra = base({ extraShifts: [{ id: 'x', date: MON, locationId: 'other', start: '12:00', end: '20:00' }] });
    expect(shiftFor(extra, 'other', MON)).toEqual({ start: atTime(MON, '12:00'), end: atTime(MON, '20:00') });
    expect(shiftFor(base({ absences: [{ date: MON, reason: 'sick' }] }), 'home', MON)).toBeNull();
  });
  it('disabled staff have no shifts', () => {
    expect(shiftFor(base({ status: 'disabled' }), 'home', MON)).toBeNull();
  });
});

// Same rule as the server: an extra shift at this location wins, absences cancel, weekly shifts apply at the home location.
import { atTime } from './util';
import type { TeamMember } from '../pages/staffTypes';

export function shiftFor(st: TeamMember, locId: string, key: string): { start: number; end: number } | null {
  if (st.status !== 'active') return null;
  if (st.absences.some((a) => a.date === key)) return null;
  const extra = st.extraShifts.find((x) => x.date === key && x.locationId === locId);
  if (extra) return { start: atTime(key, extra.start), end: atTime(key, extra.end) };
  if (st.locationIds[0] !== locId) return null;
  const day = new Date(key + 'T00:00:00Z').getUTCDay();
  const sh = st.shifts.find((x) => x.day === day);
  return sh ? { start: atTime(key, sh.start), end: atTime(key, sh.end) } : null;
}

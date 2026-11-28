// Queue intelligence: shifts, ordering, ETA projection and next-customer selection.
// One shared queue per location; customers never choose a barber. Ported from simulation/src/engine/queue.ts.
import type { Location, LocState, Staff, Ticket } from './types';
import { MIN, atTime, dayKey, weekday } from './time';

export const PLAN_TOL = 5 * MIN;
export const ACTIVE: Ticket['status'][] = ['pending_confirmation', 'scheduled', 'waiting', 'called', 'serving'];
export const byKey = (a: Ticket, b: Ticket) => a.sortKey - b.sortKey;

export function todayHours(loc: Location, now: number) {
  const key = dayKey(now);
  const h = loc.hours[weekday(now)];
  if (!h || h.closed) return null;
  return { open: atTime(key, h.open), close: atTime(key, h.close) };
}

export function hoursFor(loc: Location, key: string) {
  const h = loc.hours[new Date(key + 'T00:00:00Z').getUTCDay()];
  if (!h || h.closed) return null;
  return { open: atTime(key, h.open), close: atTime(key, h.close) };
}

export const isClosedToday = (loc: Location, now: number) => !!loc.closure && loc.closure.date === dayKey(now);

export function isOpenNow(loc: Location, now: number) {
  const h = todayHours(loc, now);
  if (!h || isClosedToday(loc, now)) return false;
  return now >= h.open && now < h.close;
}

/** Shift of a staff member at a location on a date (null if not working). */
export function shiftFor(st: Staff, locId: string, key: string): { start: number; end: number } | null {
  if (st.status !== 'active') return null;
  if (st.absences.some((a) => a.date === key)) return null;
  const extra = st.extraShifts.find((x) => x.date === key && x.locationId === locId);
  if (extra) return { start: atTime(key, extra.start), end: atTime(key, extra.end) };
  if (st.locationIds[0] !== locId) return null;
  const day = new Date(key + 'T00:00:00Z').getUTCDay();
  const sh = st.shifts.find((x) => x.day === day);
  if (!sh) return null;
  return { start: atTime(key, sh.start), end: atTime(key, sh.end) };
}

export const staffAt = (s: LocState) =>
  s.staff.filter((x) => x.status === 'active' && (x.locationIds.includes(s.location.id) || x.extraShifts.some((e) => e.locationId === s.location.id)));

export const durFor = (t: Ticket, st?: Staff | null, fallback = 1) => Math.max(5, Math.round(t.expectedMin * (st?.learned ?? fallback))) * MIN;

export interface Slot { id: string; freeAt: number; endAt: number; staff: Staff }

/** Projected availability of every barber at the location from `now` until their shift end. */
export function barberSlots(s: LocState, now: number): Slot[] {
  const loc = s.location;
  const key = dayKey(now);
  if (isClosedToday(loc, now)) return [];
  const h = todayHours(loc, now);
  const closeAt = h ? h.close : now;
  const out: Slot[] = [];
  for (const st of staffAt(s)) {
    const live = s.barbers[st.id];
    const sh = shiftFor(st, loc.id, key);
    if (live && live.locationId === loc.id && live.status !== 'offline') {
      const endAt = sh ? Math.max(sh.end, now + MIN) : closeAt;
      let freeAt = now;
      if ((live.status === 'serving' || live.status === 'calling') && live.ticketId) {
        const t = s.tickets.find((x) => x.id === live.ticketId);
        if (t) {
          const base = t.startedAt ?? now + 2 * MIN;
          const expectedEnd = base + durFor(t, st);
          freeAt = expectedEnd > now ? expectedEnd : now + 5 * MIN; // overrun: assume ~5 min more
        }
      } else if (live.status === 'break') {
        freeAt = Math.max(now, live.breakUntil ?? now + 15 * MIN);
      }
      out.push({ id: st.id, freeAt, endAt: Math.max(endAt, freeAt + MIN), staff: st });
    } else if (sh && sh.end > now && sh.end > sh.start) {
      // Rostered but not clocked in: a later shift starts on time; a shift already under way is assumed to
      // start within ~10 min. Someone who already clocked out today is not counted again.
      const clockedOutToday = live && live.status === 'offline' && dayKey(live.since) === key && live.since >= sh.start;
      if (!clockedOutToday) {
        const freeAt = sh.start > now ? sh.start : now + 10 * MIN;
        if (freeAt < sh.end) out.push({ id: st.id, freeAt, endAt: sh.end, staff: st });
      }
    }
  }
  return out;
}

export interface Projection { start: number | null; end: number | null; barberId?: string; position: number; ahead: number; atRisk: boolean }

export const waitingToday = (s: LocState, now: number) => {
  const key = dayKey(now);
  return s.tickets.filter((t) => t.date === key && t.status === 'waiting');
};

/**
 * Event-driven projection of who each barber will serve and when.
 * Protected reservations are honoured at their time; walk-ins fill gaps so barbers are not left idle.
 */
export function project(s: LocState, now: number, extra?: Ticket): Map<string, Projection> {
  const res = new Map<string, Projection>();
  const slots = barberSlots(s, now);
  const h = todayHours(s.location, now);
  const closeAt = h ? h.close : now;

  for (const b of Object.values(s.barbers)) {
    if (b.locationId !== s.location.id || !b.ticketId) continue;
    const t = s.tickets.find((x) => x.id === b.ticketId);
    const slot = slots.find((x) => x.id === b.staffId);
    if (t) res.set(t.id, { start: t.startedAt ?? now, end: slot?.freeAt ?? now, barberId: b.staffId, position: 0, ahead: 0, atRisk: false });
  }

  const waiting = waitingToday(s, now);
  if (extra) waiting.push(extra);
  const isResv = (t: Ticket) => t.type === 'reservation' && t.protected;
  const summoned = waiting.filter((t) => t.summonedAt).sort(byKey);
  const resv = waiting.filter((t) => !t.summonedAt && isResv(t)).sort((a, b) => a.scheduledStart! - b.scheduledStart!);
  const normal = [...summoned, ...waiting.filter((t) => !t.summonedAt && !isResv(t)).sort(byKey)];

  let guard = 0;
  while ((normal.length || resv.length) && guard++ < 800) {
    const avail = slots.filter((b) => b.freeAt < b.endAt);
    if (!avail.length) break;
    const b = avail.reduce((a, c) => (c.freeAt < a.freeAt ? c : a));
    const t = b.freeAt;
    const r = resv[0];
    let chosen: Ticket | undefined;
    let fromResv = false;
    let start = t;
    if (r && r.scheduledStart! <= t + PLAN_TOL) {
      chosen = resv.shift();
      fromResv = true;
      start = r.arrived ? t : Math.max(t, r.scheduledStart!);
    } else if (normal.length) {
      const head = normal[0];
      if (r) {
        const d = durFor(head, b.staff);
        const othersReady = slots.some((o) => o !== b && o.freeAt <= r.scheduledStart! + PLAN_TOL && o.endAt > r.scheduledStart!);
        if (!othersReady && t + d > r.scheduledStart! + PLAN_TOL) {
          const idx = normal.slice(0, 4).findIndex((x) => t + durFor(x, b.staff) <= r.scheduledStart! + PLAN_TOL);
          if (idx >= 0) chosen = normal.splice(idx, 1)[0];
          else {
            b.freeAt = Math.max(t + MIN, r.scheduledStart!);
            continue;
          }
        } else chosen = normal.shift();
      } else chosen = normal.shift();
    } else if (r) {
      chosen = resv.shift();
      fromResv = true;
      start = r.arrived ? t : Math.max(t, r.scheduledStart!);
    }
    if (!chosen) break;
    if (start >= b.endAt) {
      b.freeAt = Infinity;
      if (fromResv) resv.unshift(chosen);
      else normal.unshift(chosen);
      continue;
    }
    const end = start + durFor(chosen, b.staff);
    b.freeAt = end;
    res.set(chosen.id, { start, end, barberId: b.id, position: 0, ahead: 0, atRisk: end > closeAt + 10 * MIN });
  }
  for (const t of [...normal, ...resv]) res.set(t.id, { start: null, end: null, position: 0, ahead: 0, atRisk: true });

  waiting
    .map((t) => ({ t, p: res.get(t.id)! }))
    .sort((a, b) => (a.p.start ?? Infinity) - (b.p.start ?? Infinity) || a.t.sortKey - b.t.sortKey)
    .forEach((o, i) => {
      o.p.position = i + 1;
      o.p.ahead = i;
    });
  return res;
}

export interface NextChoice { ticket?: Ticket; summon: Ticket[]; holdFor?: Ticket; override?: Ticket; note: string }

/** Live decision when a barber taps "Call next". */
export function chooseNext(s: LocState, staffId: string, now: number): NextChoice {
  const waiting = waitingToday(s, now);
  const st = s.staff.find((x) => x.id === staffId) ?? null;
  const summon: Ticket[] = [];

  const back = waiting.filter((t) => t.summonedAt && t.arrived).sort(byKey);
  if (back.length) return { ticket: back[0], summon, note: `${back[0].code} missed their turn but arrived within the grace period.` };

  const resv = waiting.filter((t) => t.type === 'reservation' && t.protected).sort((a, b) => a.scheduledStart! - b.scheduledStart!);
  const dueResv = resv.find((t) => t.arrived && t.scheduledStart! <= now + 10 * MIN);
  if (dueResv) return { ticket: dueResv, summon, note: `Reservation ${dueResv.code} is due at its booked time.` };

  const normal = waiting.filter((t) => !(t.type === 'reservation' && t.protected)).sort(byKey);
  const arrivedNormal = normal.filter((t) => t.arrived);
  const candidate = arrivedNormal[0];
  if (candidate) {
    for (const t of normal) {
      if (t.id === candidate.id) break;
      if (!t.arrived && !t.summonedAt && summon.length < 3) summon.push(t);
    }
    const upcoming = resv.find((t) => t.scheduledStart! > now - PLAN_TOL);
    if (upcoming) {
      const slots = barberSlots(s, now).filter((x) => x.id !== staffId);
      const othersReady = slots.some((o) => o.freeAt <= upcoming.scheduledStart! + PLAN_TOL && o.endAt > upcoming.scheduledStart!);
      const d = durFor(candidate, st);
      if (!othersReady && now + d > upcoming.scheduledStart! + PLAN_TOL) {
        const fill = arrivedNormal.slice(0, 4).find((x) => now + durFor(x, st) <= upcoming.scheduledStart! + PLAN_TOL);
        if (fill) return { ticket: fill, summon, note: `Gap-fill: ${fill.code}'s service fits before reservation ${upcoming.code} at its booked time.` };
        return { summon, holdFor: upcoming, override: candidate, note: `Reservation ${upcoming.code} is due soon and no other barber will be free. Serving ${candidate.code} now would make them wait.` };
      }
    }
    return { ticket: candidate, summon, note: summon.length ? `${summon.map((x) => x.code).join(', ')} not here yet — summoned with a grace period, they keep their place.` : '' };
  }
  const early = resv.find((t) => t.arrived);
  if (early) return { ticket: early, summon, note: `No walk-ins waiting — serving early reservation ${early.code}.` };
  const head = normal.find((t) => !t.summonedAt);
  if (head) summon.push(head);
  return { summon, note: head ? `Nobody is at the shop yet. ${head.code} has been summoned.` : 'The queue is empty.' };
}

/** Estimated start for a hypothetical new remote customer. */
export function estimateNewJoin(s: LocState, now: number, expectedMin = 30) {
  const probe: Ticket = {
    id: '__probe', accessToken: '', code: '', businessId: s.location.businessId, locationId: s.location.id, date: dayKey(now), type: 'remote', status: 'waiting',
    name: '', partySize: 1, serviceIds: [], expectedMin, price: 0, createdAt: now, sortKey: now + 1, rev: 0, arrived: false,
    leadMinutes: 0, channels: { push: false, whatsapp: false, sms: false }, requeues: 0, voluntaryMoves: 0, notified: {}, flags: [], history: [],
  };
  const p = project(s, now, probe).get('__probe')!;
  return { start: p.start, ahead: p.ahead, atRisk: p.atRisk };
}

export interface SlotInfo { start: number; label: string; capacity: number; booked: number; available: boolean }

/** Bookable reservation windows for a date. Only a share of barber capacity can be reserved. */
export function reservationSlots(s: LocState, key: string, expectedMin: number, now: number, exceptId?: string): SlotInfo[] {
  const loc = s.location;
  const h = hoursFor(loc, key);
  if (!h) return [];
  if (loc.closure && loc.closure.date === key) return [];
  const step = loc.policy.slotMinutes * MIN;
  const staff = staffAt(s);
  const out: SlotInfo[] = [];
  const active = s.tickets.filter((t) => t.id !== exceptId && t.date === key && t.type === 'reservation' && ACTIVE.includes(t.status));
  for (let t = h.open; t + expectedMin * MIN <= h.close; t += step) {
    if (t < now + 30 * MIN) continue;
    const on = staff.filter((st) => {
      const sh = shiftFor(st, loc.id, key);
      return sh && sh.start <= t && sh.end >= t + expectedMin * MIN;
    }).length;
    const capacity = on ? Math.max(on >= 2 ? 1 : 0, Math.round((on * loc.policy.reservationSharePct) / 100)) : 0;
    const booked = active.filter((r) => r.scheduledStart! < t + step && r.scheduledStart! + r.expectedMin * MIN > t).length;
    out.push({ start: t, label: new Date(t).toISOString().slice(11, 16), capacity, booked, available: booked < capacity });
  }
  return out;
}

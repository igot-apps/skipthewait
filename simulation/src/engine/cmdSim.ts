// Simulation control-panel commands and scenario presets.
import type { Actor, BarberAction, Location, SimState } from './types';
import { SimError } from './types';
import { biz, history, loc, log, now } from './ctx';
import { bookReservation, callNext, clockIn, clockOut, completeService, confirmArrival, markAbsent, setBreak, startService } from './cmdQueue';
import { closeToday } from './cmdOwner';
import { registerBusiness } from './cmdAdmin';
import { generateCustomer, generateReservation } from './tick';
import { isOpenNow, reservationSlots, shiftFor } from './queue';
import { DAY, HOUR, MIN, addDays, dayKey, pick, randInt, randomPhone, uid } from './util';

const SIM: Actor = { role: 'platform_owner', name: 'Simulator' };

export function generateCustomers(s: SimState, locId: string, count: number, mode: 'remote' | 'onsite' | 'mixed') {
  const l = loc(s, locId);
  if (!isOpenNow(l, now(s))) throw new SimError(`${l.name} is closed right now — advance time to opening hours`);
  let ok = 0;
  const errors = new Set<string>();
  for (let i = 0; i < count; i++) {
    try {
      generateCustomer(s, l, mode === 'mixed' ? (Math.random() < 0.55 ? 'remote' : 'onsite') : mode);
      ok++;
    } catch (e) {
      errors.add((e as Error).message);
    }
  }
  log(s, { businessId: l.businessId, locationId: l.id, kind: 'sim', level: 'info', text: `Simulator: ${ok}/${count} customers joined ${l.name}${errors.size ? ` (rejected: ${[...errors].join('; ')})` : ''}` });
  return { ok, errors: [...errors] };
}

export function generateBookings(s: SimState, locId: string, count: number, days: number) {
  const l = loc(s, locId);
  let ok = 0;
  for (let i = 0; i < count; i++) {
    const date = addDays(dayKey(now(s)), randInt(days === 0 ? 0 : 1, Math.max(1, days)));
    try {
      if (generateReservation(s, l, date)) ok++;
    } catch {
      /* fully booked */
    }
  }
  log(s, { businessId: l.businessId, locationId: l.id, kind: 'sim', level: 'info', text: `Simulator: ${ok} future bookings created at ${l.name}` });
  return ok;
}

export function lateArrivals(s: SimState, locId: string) {
  const l = loc(s, locId);
  const ts = s.tickets.filter((t) => t.locationId === l.id && t.status === 'waiting' && !t.arrived && t.sim);
  ts.slice(0, 3).forEach((t) => {
    t.sim!.lateBy = randInt(12, 30);
    if (t.sim!.arriveAt) t.sim!.arriveAt += t.sim!.lateBy * MIN;
  });
  log(s, { businessId: l.businessId, locationId: l.id, kind: 'sim', level: 'info', text: `Simulator: ${Math.min(3, ts.length)} remote customers will arrive late` });
}

export function absentCustomers(s: SimState, locId: string) {
  const l = loc(s, locId);
  const ts = s.tickets.filter((t) => t.locationId === l.id && t.status === 'waiting' && !t.arrived && t.sim).sort((a, b) => a.sortKey - b.sortKey);
  ts.slice(0, 2).forEach((t) => (t.sim!.noShow = true));
  log(s, { businessId: l.businessId, locationId: l.id, kind: 'sim', level: 'info', text: `Simulator: next ${Math.min(2, ts.length)} remote customers will not show up` });
}

export function staffSick(s: SimState, locId: string) {
  const l = loc(s, locId);
  const key = dayKey(now(s));
  const st = s.staff.find((x) => x.businessId === l.businessId && x.role === 'barber' && shiftFor(x, l.id, key) && s.barbers[x.id]?.status !== 'serving');
  if (!st) throw new SimError('No idle scheduled barber to remove');
  st.absences.push({ date: key, reason: 'Called in sick' });
  const b = s.barbers[st.id];
  if (b && b.ticketId) {
    const t = s.tickets.find((x) => x.id === b.ticketId);
    if (t) {
      t.status = 'waiting';
      t.barberId = undefined;
      history(t, now(s), `${st.name} went home sick — back to queue`);
    }
  }
  if (b) {
    b.status = 'offline';
    b.ticketId = null;
  }
  log(s, { businessId: l.businessId, locationId: l.id, kind: 'sim', level: 'warn', text: `Simulator: ${st.name} called in sick at ${l.name}` });
  return st.name;
}

export function extraBarber(s: SimState, locId: string, date: string) {
  const l = loc(s, locId);
  const candidates = s.staff.filter((x) => x.businessId === l.businessId && x.role === 'barber' && x.status === 'active' && !shiftFor(x, l.id, date));
  const st = candidates[0];
  if (!st) throw new SimError('Every barber is already scheduled — invite another barber');
  st.extraShifts.push({ id: uid('xs'), date, locationId: l.id, start: '10:00', end: '19:00' });
  st.absences = st.absences.filter((a) => a.date !== date);
  log(s, { businessId: l.businessId, locationId: l.id, kind: 'sim', level: 'info', text: `Simulator: ${st.name} added as extra barber on ${date}` });
}

export function setOutage(s: SimState, locId: string, on: boolean) {
  const l = loc(s, locId);
  if (on === l.outage) return;
  l.outage = on;
  if (on) {
    s.incidents.unshift({ id: uid('inc'), at: now(s), service: `Shop connectivity · ${l.name}`, text: 'Shop device offline — actions queued locally', severity: 'minor' });
    log(s, { businessId: l.businessId, locationId: l.id, kind: 'system', level: 'error', text: `${l.name} lost internet — barber app in offline mode` });
  } else {
    const inc = s.incidents.find((i) => i.service.endsWith(l.name) && !i.resolvedAt);
    if (inc) inc.resolvedAt = now(s);
    replayOutbox(s, l);
  }
}

export function queueOffline(s: SimState, l: Location, item: { staffId: string; action: BarberAction; ticketId?: string; label: string; minutes?: number }) {
  l.outbox.push({ id: uid('ob'), at: now(s), ...item });
}

function replayOutbox(s: SimState, l: Location) {
  const items = [...l.outbox];
  l.outbox = [];
  const real = s.clock.processedTo;
  let ok = 0;
  const conflicts: string[] = [];
  for (const it of items) {
    const st = s.staff.find((x) => x.id === it.staffId);
    if (!st) continue;
    const actor: Actor = { role: 'barber', name: st.name, businessId: st.businessId, staffId: st.id };
    s.clock.processedTo = it.at;
    try {
      switch (it.action) {
        case 'call': callNext(s, actor, st.id); break;
        case 'start': startService(s, actor, st.id); break;
        case 'complete': completeService(s, actor, st.id); break;
        case 'absent': markAbsent(s, actor, st.id); break;
        case 'arrived': if (it.ticketId) confirmArrival(s, actor, it.ticketId); break;
        case 'break': setBreak(s, actor, st.id, 15); break;
        case 'resume': setBreak(s, actor, st.id, null); break;
        case 'clock_in': clockIn(s, actor, st.id, l.id); break;
        case 'clock_out': clockOut(s, actor, st.id); break;
      }
      ok++;
    } catch (e) {
      conflicts.push(`${it.label}: ${(e as Error).message}`);
    }
  }
  s.clock.processedTo = real;
  log(s, { businessId: l.businessId, locationId: l.id, kind: 'system', level: conflicts.length ? 'warn' : 'success', text: `${l.name} back online — synced ${ok}/${items.length} offline action(s)${conflicts.length ? `. Conflicts: ${conflicts.join(' | ')}` : ''}` });
}

export function setGatewayOutage(s: SimState, ch: 'push' | 'whatsapp' | 'sms', on: boolean) {
  s.sim.outages[ch] = on;
  const name = ch === 'whatsapp' ? 'WhatsApp Cloud API' : ch === 'push' ? 'Web Push (FCM/APNs)' : 'SMS gateway';
  if (on) s.incidents.unshift({ id: uid('inc'), at: now(s), service: name, text: 'Delivery failures — fallback channels engaged', severity: 'major' });
  else {
    const inc = s.incidents.find((i) => i.service === name && !i.resolvedAt);
    if (inc) inc.resolvedAt = now(s);
  }
  log(s, { kind: 'system', level: on ? 'error' : 'success', text: `${name} ${on ? 'outage started' : 'recovered'}` });
}

export function subscriptionEvent(s: SimState, bizId: string, ev: 'trial_tomorrow' | 'renew_now' | 'fail_next' | 'expire' | 'grace_end') {
  const b = biz(s, bizId);
  const sub = b.subscription;
  const n = now(s);
  switch (ev) {
    case 'trial_tomorrow':
      sub.status = 'trial';
      sub.trialEndsAt = n + DAY - 5 * MIN;
      sub.periodEnd = sub.trialEndsAt;
      sub.reminders = [];
      break;
    case 'renew_now':
      if (sub.status !== 'active') throw new SimError('Only active subscriptions renew');
      sub.periodEnd = n + 2 * MIN;
      if (!sub.momo) sub.momo = { network: 'MTN', phone: b.ownerPhone };
      sub.autoRenew = true;
      break;
    case 'fail_next':
      sub.forceNextRenewalFail = true;
      break;
    case 'expire':
      sub.status = 'expired';
      sub.periodEnd = n;
      break;
    case 'grace_end':
      if (sub.status !== 'past_due') throw new SimError('Business is not past due');
      sub.graceUntil = n + 2 * MIN;
      break;
  }
  log(s, { businessId: bizId, kind: 'sim', level: 'info', text: `Simulator: ${ev.replace('_', ' ')} → ${b.name}` });
}

export function simultaneousCall(s: SimState, locId: string) {
  const l = loc(s, locId);
  const idle = Object.values(s.barbers).filter((b) => b.locationId === l.id && b.status === 'available');
  if (idle.length < 2) throw new SimError('Need at least 2 available barbers at this location');
  const results: string[] = [];
  for (const b of idle.slice(0, 2)) {
    const st = s.staff.find((x) => x.id === b.staffId)!;
    try {
      const r = callNext(s, { role: 'barber', name: st.name, businessId: st.businessId, staffId: st.id }, st.id);
      results.push(`${st.name} → ${r.called ?? 'nobody (' + r.note + ')'}`);
    } catch (e) {
      results.push(`${st.name} → rejected: ${(e as Error).message}`);
    }
  }
  log(s, { businessId: l.businessId, locationId: l.id, kind: 'sim', level: 'info', text: `Simultaneous "Call next" at the same instant: ${results.join(' · ')}` });
  return results;
}

export function fakeBookingAttack(s: SimState, locId: string) {
  const l = loc(s, locId);
  const phone = randomPhone();
  const results: string[] = [];
  const svc = s.services.find((x) => x.businessId === l.businessId && x.active)!;
  for (let i = 0; i < 6; i++) {
    const date = addDays(dayKey(now(s)), 1 + (i % 3));
    const slot = reservationSlots(s, l, date, svc.durationMin, now(s)).find((x) => x.available);
    if (!slot) continue;
    try {
      const t = bookReservation(s, { role: 'customer', name: 'Bot' }, { locationId: l.id, name: 'Test User', phone, partySize: 1, serviceIds: [svc.id], date, start: slot.start });
      t.sim = { travelMin: 10, noShow: true, lateBy: 0, respondsToWa: false };
      results.push(`${t.code} held (unconfirmed)`);
    } catch (e) {
      results.push(`blocked: ${(e as Error).message}`);
    }
  }
  log(s, { businessId: l.businessId, locationId: l.id, kind: 'sim', level: 'warn', text: `Fake booking attack from ${phone}: ${results.join(' · ')}` });
}

export function busyDay(s: SimState, locId: string) {
  const l = loc(s, locId);
  l.autopilot = { customers: true, barbers: true, intensity: 1.8 };
  return generateCustomers(s, locId, 8, 'mixed');
}

export function runScenario(s: SimState, id: string) {
  const osu = s.locations.find((l) => l.slug === 'osu')!;
  const legon = s.locations.find((l) => l.slug === 'east-legon')!;
  s.scenario = id;
  switch (id) {
    case 'rush':
      osu.autopilot = { customers: true, barbers: true, intensity: 1.9 };
      generateCustomers(s, osu.id, 10, 'mixed');
      generateBookings(s, osu.id, 3, 0);
      break;
    case 'shortage':
      staffSick(s, osu.id);
      try { staffSick(s, osu.id); } catch { /* only one left */ }
      generateCustomers(s, osu.id, 6, 'remote');
      break;
    case 'fake':
      fakeBookingAttack(s, osu.id);
      break;
    case 'outage':
      setOutage(s, osu.id, true);
      break;
    case 'gateway':
      setGatewayOutage(s, 'whatsapp', true);
      s.sim.failureRates.push = 0.3;
      generateCustomers(s, osu.id, 4, 'remote');
      break;
    case 'closure':
      closeToday(s, SIM, legon.id, 'Power outage (ECG) in the area');
      break;
    case 'renewals': {
      const actives = s.businesses.filter((b) => b.subscription.status === 'active' && b.status === 'active').slice(0, 3);
      actives.forEach((b, i) => {
        b.subscription.periodEnd = now(s) + (i + 1) * 5 * MIN;
        b.subscription.autoRenew = true;
        b.subscription.momo ??= { network: pick(['MTN', 'Telecel', 'AT'] as const), phone: b.ownerPhone };
        if (i === 1) b.subscription.forceNextRenewalFail = true;
      });
      break;
    }
    case 'lifecycle': {
      const b = registerBusiness(s, SIM, { name: 'Demo Cuts ' + randInt(10, 99), ownerName: 'Ama Owusu', ownerPhone: '05' + String(randInt(10000000, 99999999)), email: 'demo@example.com', city: 'Accra', locationName: 'Spintex', address: 'Spintex Road, near Shell' });
      log(s, { businessId: b.id, kind: 'sim', level: 'info', text: `Lifecycle scenario: open Business Owner → ${b.name} and follow the onboarding checklist` });
      return b.id;
    }
  }
  log(s, { kind: 'sim', level: 'info', text: `Scenario started: ${id}` });
  return null;
}

export const SCENARIOS = [
  { id: 'rush', title: 'Saturday rush', desc: 'Fadez Osu at 1.9× demand with walk-ins, remote joins and same-day bookings.' },
  { id: 'shortage', title: 'Staff shortage', desc: 'Two Osu barbers call in sick — watch ETAs stretch and at-risk alerts go out.' },
  { id: 'fake', title: 'Fake booking attack', desc: 'One number tries 6 bookings. Limits block it; unconfirmed holds auto-release.' },
  { id: 'outage', title: 'Shop internet outage', desc: 'Osu barbers go offline. Actions queue locally and sync with conflict checks.' },
  { id: 'gateway', title: 'WhatsApp gateway down', desc: 'WhatsApp fails and push is flaky — watch fallbacks and failure stats.' },
  { id: 'closure', title: 'Unexpected closure', desc: 'East Legon closes (power cut). Queue cancelled with apology, bookings asked to rebook.' },
  { id: 'renewals', title: 'Renewal run', desc: '3 active subscriptions renew in the next 15 min — one MoMo debit fails (dunning).' },
  { id: 'lifecycle', title: 'New business lifecycle', desc: 'Registers a new shop on trial so you can onboard, serve, subscribe and renew.' },
];

export const SIM_ACTOR = SIM;
export { HOUR };

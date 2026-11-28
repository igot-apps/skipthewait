// Minute-by-minute processing: timers, reservations, notifications, day rollover and autopilot behaviour.
import type { Actor, Location, SimState, Ticket } from './types';
import { biz, history, log, now, planOf, access } from './ctx';
import { processSubscriptions } from './billing';
import { notifyCustomer, openWaWindow } from './notify';
import { barberSlots, chooseNext, isClosedToday, isOpenNow, project, reservationSlots, shiftFor, todayHours } from './queue';
import { ACTIVE, addStrike, bookReservation, callNext, clockIn, clockOut, completeService, confirmReservation, customerAction, joinQueue, missedTurn, setBreak, startService } from './cmdQueue';
import { DAY, HOUR, MIN, addDays, chance, dayKey, fmtTime, inMins, minutesOfDay, poisson, rand, randInt, randomName, randomPhone, uid, weekday } from './util';

const SYSTEM: Actor = { role: 'platform_owner', name: 'System' };

export function runMinute(s: SimState) {
  const n = now(s);
  if (minutesOfDay(n) === 0) dayRollover(s);
  processSubscriptions(s);
  for (const l of s.locations) {
    if (l.status !== 'active') continue;
    const b = s.businesses.find((x) => x.id === l.businessId);
    if (!b) continue;
    try {
      processLocation(s, l);
      if (access(b) !== 'blocked' && !s.settings.maintenance.enabled) autopilot(s, l);
    } catch (e) {
      log(s, { businessId: l.businessId, locationId: l.id, kind: 'system', level: 'error', text: `Processor error: ${(e as Error).message}` });
    }
  }
}

function processLocation(s: SimState, l: Location) {
  const n = now(s);
  const key = dayKey(n);
  const pol = l.policy;
  const mine = s.tickets.filter((t) => t.locationId === l.id && ACTIVE.includes(t.status));

  for (const t of mine) {
    // unconfirmed bookings are released
    if (t.status === 'pending_confirmation' && t.confirmBy && n > t.confirmBy) {
      t.status = 'cancelled';
      t.cancelledBy = 'system';
      t.cancelReason = 'Not confirmed in time';
      history(t, n, 'Released — booking not confirmed');
      notifyCustomer(s, t, 'booking_released', `Booking ${t.code} released`, 'We did not receive your confirmation, so the slot was released for other customers.');
      log(s, { businessId: l.businessId, locationId: l.id, kind: 'booking', level: 'warn', text: `${t.code} released — not confirmed (possible fake booking)` });
      continue;
    }
    if (t.type === 'reservation' && t.scheduledStart) {
      // reminders
      if (t.status === 'scheduled' && !t.notified.dayBefore && t.date === addDays(key, 1) && minutesOfDay(n) >= 18 * 60) {
        t.notified.dayBefore = true;
        notifyCustomer(s, t, 'reminder', 'Reminder: booking tomorrow', `${l.name} at ${fmtTime(t.scheduledStart)}. Reply CANCEL if you can't make it.`);
      }
      if (t.status === 'scheduled' && t.date === key) {
        t.status = 'waiting';
        t.protected = true;
      }
      if (t.status === 'waiting' && !t.notified.hourBefore && t.scheduledStart - n <= HOUR && t.scheduledStart > n) {
        t.notified.hourBefore = true;
        notifyCustomer(s, t, 'reminder', 'See you soon', `Your booking ${t.code} is at ${fmtTime(t.scheduledStart)}. Check in when you arrive.`);
      }
      if (t.status === 'waiting' && t.protected && !t.arrived && n > t.scheduledStart + pol.reservationLateToleranceMin * MIN) {
        t.protected = false;
        t.sortKey = n;
        history(t, n, 'Late — reservation priority released, moved to regular queue');
        notifyCustomer(s, t, 'resv_late', 'Your reserved slot was released', `You're more than ${pol.reservationLateToleranceMin} min late, so you're now in the regular queue. We'll still serve you if you arrive by ${fmtTime(t.scheduledStart + pol.reservationNoShowMin * MIN)}.`);
        log(s, { businessId: l.businessId, locationId: l.id, kind: 'booking', level: 'warn', text: `${t.code} late — reservation priority released to walk-ins` });
      }
      if (t.status === 'waiting' && !t.arrived && !t.summonedAt && n > t.scheduledStart + pol.reservationNoShowMin * MIN) {
        t.status = 'no_show';
        addStrike(s, t);
        history(t, n, 'Reservation no-show');
        notifyCustomer(s, t, 'no_show', 'Booking marked as no-show', `We didn't see you for booking ${t.code}. Repeated no-shows disable booking for your number.`);
        log(s, { businessId: l.businessId, locationId: l.id, kind: 'booking', level: 'warn', text: `${t.code} ${t.name} reservation no-show` });
        continue;
      }
    }
    if (t.status === 'waiting' && t.graceUntil && !t.arrived && n >= t.graceUntil) missedTurn(s, t);
  }

  // Unexpected break overrun alert
  for (const b of Object.values(s.barbers)) {
    if (b.locationId === l.id && b.status === 'break' && b.breakUntil && n >= b.breakUntil + 10 * MIN && n < b.breakUntil + 11 * MIN) {
      const st = s.staff.find((x) => x.id === b.staffId);
      log(s, { businessId: l.businessId, locationId: l.id, kind: 'queue', level: 'warn', text: `${st?.name} is 10 min past break end` });
    }
  }

  const h = todayHours(l, n);
  // End of day: 60 min after closing, unserved tickets are closed out politely.
  if (h && n === h.close + 60 * MIN) endOfDay(s, l, 'The shop has closed for today. Sorry we could not serve you — please join again tomorrow.');

  if (l.outage) return; // customers see stale data; no fresh projections while the shop is offline
  const proj = project(s, l, n);
  for (const t of s.tickets) {
    if (t.locationId !== l.id || t.status !== 'waiting' || t.date !== key) continue;
    const p = proj.get(t.id);
    if (!p) continue;
    if (p.atRisk && !t.notified.atRisk && !t.arrived) {
      t.notified.atRisk = true;
      notifyCustomer(s, t, 'at_risk', 'We may not reach you today', `The shop is short-staffed and may not serve everyone before closing. You can keep your place, rebook, or cancel.`);
      continue;
    }
    if (p.start === null) continue;
    if (!t.arrived && !t.notified.leaveNow && t.type !== 'walkin' && p.start - n <= t.leadMinutes * MIN && !t.summonedAt) {
      t.notified.leaveNow = true;
      t.notified.almost = true;
      notifyCustomer(s, t, 'leave_now', 'Time to head over', `Your turn is in about ${inMins(p.start, n)} min (${p.ahead} ahead). Leave now to arrive on time.`);
    } else if (!t.notified.almost && p.ahead <= l.policy.notifyAtPeopleAhead && p.ahead > 0) {
      t.notified.almost = true;
      notifyCustomer(s, t, 'almost', 'Almost your turn', `Only ${p.ahead} ${p.ahead === 1 ? 'person' : 'people'} ahead of you at ${l.name}.`);
    }
    if (t.notified.lastEta !== undefined && Math.abs(p.start - t.notified.lastEta) >= 15 * MIN && !t.arrived) {
      const later = p.start > t.notified.lastEta;
      notifyCustomer(s, t, 'eta_update', later ? 'Delay update' : 'Moving faster', `New estimated time: ${fmtTime(p.start)} (${later ? 'later' : 'earlier'} than before).`);
      t.notified.lastEta = p.start;
      if (!later) t.notified.leaveNow = false;
    } else if (t.notified.lastEta === undefined) t.notified.lastEta = p.start;
  }
}

export function endOfDay(s: SimState, l: Location, message: string) {
  const n = now(s);
  const key = dayKey(n);
  let count = 0;
  for (const t of s.tickets) {
    if (t.locationId !== l.id || t.date !== key || !['waiting', 'called'].includes(t.status)) continue;
    t.status = 'cancelled';
    t.cancelledBy = 'shop';
    t.cancelReason = message;
    history(t, n, 'Closed out at end of day');
    notifyCustomer(s, t, 'shop_closed', 'Shop closed', message);
    count++;
  }
  for (const b of Object.values(s.barbers)) {
    if (b.locationId !== l.id) continue;
    if (b.ticketId) {
      const t = s.tickets.find((x) => x.id === b.ticketId);
      if (t && t.status === 'serving') {
        t.status = 'done';
        t.completedAt = n;
      }
    }
    b.status = 'offline';
    b.ticketId = null;
    b.since = n;
  }
  if (count) log(s, { businessId: l.businessId, locationId: l.id, kind: 'queue', level: 'warn', text: `End of day: ${count} unserved ticket(s) closed with apology` });
}

function dayRollover(s: SimState) {
  const n = now(s);
  const yesterday = dayKey(n - DAY);
  for (const l of s.locations) {
    const ts = s.tickets.filter((t) => t.locationId === l.id && t.date === yesterday);
    if (!ts.length || s.dailyStats.some((d) => d.locationId === l.id && d.date === yesterday)) continue;
    const done = ts.filter((t) => t.status === 'done');
    s.dailyStats.push({
      date: yesterday, businessId: l.businessId, locationId: l.id, served: done.length,
      noShows: ts.filter((t) => t.status === 'no_show').length, cancelled: ts.filter((t) => t.status === 'cancelled').length,
      waitTotal: done.reduce((a, t) => a + Math.max(0, ((t.startedAt ?? t.createdAt) - (t.arrivedAt ?? t.createdAt)) / MIN), 0),
      revenue: done.reduce((a, t) => a + t.price, 0), remote: ts.filter((t) => t.type === 'remote').length, walkin: ts.filter((t) => t.type === 'walkin').length,
      reservations: ts.filter((t) => t.type === 'reservation').length,
      notifications: s.notifications.filter((x) => x.businessId === l.businessId && dayKey(x.at) === yesterday && x.channel !== 'in_app').length,
    });
    l.counter.date = dayKey(n);
    l.counter.n = 0;
  }
  const cutoff = dayKey(n - 2 * DAY);
  s.tickets = s.tickets.filter((t) => t.date >= cutoff || ACTIVE.includes(t.status));
  const used = new Set(s.tickets.map((t) => t.deviceId));
  s.devices = s.devices.filter((d) => !d.id.startsWith('simdev') || used.has(d.id));
  for (const l of s.locations) if (l.closure && l.closure.date < dayKey(n)) l.closure = null;
  // monthly SMS allowance reset
  if (new Date(n).getUTCDate() === 1) for (const b of s.businesses) b.smsUsed = 0;
  log(s, { kind: 'system', level: 'info', text: `Day rollover → ${dayKey(n)}. Daily stats archived.` });
}

// ───────────── Autopilot: simulated customers and barbers ─────────────

const CURVE: [number, number][] = [[8, 0.5], [10, 0.9], [13, 0.75], [15, 1.1], [19, 0.6], [24, 0.3]];
const curve = (hour: number) => CURVE.find(([h]) => hour < h)?.[1] ?? 0.3;

export function newSimDevice(s: SimState, phone: string, name: string) {
  const id = 'simdev' + uid();
  const platform = chance(0.72) ? 'android' : 'iphone';
  s.devices.push({ id, label: name, platform, push: platform === 'android' ? (chance(0.7) ? 'granted' : 'denied') : 'default', installed: false, phone, name, createdAt: now(s) });
  return id;
}

export function generateCustomer(s: SimState, l: Location, mode: 'remote' | 'onsite', opts: { noShow?: boolean; lateBy?: number; party?: number } = {}) {
  const services = s.services.filter((x) => x.businessId === l.businessId && x.active);
  if (!services.length) return null;
  const main = services[Math.floor(Math.random() ** 1.6 * services.length)];
  const ids = [main.id];
  if (chance(0.15) && services.length > 2) {
    const extra = services.find((x) => x.id !== main.id && x.durationMin <= 20);
    if (extra) ids.push(extra.id);
  }
  const phone = randomPhone();
  const name = randomName();
  const deviceId = mode === 'remote' ? newSimDevice(s, phone, name) : undefined;
  const plan = planOf(s, biz(s, l.businessId));
  if (mode === 'remote' && plan.features.whatsapp && chance(s.sim.waOptInRate)) openWaWindow(s, phone);
  const t = joinQueue(s, { role: 'customer', name, deviceId }, {
    locationId: l.id, mode, name, phone: mode === 'remote' || chance(0.5) ? phone : undefined, deviceId,
    partySize: opts.party ?? (chance(0.08) ? randInt(2, 3) : 1), serviceIds: ids, leadMinutes: [10, 15, 20, 30][randInt(0, 3)], wantPush: true,
  });
  if (mode === 'remote') {
    t.sim = { travelMin: randInt(5, 30), noShow: opts.noShow ?? chance(s.sim.noShowRate), lateBy: opts.lateBy ?? (chance(s.sim.lateRate) ? randInt(5, 25) : 0) };
    t.leadMinutes = Math.max(t.leadMinutes, t.sim.travelMin);
  }
  return t;
}

export function generateReservation(s: SimState, l: Location, date: string, opts: { confirm?: boolean; noShow?: boolean; lateBy?: number } = {}) {
  const services = s.services.filter((x) => x.businessId === l.businessId && x.active);
  const svc = services[randInt(0, Math.min(2, services.length - 1))];
  const slots = reservationSlots(s, l, date, svc.durationMin, now(s)).filter((x) => x.available);
  if (!slots.length) return null;
  const slot = slots[randInt(0, slots.length - 1)];
  const phone = randomPhone();
  const name = randomName();
  const t = bookReservation(s, { role: 'customer', name }, { locationId: l.id, name, phone, partySize: 1, serviceIds: [svc.id], date, start: slot.start, leadMinutes: 20 });
  t.sim = { travelMin: randInt(5, 25), noShow: opts.noShow ?? chance(s.sim.noShowRate * 0.6), lateBy: opts.lateBy ?? (chance(s.sim.lateRate) ? randInt(5, 30) : randInt(-15, 3)), respondsToWa: opts.confirm ?? chance(0.88) };
  if (opts.confirm !== false && t.sim.respondsToWa) {
    openWaWindow(s, phone);
    t.channels.whatsapp = true;
    confirmReservation(s, t.id, undefined, true);
  }
  return t;
}

function autopilot(s: SimState, l: Location) {
  const n = now(s);
  const ap = l.autopilot;
  if (!ap.customers && !ap.barbers) return;
  const open = isOpenNow(l, n);
  const h = todayHours(l, n);

  if (ap.customers) {
    // arrivals
    if (open && h && n < h.close - 40 * MIN && !isClosedToday(l, n)) {
      const onDuty = Math.max(1, barberSlots(s, l, n).length);
      const dayFactor = [0.8, 0.85, 0.85, 0.9, 1, 1.2, 1.35][weekday(n)];
      const lambda = (onDuty * 1.45 * curve(new Date(n).getUTCHours()) * dayFactor * ap.intensity) / 60;
      const k = poisson(lambda);
      for (let i = 0; i < k; i++) {
        try {
          generateCustomer(s, l, chance(0.55) ? 'remote' : 'onsite');
        } catch (e) {
          if (chance(0.2)) log(s, { businessId: l.businessId, locationId: l.id, kind: 'sim', level: 'info', text: `Simulated customer turned away: ${(e as Error).message}` });
        }
      }
    }
    // remote customers travel & arrive; reservations arrive around their time
    const proj = l.outage ? null : project(s, l, n);
    for (const t of s.tickets) {
      if (t.locationId !== l.id || t.status !== 'waiting' || t.arrived || !t.sim) continue;
      if (t.sim.noShow) continue;
      if (t.type === 'reservation') {
        const arriveAt = t.scheduledStart! + t.sim.lateBy * MIN;
        if (n >= arriveAt && open) customerAction(s, { role: 'customer', name: t.name }, t.id, 'arrived');
        continue;
      }
      if (t.sim.leaveAt === undefined) {
        const p = proj?.get(t.id);
        const trigger = t.summonedAt || t.notified.leaveNow || (p && p.start !== null && p.start - n <= (t.sim.travelMin + 5) * MIN);
        if (trigger) {
          t.sim.leaveAt = n + randInt(0, 3) * MIN;
          t.sim.arriveAt = t.sim.leaveAt + (t.sim.travelMin + t.sim.lateBy) * MIN;
          customerAction(s, { role: 'customer', name: t.name }, t.id, 'on_my_way', t.sim.travelMin);
          if (t.sim.lateBy > 8 && chance(0.6)) customerAction(s, { role: 'customer', name: t.name }, t.id, 'late', t.sim.lateBy);
        }
      } else if (t.sim.arriveAt && n >= t.sim.arriveAt && open) customerAction(s, { role: 'customer', name: t.name }, t.id, 'arrived');
    }
  }

  if (ap.barbers && !l.outage) {
    const key = dayKey(n);
    const staff = s.staff.filter((x) => x.businessId === l.businessId && x.status === 'active');
    for (const st of staff) {
      const sh = shiftFor(st, l.id, key);
      const b = s.barbers[st.id];
      const actor: Actor = { role: 'barber', name: st.name, businessId: st.businessId, staffId: st.id };
      try {
        if ((!b || b.status === 'offline') && sh && n >= sh.start && n < sh.end - 30 * MIN && open && (!b || b.locationId === l.id || b.status === 'offline')) {
          clockIn(s, actor, st.id, l.id);
          continue;
        }
        if (!b || b.locationId !== l.id || b.status === 'offline') continue;
        if (b.status === 'break') {
          if (b.breakUntil && n >= b.breakUntil + randInt(0, 4) * MIN) setBreak(s, actor, st.id, null);
          continue;
        }
        if (b.status === 'available') {
          if (!sh || n >= sh.end || !open) {
            clockOut(s, actor, st.id);
            continue;
          }
          const waiting = s.tickets.filter((t) => t.locationId === l.id && t.status === 'waiting' && t.date === key).length;
          if (waiting < 2 && chance(0.004) && n - b.since > 90 * MIN) {
            setBreak(s, actor, st.id, [15, 20, 30][randInt(0, 2)]);
            continue;
          }
          const choice = chooseNext(s, l, st.id, n);
          if (choice.ticket || choice.summon.some((x) => !x.summonedAt)) callNext(s, actor, st.id);
          continue;
        }
        if (b.status === 'calling' && b.ticketId) {
          if (n - b.since >= MIN) {
            startService(s, actor, st.id);
            const t = s.tickets.find((x) => x.id === b.ticketId)!;
            const prolonged = chance(0.05) ? rand(1.6, 2.2) : rand(0.8, 1.25);
            s.barbers[st.id].plannedEnd = n + Math.round(t.expectedMin * st.speed * prolonged) * MIN;
          }
          continue;
        }
        if (b.status === 'serving' && b.plannedEnd && n >= b.plannedEnd) completeService(s, actor, st.id);
        else if (b.status === 'serving' && !b.plannedEnd) {
          const t = s.tickets.find((x) => x.id === b.ticketId);
          b.plannedEnd = (t?.startedAt ?? n) + Math.round((t?.expectedMin ?? 30) * st.speed) * MIN;
        }
      } catch (e) {
        void e;
      }
    }
  }
}

export function catchUp(s: SimState, target: number) {
  const maxSteps = 4 * 1440;
  let steps = 0;
  while (s.clock.processedTo + MIN <= target && steps < maxSteps) {
    s.clock.processedTo = Math.floor(s.clock.processedTo / MIN) * MIN + MIN;
    runMinute(s);
    steps++;
  }
  if (steps >= maxSteps) s.clock.processedTo = target;
  else s.clock.processedTo = Math.max(s.clock.processedTo, target);
}

export { SYSTEM, ACTIVE as ACTIVE_STATUSES };
export type { Ticket };

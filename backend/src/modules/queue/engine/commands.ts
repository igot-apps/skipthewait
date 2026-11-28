// Queue commands. Each one mutates a LocState loaded under the location's lock; state.ts saves the result.
// Ported from simulation/src/engine/cmdQueue.ts and tick.ts (processLocation / endOfDay).
import { randomBytes, randomInt } from 'crypto';
import type { BarberLive, LocState, NotifyIntent, Staff, Ticket, TicketType } from './types';
import { QueueError } from './types';
import { ACTIVE, byKey, chooseNext, estimateNewJoin, isClosedToday, isOpenNow, project, reservationSlots, todayHours, waitingToday } from './queue';
import { HOUR, MIN, addDays, dayKey, fmtDate, fmtTime, inMins, minutesOfDay } from './time';

export const newId = () => 't' + randomBytes(9).toString('base64url');
const newToken = () => randomBytes(18).toString('base64url');

// ───────────── helpers ─────────────

export function history(t: Ticket, at: number, text: string) {
  t.history.push({ at, text });
  t.rev++;
}
const log = (s: LocState, level: 'info' | 'success' | 'warn' | 'error', text: string, kind = 'queue') =>
  s.out.events.push({ businessId: s.business.id, locationId: s.location.id, kind, level, text });
const notify = (s: LocState, t: Ticket, kind: string, title: string, body: string) =>
  s.out.notify.push({ audience: 'customer', kind, title, body, ticketId: t.id, locationId: s.location.id, businessId: s.business.id });
const notifyStaff = (s: LocState, audience: NotifyIntent['audience'], kind: string, title: string, body: string) =>
  s.out.notify.push({ audience, kind, title, body, locationId: s.location.id, businessId: s.business.id });

const ticket = (s: LocState, id: string) => {
  const t = s.tickets.find((x) => x.id === id);
  if (!t) throw new QueueError('Ticket not found');
  return t;
};
const staffOf = (s: LocState, id: string): Staff => {
  const st = s.staff.find((x) => x.id === id);
  if (!st) throw new QueueError('Staff member not found');
  return st;
};
function live(s: LocState, staffId: string): BarberLive {
  const b = s.barbers[staffId];
  if (!b || b.status === 'offline') throw new QueueError('Clock in first');
  if (b.locationId !== s.location.id) throw new QueueError('You are clocked in at another location');
  return b;
}

function nextCode(s: LocState, type: TicketType) {
  const c = s.location.counter;
  if (type === 'reservation') {
    c.r++;
    return 'R-' + String(c.r).padStart(3, '0');
  }
  const key = dayKey(s.now);
  if (c.date !== key) {
    c.date = key;
    c.n = 0;
  }
  c.n++;
  return (type === 'walkin' ? 'W-' : 'A-') + String(c.n).padStart(3, '0');
}

function servicesFor(s: LocState, ids: string[], party: number) {
  const svc = s.services.filter((x) => ids.includes(x.id) && x.active);
  if (!svc.length) throw new QueueError('Choose at least one service');
  return { expectedMin: svc.reduce((a, b) => a + b.durationMin, 0) * party, price: svc.reduce((a, b) => a + b.price, 0) * party };
}

const pushCapable = (s: LocState, deviceId?: string) => {
  const d = deviceId ? s.ctx.devices[deviceId] : undefined;
  return !!d && d.push === 'granted' && (d.platform !== 'iphone' || d.installed);
};

export interface JoinInput {
  mode: 'remote' | 'onsite';
  name: string;
  phone?: string;
  partySize: number;
  serviceIds: string[];
  leadMinutes?: number;
  deviceId?: string;
  wantPush?: boolean;
  wantSms?: boolean;
}

function baseTicket(s: LocState, type: TicketType, input: JoinInput, date: string): Ticket {
  const n = s.now;
  const { expectedMin, price } = servicesFor(s, input.serviceIds, input.partySize);
  return {
    id: newId(), accessToken: newToken(), code: nextCode(s, type), businessId: s.business.id, locationId: s.location.id, date, type, status: 'waiting',
    name: input.name.trim(), phone: input.phone || undefined, deviceId: input.deviceId, partySize: input.partySize, serviceIds: input.serviceIds,
    expectedMin, price, createdAt: n, sortKey: n, rev: 0, arrived: type === 'walkin', arrivedAt: type === 'walkin' ? n : undefined,
    leadMinutes: input.leadMinutes ?? s.location.policy.defaultLeadMinutes,
    channels: { push: false, whatsapp: false, sms: !!input.wantSms },
    requeues: 0, voluntaryMoves: 0, notified: {}, flags: [], history: [],
  };
}

const findDuplicate = (s: LocState, phone?: string, deviceId?: string) =>
  s.tickets.find((t) => ['waiting', 'called', 'serving'].includes(t.status) && t.date === dayKey(s.now) && ((phone && t.phone === phone) || (deviceId && t.deviceId === deviceId)));

// Only reopen an existing ticket for the device that created it — a phone number alone must never hand out someone else's ticket.
const sameDevice = (t: { deviceId?: string | null }, deviceId?: string) => !!deviceId && t.deviceId === deviceId;
const OTHER_DEVICE_TICKET = 'This phone number already has an active ticket here. Open it from "My tickets" on the phone that joined, or from the SMS/WhatsApp link you received.';
const OTHER_DEVICE_BOOKING = 'This phone number already has a booking on this date. Open it from "My tickets" on the phone that booked, or from the SMS/WhatsApp link you received.';

const assertOperable = (s: LocState) => {
  if (s.business.blocked) throw new QueueError(s.business.blocked);
};

// ───────────── customer commands ─────────────

/** Join today's queue: remotely by a customer, on-site by a customer, or added at the counter by staff (`by`). */
export function joinQueue(s: LocState, input: JoinInput, by?: { name: string }): Ticket {
  const l = s.location;
  const n = s.now;
  const staffAdd = !!by;
  assertOperable(s);
  if (!input.name.trim()) throw new QueueError('Please enter a name');
  if (input.partySize < 1 || input.partySize > 6) throw new QueueError('Group size must be 1–6');
  if (isClosedToday(l, n)) throw new QueueError(`${l.name} is closed today: ${l.closure!.reason}`);
  if (!isOpenNow(l, n)) throw new QueueError(`${l.name} is not open right now.`);
  const remote = input.mode === 'remote' && !staffAdd;
  if (!staffAdd) {
    if (remote && l.paused) throw new QueueError('The shop has paused remote joining. You can still join at the shop.');
    if (!input.phone && remote) throw new QueueError('A phone number is required to join remotely');
    const dup = findDuplicate(s, input.phone, input.deviceId);
    if (dup) throw sameDevice(dup, input.deviceId)
      ? new QueueError(`You already have an active ticket (${dup.code}) here.`, { accessToken: dup.accessToken })
      : new QueueError(OTHER_DEVICE_TICKET);
    if (input.deviceId) {
      const today = s.tickets.filter((t) => t.deviceId === input.deviceId && t.date === dayKey(n) && t.type !== 'reservation').length;
      if (today >= l.policy.maxTicketsPerDevicePerDay) throw new QueueError('Daily ticket limit for this device reached. Please join at the shop.');
    }
    if (remote && input.phone && (s.ctx.strikes[input.phone] ?? 0) >= l.policy.noShowStrikeLimit) {
      throw new QueueError('Remote joining is unavailable for this number after repeated missed turns. Please join at the shop.');
    }
    if (waitingToday(s, n).length >= l.policy.maxQueueLength) throw new QueueError('The queue is full right now. Please try again shortly.');
    if (remote && s.ctx.monthTickets >= s.business.limits.monthlyTickets) throw new QueueError('Online joining is temporarily unavailable at this shop.');
    if (remote) {
      const est = estimateNewJoin(s, n, 30);
      const h = todayHours(l, n)!;
      if (est.start === null || est.start > h.close - l.policy.remoteJoinCutoffMin * MIN) {
        throw new QueueError("Today's remote queue is full — the shop can't serve more remote customers before closing. Book another day or join at the shop.", { full: true });
      }
    }
  }
  const t = baseTicket(s, remote ? 'remote' : 'walkin', input, dayKey(n));
  if (input.mode === 'onsite') {
    t.arrived = true;
    t.arrivedAt = n;
  }
  const device = input.deviceId ? s.ctx.devices[input.deviceId] : undefined;
  if (device && input.phone && !device.phone) s.out.deviceUpdates[device.id] = { phone: input.phone };
  t.channels.push = !!input.wantPush && pushCapable(s, input.deviceId);
  t.channels.whatsapp = !!t.phone && s.ctx.waOpen.has(t.phone) && s.business.features.whatsapp;
  history(t, n, staffAdd ? `Added by ${by!.name} at the counter` : remote ? 'Joined remotely' : 'Joined at the shop');
  s.tickets.push(t);
  s.ctx.monthTickets++;
  const p = project(s, n).get(t.id);
  t.notified.lastEta = p?.start ?? undefined;
  notify(s, t, 'joined', `You're in! Ticket ${t.code}`, `${s.business.name} · ${l.name}. ${p ? `${p.ahead} ahead of you` : ''}${p?.start ? `, est. ${fmtTime(p.start)}` : ''}.`);
  log(s, 'info', `${t.code} ${t.name}${t.partySize > 1 ? ` (+${t.partySize - 1})` : ''} joined ${remote ? 'remotely' : 'at the shop'}${staffAdd ? ` (added by ${by!.name})` : ''}`);
  return t;
}

export interface BookInput extends Omit<JoinInput, 'mode'> { date: string; start: number }

export function bookReservation(s: LocState, input: BookInput): Ticket {
  const l = s.location;
  const n = s.now;
  assertOperable(s);
  if (!s.business.features.bookings || !l.policy.reservationsEnabled) throw new QueueError('This shop does not take advance bookings.');
  if (!input.phone) throw new QueueError('A valid phone number is required to book');
  if (!input.name.trim()) throw new QueueError('Please enter a name');
  const maxDay = addDays(dayKey(n), s.business.limits.bookingDaysAhead);
  if (input.date > maxDay) throw new QueueError(`Bookings are open up to ${fmtDate(Date.parse(maxDay))}`);
  if (input.date < dayKey(n)) throw new QueueError('Pick a future date');
  if ((s.ctx.strikes[input.phone] ?? 0) >= l.policy.noShowStrikeLimit) throw new QueueError('Booking is unavailable for this number after repeated no-shows. Please walk in.');
  const existing = s.tickets.find((t) => t.type === 'reservation' && t.phone === input.phone && t.date === input.date && ACTIVE.includes(t.status));
  if (existing) throw sameDevice(existing, input.deviceId)
    ? new QueueError(`You already have booking ${existing.code} on this date.`, { accessToken: existing.accessToken })
    : new QueueError(OTHER_DEVICE_BOOKING);
  if (s.tickets.filter((t) => t.phone === input.phone && t.status === 'pending_confirmation').length >= 2) {
    throw new QueueError('Too many unconfirmed bookings for this number. Confirm or cancel them first.');
  }
  const { expectedMin } = servicesFor(s, input.serviceIds, input.partySize);
  const slot = reservationSlots(s, input.date, expectedMin, n).find((x) => x.start === input.start);
  if (!slot || !slot.available) throw new QueueError('That time is no longer available. Please choose another.');
  const t = baseTicket(s, 'reservation', { ...input, mode: 'remote' }, input.date);
  t.status = 'pending_confirmation';
  t.scheduledStart = input.start;
  t.sortKey = input.start;
  t.protected = false;
  t.confirmBy = n + l.policy.bookingConfirmMinutes * MIN;
  t.confirmCode = String(randomInt(1000, 10000));
  t.channels.whatsapp = s.ctx.waOpen.has(input.phone) && s.business.features.whatsapp;
  t.channels.push = !!input.wantPush && pushCapable(s, input.deviceId);
  history(t, n, `Booked for ${fmtDate(input.start)} ${fmtTime(input.start)} — awaiting confirmation`);
  s.tickets.push(t);
  // The code goes by SMS where the plan allows; otherwise the customer confirms with WhatsApp "YES".
  if (s.business.features.sms) notify(s, t, 'confirm_code', 'Booking code', `Your ${s.business.name} booking code is ${t.confirmCode}`);
  log(s, 'info', `${t.code} ${t.name} booked ${fmtDate(input.start)} ${fmtTime(input.start)} (pending confirmation)`, 'booking');
  return t;
}

function activateReservation(s: LocState, t: Ticket) {
  t.status = t.date === dayKey(s.now) ? 'waiting' : 'scheduled';
  t.protected = t.status === 'waiting' ? s.now <= t.scheduledStart! + s.location.policy.reservationLateToleranceMin * MIN : false;
  t.confirmBy = undefined;
}

export function confirmReservation(s: LocState, ticketId: string, code?: string, viaWa = false) {
  const t = ticket(s, ticketId);
  if (t.status !== 'pending_confirmation') throw new QueueError('This booking is not awaiting confirmation');
  if (!viaWa && code !== t.confirmCode) throw new QueueError('Incorrect confirmation code');
  activateReservation(s, t);
  history(t, s.now, viaWa ? 'Confirmed via WhatsApp' : 'Confirmed with SMS code');
  const l = s.location;
  notify(s, t, 'booking_confirmed', `Booking ${t.code} confirmed`, `${l.name}, ${fmtDate(t.scheduledStart!)} at ${fmtTime(t.scheduledStart!)}. Please check in on arrival. Arriving more than ${l.policy.reservationLateToleranceMin} min late releases your priority.`);
  log(s, 'success', `${t.code} confirmed for ${fmtDate(t.scheduledStart!)} ${fmtTime(t.scheduledStart!)}`, 'booking');
  return t;
}

export function placeAfter(s: LocState, t: Ticket, places: number) {
  const n = s.now;
  const normal = waitingToday(s, n).filter((x) => x.id !== t.id && !(x.type === 'reservation' && x.protected)).sort(byKey);
  let idx = normal.findIndex((x) => x.sortKey > t.sortKey);
  if (idx < 0) idx = normal.length;
  const target = idx + places - 1;
  if (target >= normal.length - 1) t.sortKey = Math.max(n, (normal[normal.length - 1]?.sortKey ?? n) + 1);
  else t.sortKey = (normal[target].sortKey + normal[target + 1].sortKey) / 2;
  t.summonedAt = undefined;
  t.graceUntil = undefined;
  t.status = 'waiting';
  t.notified.leaveNow = false;
  t.notified.almost = false;
  t.rev++;
}

const addStrike = (s: LocState, t: Ticket) => {
  if (t.phone) s.out.strikes.push(t.phone);
};

/** Grace expired without arrival: move back (per policy), else no-show. */
export function missedTurn(s: LocState, t: Ticket) {
  const l = s.location;
  const n = s.now;
  if (t.requeues < l.policy.maxRequeues) {
    t.requeues++;
    placeAfter(s, t, l.policy.requeueOffset);
    const p = project(s, n).get(t.id);
    history(t, n, `Missed turn — moved back ${l.policy.requeueOffset} places`);
    notify(s, t, 'missed', 'You missed your turn', `We moved you back ${l.policy.requeueOffset} places${p ? ` — you're now #${p.position}` : ''}. Please come to ${l.name} now. Next miss will cancel your ticket.`);
    log(s, 'warn', `${t.code} missed their turn — requeued (${t.requeues}/${l.policy.maxRequeues})`);
  } else {
    t.status = 'no_show';
    t.summonedAt = undefined;
    t.graceUntil = undefined;
    addStrike(s, t);
    history(t, n, 'Marked as no-show');
    notify(s, t, 'no_show', 'Ticket cancelled', `You missed your turn again, so ticket ${t.code} was cancelled. You're welcome to join again at the shop.`);
    log(s, 'warn', `${t.code} ${t.name} marked no-show`);
  }
}

function releaseBarberOf(s: LocState, t: Ticket) {
  for (const b of Object.values(s.barbers)) {
    if (b.ticketId === t.id) {
      b.ticketId = null;
      b.status = 'available';
      b.since = s.now;
    }
  }
}

export type CustomerAction = 'on_my_way' | 'arrived' | 'late' | 'cancel' | 'move_back';

export function customerAction(s: LocState, ticketId: string, action: CustomerAction, minutes = 10) {
  const t = ticket(s, ticketId);
  const l = s.location;
  const n = s.now;
  if (!ACTIVE.includes(t.status)) throw new QueueError('This ticket is no longer active');
  minutes = Math.min(120, Math.max(1, Math.round(minutes)));
  switch (action) {
    case 'on_my_way':
      t.onTheWayAt = n;
      t.expectedArrival = n + minutes * MIN;
      history(t, n, `On the way (~${minutes} min)`);
      break;
    case 'arrived': {
      if (t.status === 'pending_confirmation' || t.status === 'scheduled') throw new QueueError('Your booking is not for today yet');
      if (!isOpenNow(l, n)) throw new QueueError('The shop is not open right now');
      if (t.arrived) throw new QueueError('You are already checked in');
      t.arrived = true;
      t.arrivedAt = n;
      let note = 'Checked in at the shop';
      if (t.type === 'reservation') {
        const diff = Math.round((n - t.scheduledStart!) / MIN);
        if (t.protected && diff < 0) note += ` (${-diff} min early — served at booked time or earlier if a barber is free)`;
        else if (!t.protected) note += ' (late — joined regular queue)';
      }
      if (t.summonedAt) note += ' within grace period — priority kept';
      history(t, n, note);
      notifyStaff(s, 'barber', 'arrived', `${t.code} arrived`, `${t.name} checked in${t.summonedAt ? ' (was summoned)' : ''}`);
      log(s, 'info', `${t.code} checked in${t.summonedAt ? ' (summoned, within grace)' : ''}`);
      break;
    }
    case 'late':
      t.expectedArrival = n + minutes * MIN;
      history(t, n, `Running late (+${minutes} min)`);
      if (t.type === 'reservation' && t.protected && t.expectedArrival > t.scheduledStart! + l.policy.reservationLateToleranceMin * MIN) {
        notify(s, t, 'late_warning', 'Your priority may be released', `Arriving after ${fmtTime(t.scheduledStart! + l.policy.reservationLateToleranceMin * MIN)} releases your reserved slot. You'll then join the regular queue.`);
      }
      log(s, 'info', `${t.code} reports running ${minutes} min late`);
      break;
    case 'move_back':
      if (t.status !== 'waiting') throw new QueueError('Only waiting tickets can move back');
      if (t.voluntaryMoves >= 2) throw new QueueError('You can only move back twice');
      t.voluntaryMoves++;
      if (t.type === 'reservation') t.protected = false;
      placeAfter(s, t, l.policy.requeueOffset);
      history(t, n, `Moved back ${l.policy.requeueOffset} places by customer`);
      log(s, 'info', `${t.code} moved themselves back ${l.policy.requeueOffset} places`);
      break;
    case 'cancel':
      releaseBarberOf(s, t);
      t.status = 'cancelled';
      t.cancelledBy = 'customer';
      t.cancelReason = 'Cancelled by customer';
      history(t, n, 'Cancelled by customer');
      notify(s, t, 'cancelled', `Ticket ${t.code} cancelled`, 'Your ticket has been cancelled. Hope to see you soon!');
      log(s, 'info', `${t.code} cancelled by customer`);
      break;
  }
  t.rev++;
  return t;
}

export function reschedule(s: LocState, ticketId: string, date: string, start: number) {
  const t = ticket(s, ticketId);
  if (t.type !== 'reservation' || !['pending_confirmation', 'scheduled', 'waiting'].includes(t.status) || t.arrived) {
    throw new QueueError('This booking can no longer be rescheduled');
  }
  if (date < dayKey(s.now) || date > addDays(dayKey(s.now), s.business.limits.bookingDaysAhead)) throw new QueueError('Pick a date within the booking window');
  const slot = reservationSlots(s, date, t.expectedMin, s.now, t.id).find((x) => x.start === start);
  if (!slot || !slot.available) throw new QueueError('That time is not available');
  const prev = t.status;
  t.date = date;
  t.scheduledStart = start;
  t.sortKey = start;
  t.notified = {};
  if (prev !== 'pending_confirmation') activateReservation(s, t);
  history(t, s.now, `Rescheduled to ${fmtDate(start)} ${fmtTime(start)}`);
  notify(s, t, 'rescheduled', `Booking ${t.code} moved`, `New time: ${fmtDate(start)} at ${fmtTime(start)}.`);
  log(s, 'info', `${t.code} rescheduled to ${fmtDate(start)} ${fmtTime(start)}`, 'booking');
  return t;
}

/**
 * Inbound WhatsApp text about one ticket (JOIN / YES / CANCEL / LATE n / STOP / STATUS).
 * Returns the reply to send back. The message itself opens the free 24-hour window (handled by the caller).
 */
export function waInbound(s: LocState, ticketId: string, text: string): string {
  const t = ticket(s, ticketId);
  const n = s.now;
  const up = text.trim().toUpperCase();
  const l = s.location;
  if (!ACTIVE.includes(t.status)) return `Ticket ${t.code} is no longer active. Open the shop link to join again.`;
  if (up.startsWith('JOIN')) {
    if (!s.business.features.whatsapp) return 'WhatsApp updates are not available for this shop.';
    t.channels.whatsapp = true;
    history(t, n, 'WhatsApp updates enabled');
    if (t.status === 'pending_confirmation') return `Hi ${t.name.split(' ')[0]}! Reply *YES* to confirm booking ${t.code} on ${fmtDate(t.scheduledStart!)} at ${fmtTime(t.scheduledStart!)}.`;
    const p = project(s, n).get(t.id);
    return `✅ You'll get updates for ticket *${t.code}* at ${l.name}.${p?.start ? ` You're #${p.position}, est. ${fmtTime(p.start)}.` : ''}\nReply STATUS, LATE, CANCEL or STOP anytime.`;
  }
  if (up.startsWith('YES')) {
    if (t.status !== 'pending_confirmation') return 'Nothing to confirm right now.';
    t.channels.whatsapp = true;
    confirmReservation(s, t.id, undefined, true);
    return `✅ Booking ${t.code} confirmed for ${fmtDate(t.scheduledStart!)} at ${fmtTime(t.scheduledStart!)}.`;
  }
  if (up.startsWith('CANCEL')) {
    customerAction(s, t.id, 'cancel');
    return `Ticket ${t.code} cancelled. Hope to see you soon!`;
  }
  if (up.startsWith('LATE')) {
    const m = parseInt(up.replace(/\D/g, '') || '10', 10);
    customerAction(s, t.id, 'late', m);
    return `Noted — we've told the shop you're ~${Math.min(120, Math.max(1, m))} min late.`;
  }
  if (up.startsWith('STOP')) {
    t.channels.whatsapp = false;
    history(t, n, 'WhatsApp updates stopped');
    return 'WhatsApp updates stopped. Your ticket is still active.';
  }
  if (up.startsWith('STATUS') || up.startsWith('HI')) {
    if (t.status === 'scheduled' || t.status === 'pending_confirmation') {
      return `Booking ${t.code}: ${fmtDate(t.scheduledStart!)} ${fmtTime(t.scheduledStart!)} (${t.status === 'scheduled' ? 'confirmed' : 'awaiting YES'}).`;
    }
    const p = project(s, n).get(t.id);
    return `Ticket ${t.code}: ${t.status === 'waiting' ? `#${p?.position ?? '?'}, ${p?.ahead ?? '?'} ahead${p?.start ? `, est. ${fmtTime(p.start)} (${inMins(p.start, n)} min)` : ''}` : t.status}.`;
  }
  return 'Commands: STATUS · LATE 10 · CANCEL · STOP';
}

// ───────────── barber commands ─────────────

function saveUndo(s: LocState, staffId: string, label: string, t: Ticket, b: BarberLive) {
  s.undo[staffId] = { staffId, at: Date.now(), label, ticket: structuredClone(t), barber: structuredClone(b), afterRev: -1 };
}
function sealUndo(s: LocState, staffId: string, t: Ticket) {
  const u = s.undo[staffId];
  if (u) u.afterRev = t.rev;
}

export function clockIn(s: LocState, staffId: string) {
  const st = staffOf(s, staffId);
  const l = s.location;
  if (st.status !== 'active') throw new QueueError('Staff account is not active');
  if (!st.locationIds.includes(l.id) && !st.extraShifts.some((x) => x.locationId === l.id && x.date === dayKey(s.now))) throw new QueueError('Not assigned to this location');
  if (isClosedToday(l, s.now)) throw new QueueError('Shop is closed today');
  const cur = s.barbers[staffId];
  if (cur && cur.status !== 'offline' && cur.locationId !== l.id) throw new QueueError('Clock out of your other location first');
  if (cur && cur.status !== 'offline' && cur.locationId === l.id) return;
  s.barbers[staffId] = { staffId, locationId: l.id, status: 'available', ticketId: null, breakUntil: null, since: s.now };
  log(s, 'info', `${st.name} clocked in`);
}

export function clockOut(s: LocState, staffId: string) {
  const st = staffOf(s, staffId);
  const b = live(s, staffId);
  if (b.ticketId) throw new QueueError('Finish or release the current customer first');
  b.status = 'offline';
  b.breakUntil = null;
  b.since = s.now;
  log(s, 'info', `${st.name} clocked out`);
}

export function setBreak(s: LocState, staffId: string, minutes: number | null) {
  const st = staffOf(s, staffId);
  const b = live(s, staffId);
  if (minutes === null) {
    if (b.status !== 'break') throw new QueueError('Not on break');
    b.status = 'available';
    b.breakUntil = null;
    log(s, 'info', `${st.name} back from break`);
  } else {
    if (b.ticketId) throw new QueueError('Finish the current customer before a break');
    b.status = 'break';
    b.breakUntil = s.now + Math.min(120, Math.max(5, minutes)) * MIN;
    log(s, 'info', `${st.name} on ${minutes}-min break`);
  }
  b.since = s.now;
}

function callTicket(s: LocState, st: Staff, b: BarberLive, t: Ticket) {
  const n = s.now;
  if (t.status !== 'waiting') {
    const by = s.staff.find((x) => x.id === t.barberId)?.name;
    throw new QueueError(`${t.code} was already ${t.status === 'cancelled' ? 'cancelled' : `taken${by ? ' by ' + by : ''}`}. Queue refreshed.`);
  }
  saveUndo(s, st.id, `Call ${t.code}`, t, b);
  t.status = 'called';
  t.calledAt = n;
  t.barberId = st.id;
  t.graceUntil = undefined;
  history(t, n, `Called by ${st.name}`);
  b.status = 'calling';
  b.ticketId = t.id;
  b.since = n;
  notify(s, t, 'called', "It's your turn!", `Please go to ${st.name.split(' ')[0]}'s chair now.`);
  log(s, 'info', `${st.name} called ${t.code} ${t.name}`);
  sealUndo(s, st.id, t);
}

export function summon(s: LocState, t: Ticket) {
  const l = s.location;
  const n = s.now;
  t.summonedAt = n;
  t.graceUntil = n + l.policy.graceMinutes * MIN;
  history(t, n, `Summoned — ${l.policy.graceMinutes} min grace to arrive`);
  notify(s, t, 'summoned', "You're up next — come now!", `Please arrive at ${l.name} within ${l.policy.graceMinutes} min (by ${fmtTime(t.graceUntil)}) to keep your place.`);
}

export function callNext(s: LocState, staffId: string, opts: { override?: boolean; ticketId?: string } = {}) {
  const st = staffOf(s, staffId);
  const b = live(s, staffId);
  if (b.status === 'break') throw new QueueError('End your break first');
  if (b.ticketId) throw new QueueError('Finish your current customer first');
  if (opts.ticketId) {
    const t = ticket(s, opts.ticketId);
    if (!t.arrived) throw new QueueError(`${t.code} hasn't checked in yet`);
    callTicket(s, st, b, t);
    return { note: `Called ${t.code} out of order`, called: t.code };
  }
  const choice = chooseNext(s, staffId, s.now);
  for (const t of choice.summon) summon(s, t);
  if (choice.ticket) callTicket(s, st, b, choice.ticket);
  else if (choice.holdFor && opts.override && choice.override) {
    callTicket(s, st, b, choice.override);
    log(s, 'warn', `${st.name} overrode reservation hold for ${choice.holdFor.code}`);
    return { note: choice.note, called: choice.override.code };
  }
  return { note: choice.note, holdFor: choice.holdFor?.code, needsOverride: !!choice.holdFor && !opts.override, called: choice.ticket?.code };
}

export function startService(s: LocState, staffId: string) {
  const st = staffOf(s, staffId);
  const b = live(s, staffId);
  if (b.status !== 'calling' || !b.ticketId) throw new QueueError('Call a customer first');
  const t = ticket(s, b.ticketId);
  saveUndo(s, staffId, `Start ${t.code}`, t, b);
  const n = s.now;
  t.status = 'serving';
  t.startedAt = n;
  if (!t.arrived) {
    t.arrived = true;
    t.arrivedAt = n;
  }
  history(t, n, `Service started by ${st.name}`);
  b.status = 'serving';
  b.since = n;
  log(s, 'info', `${st.name} started ${t.code}`);
  sealUndo(s, staffId, t);
}

export function completeService(s: LocState, staffId: string) {
  const st = staffOf(s, staffId);
  const b = live(s, staffId);
  if (b.status !== 'serving' || !b.ticketId) throw new QueueError('No service in progress');
  const t = ticket(s, b.ticketId);
  saveUndo(s, staffId, `Complete ${t.code}`, t, b);
  const n = s.now;
  t.status = 'done';
  t.completedAt = n;
  t.actualMin = Math.max(1, Math.round((n - (t.startedAt ?? n)) / MIN));
  const ratio = t.actualMin / Math.max(1, t.expectedMin);
  st.learned = Math.min(1.8, Math.max(0.6, st.learned * 0.85 + ratio * 0.15));
  st.served++;
  history(t, n, `Completed by ${st.name} in ${t.actualMin} min`);
  b.status = 'available';
  b.ticketId = null;
  b.since = n;
  notify(s, t, 'done', 'Thanks for visiting!', `Hope you love it. See you next time at ${s.location.name}.`);
  log(s, 'success', `${st.name} completed ${t.code} (${t.actualMin} min${t.actualMin > t.expectedMin * 1.3 ? ', overran' : ''})`);
  sealUndo(s, staffId, t);
}

/** Called customer is not at the chair: grace period (keeps priority) and the barber is freed. */
export function markAbsent(s: LocState, staffId: string) {
  const st = staffOf(s, staffId);
  const b = live(s, staffId);
  if (b.status !== 'calling' || !b.ticketId) throw new QueueError('No called customer');
  const t = ticket(s, b.ticketId);
  saveUndo(s, staffId, `Absent ${t.code}`, t, b);
  t.status = 'waiting';
  t.barberId = undefined;
  t.arrived = false;
  b.status = 'available';
  b.ticketId = null;
  b.since = s.now;
  summon(s, t);
  log(s, 'warn', `${st.name}: ${t.code} not present — grace period started`);
  sealUndo(s, staffId, t);
}

export function confirmArrival(s: LocState, ticketId: string, by: string) {
  const t = ticket(s, ticketId);
  if (t.status !== 'waiting') throw new QueueError('Ticket is not waiting');
  t.arrived = true;
  t.arrivedAt = s.now;
  history(t, s.now, `Arrival confirmed by ${by}`);
  log(s, 'info', `${by} confirmed ${t.code} arrived`);
}

export function staffCancel(s: LocState, ticketId: string, reason: string, by: string) {
  const t = ticket(s, ticketId);
  if (!ACTIVE.includes(t.status)) throw new QueueError('Ticket is not active');
  releaseBarberOf(s, t);
  t.status = 'cancelled';
  t.cancelledBy = 'shop';
  t.cancelReason = reason;
  history(t, s.now, `Cancelled by ${by}: ${reason}`);
  notify(s, t, 'cancelled', `Ticket ${t.code} cancelled by the shop`, reason);
  log(s, 'warn', `${by} cancelled ${t.code}: ${reason}`);
}

export function requeueTicket(s: LocState, ticketId: string, by: string) {
  const t = ticket(s, ticketId);
  if (t.status !== 'waiting') throw new QueueError('Only waiting tickets can be moved');
  const l = s.location;
  if (t.type === 'reservation') t.protected = false;
  placeAfter(s, t, l.policy.requeueOffset);
  history(t, s.now, `Moved back ${l.policy.requeueOffset} places by ${by}`);
  log(s, 'info', `${by} moved ${t.code} back ${l.policy.requeueOffset} places`);
}

export const UNDO_WINDOW_MS = 30_000;

export function undo(s: LocState, staffId: string, by: string) {
  const u = s.undo[staffId];
  if (!u) throw new QueueError('Nothing to undo');
  if (Date.now() - u.at > UNDO_WINDOW_MS) {
    delete s.undo[staffId];
    throw new QueueError('Undo window (30s) has passed');
  }
  const t = ticket(s, u.ticket.id);
  if (t.rev !== u.afterRev) throw new QueueError('Ticket changed since — cannot undo safely');
  const b = s.barbers[staffId];
  if (b && b.ticketId && b.ticketId !== u.ticket.id) throw new QueueError('You have moved on to another customer');
  if (u.label.startsWith('Complete')) {
    const st = staffOf(s, staffId);
    st.served = Math.max(0, st.served - 1);
  }
  Object.assign(t, u.ticket, { rev: t.rev + 1 });
  history(t, s.now, `Undo: ${u.label}`);
  s.barbers[staffId] = { ...u.barber };
  delete s.undo[staffId];
  log(s, 'warn', `${by} undid "${u.label}"`);
}

// ───────────── timed rules (run every minute) ─────────────

export function processLocation(s: LocState) {
  const l = s.location;
  const n = s.now;
  const key = dayKey(n);
  const pol = l.policy;

  for (const t of s.tickets.filter((x) => ACTIVE.includes(x.status))) {
    if (t.status === 'pending_confirmation' && t.confirmBy && n > t.confirmBy) {
      t.status = 'cancelled';
      t.cancelledBy = 'system';
      t.cancelReason = 'Not confirmed in time';
      history(t, n, 'Released — booking not confirmed');
      notify(s, t, 'booking_released', `Booking ${t.code} released`, 'We did not receive your confirmation, so the slot was released for other customers.');
      log(s, 'warn', `${t.code} released — not confirmed (possible fake booking)`, 'booking');
      continue;
    }
    if (t.type === 'reservation' && t.scheduledStart) {
      if (t.status === 'scheduled' && !t.notified.dayBefore && t.date === addDays(key, 1) && minutesOfDay(n) >= 18 * 60) {
        t.notified.dayBefore = true;
        notify(s, t, 'reminder', 'Reminder: booking tomorrow', `${l.name} at ${fmtTime(t.scheduledStart)}. Reply CANCEL if you can't make it.`);
      }
      if (t.status === 'scheduled' && t.date === key) {
        t.status = 'waiting';
        t.protected = true;
        t.rev++;
      }
      if (t.status === 'waiting' && !t.notified.hourBefore && t.scheduledStart - n <= HOUR && t.scheduledStart > n) {
        t.notified.hourBefore = true;
        notify(s, t, 'reminder', 'See you soon', `Your booking ${t.code} is at ${fmtTime(t.scheduledStart)}. Check in when you arrive.`);
      }
      if (t.status === 'waiting' && t.protected && !t.arrived && n > t.scheduledStart + pol.reservationLateToleranceMin * MIN) {
        t.protected = false;
        t.sortKey = n;
        history(t, n, 'Late — reservation priority released, moved to regular queue');
        notify(s, t, 'resv_late', 'Your reserved slot was released', `You're more than ${pol.reservationLateToleranceMin} min late, so you're now in the regular queue. We'll still serve you if you arrive by ${fmtTime(t.scheduledStart + pol.reservationNoShowMin * MIN)}.`);
        log(s, 'warn', `${t.code} late — reservation priority released to walk-ins`, 'booking');
      }
      if (t.status === 'waiting' && !t.arrived && !t.summonedAt && n > t.scheduledStart + pol.reservationNoShowMin * MIN) {
        t.status = 'no_show';
        addStrike(s, t);
        history(t, n, 'Reservation no-show');
        notify(s, t, 'no_show', 'Booking marked as no-show', `We didn't see you for booking ${t.code}. Repeated no-shows disable booking for your number.`);
        log(s, 'warn', `${t.code} ${t.name} reservation no-show`, 'booking');
        continue;
      }
    }
    if (t.status === 'waiting' && t.graceUntil && !t.arrived && n >= t.graceUntil) missedTurn(s, t);
  }

  // Break overrun alert (once, 10 minutes past the planned end).
  for (const b of Object.values(s.barbers)) {
    if (b.locationId === l.id && b.status === 'break' && b.breakUntil && n >= b.breakUntil + 10 * MIN && n < b.breakUntil + 11 * MIN) {
      const st = s.staff.find((x) => x.id === b.staffId);
      log(s, 'warn', `${st?.name} is 10 min past break end`);
    }
  }

  // Tickets left open from an earlier day (e.g. the server was asleep at closing) are closed out.
  for (const t of s.tickets) {
    if (t.date >= key || !['waiting', 'called', 'serving'].includes(t.status)) continue;
    t.status = t.status === 'serving' ? 'done' : 'cancelled';
    if (t.status === 'cancelled') {
      t.cancelledBy = 'system';
      t.cancelReason = 'Shop day ended';
    } else t.completedAt = t.completedAt ?? n;
    history(t, n, 'Closed out after the shop day ended');
  }
  for (const b of Object.values(s.barbers)) {
    if (b.locationId === l.id && b.status !== 'offline' && dayKey(b.since) < key) {
      b.status = 'offline';
      b.ticketId = null;
      b.breakUntil = null;
      b.since = n;
    }
  }

  // End of day: from 60 min after closing, unserved tickets are closed out politely (idempotent).
  const h = todayHours(l, n);
  if (!h || isClosedToday(l, n) || n >= h.close + 60 * MIN) {
    if (h && n >= h.close + 60 * MIN) endOfDay(s, 'The shop has closed for today. Sorry we could not serve you — please join again tomorrow.');
    return;
  }

  const proj = project(s, n);
  for (const t of s.tickets) {
    if (t.status !== 'waiting' || t.date !== key) continue;
    const p = proj.get(t.id);
    if (!p) continue;
    if (p.atRisk && !t.notified.atRisk && !t.arrived) {
      t.notified.atRisk = true;
      notify(s, t, 'at_risk', 'We may not reach you today', 'The shop is short-staffed and may not serve everyone before closing. You can keep your place, rebook, or cancel.');
      continue;
    }
    if (p.start === null) continue;
    if (!t.arrived && !t.notified.leaveNow && t.type !== 'walkin' && p.start - n <= t.leadMinutes * MIN && !t.summonedAt) {
      t.notified.leaveNow = true;
      t.notified.almost = true;
      notify(s, t, 'leave_now', 'Time to head over', `Your turn is in about ${inMins(p.start, n)} min (${p.ahead} ahead). Leave now to arrive on time.`);
    } else if (!t.notified.almost && p.ahead <= l.policy.notifyAtPeopleAhead && p.ahead > 0) {
      t.notified.almost = true;
      notify(s, t, 'almost', 'Almost your turn', `Only ${p.ahead} ${p.ahead === 1 ? 'person' : 'people'} ahead of you at ${l.name}.`);
    }
    if (t.notified.lastEta !== undefined && Math.abs(p.start - t.notified.lastEta) >= 15 * MIN && !t.arrived) {
      const later = p.start > t.notified.lastEta;
      notify(s, t, 'eta_update', later ? 'Delay update' : 'Moving faster', `New estimated time: ${fmtTime(p.start)} (${later ? 'later' : 'earlier'} than before).`);
      t.notified.lastEta = p.start;
      if (!later) t.notified.leaveNow = false;
    } else if (t.notified.lastEta === undefined) t.notified.lastEta = p.start;
  }
}

// ───────────── owner / platform actions that touch the live queue ─────────────

/** Unexpected closure: today's bookings and queue are cancelled with an apology. */
export function closeToday(s: LocState, reason: string, by: string) {
  const n = s.now;
  const l = s.location;
  if (!reason.trim()) throw new QueueError('Give customers a reason');
  for (const t of s.tickets) {
    if (t.date === dayKey(n) && t.type === 'reservation' && ['scheduled', 'pending_confirmation'].includes(t.status)) {
      t.status = 'cancelled';
      t.cancelledBy = 'shop';
      t.cancelReason = reason;
      history(t, n, 'Shop closed unexpectedly');
      notify(s, t, 'shop_closed', `${l.name} closed today`, `${reason}. Sorry! Please rebook from the shop link.`);
    }
  }
  endOfDay(s, `${l.name} had to close unexpectedly: ${reason}. We're sorry — please rebook or join another day.`);
  l.closure = { date: dayKey(n), reason, at: n };
  log(s, 'error', `${by} closed ${l.name} for today: ${reason}`);
}

export function reopenToday(s: LocState, by: string) {
  s.location.closure = null;
  log(s, 'success', `${by} reopened ${s.location.name}`);
}

export function setPaused(s: LocState, paused: boolean, by: string) {
  s.location.paused = paused;
  log(s, paused ? 'warn' : 'info', `${by} ${paused ? 'paused' : 'resumed'} remote joining`);
}

/** A barber becomes unavailable now (absent today or disabled): a called customer goes back to the front. */
export function forceOffline(s: LocState, staffId: string, why: string) {
  const b = s.barbers[staffId];
  const st = s.staff.find((x) => x.id === staffId);
  if (!b || b.status === 'offline' || b.locationId !== s.location.id) return;
  if (b.ticketId) {
    const t = s.tickets.find((x) => x.id === b.ticketId);
    if (t?.status === 'serving') throw new QueueError(`${st?.name ?? 'This barber'} is mid-service. Complete it first.`);
    if (t && t.status === 'called') {
      t.status = 'waiting';
      t.barberId = undefined;
      history(t, s.now, `${st?.name ?? 'Barber'} unavailable — returned to the queue`);
    }
  }
  b.status = 'offline';
  b.ticketId = null;
  b.breakUntil = null;
  b.since = s.now;
  log(s, 'warn', `${st?.name ?? 'Barber'} taken off the floor: ${why}`);
}

/** Business suspended by the platform: waiting customers are told and the floor is closed. */
export function shutDown(s: LocState, message: string) {
  for (const t of s.tickets) {
    if (!['waiting', 'called'].includes(t.status)) continue;
    t.status = 'cancelled';
    t.cancelledBy = 'system';
    t.cancelReason = 'Shop unavailable';
    history(t, s.now, 'Cancelled — shop unavailable online');
    notify(s, t, 'shop_closed', 'Queue unavailable', message);
  }
  for (const b of Object.values(s.barbers)) {
    if (b.locationId !== s.location.id || b.status === 'offline') continue;
    const t = b.ticketId ? s.tickets.find((x) => x.id === b.ticketId) : undefined;
    if (t?.status === 'serving') {
      t.status = 'done';
      t.completedAt = s.now;
      t.rev++;
    }
    b.status = 'offline';
    b.ticketId = null;
    b.breakUntil = null;
    b.since = s.now;
  }
  log(s, 'error', 'Online queue closed: business unavailable');
}

export function endOfDay(s: LocState, message: string) {
  const n = s.now;
  const key = dayKey(n);
  let count = 0;
  for (const t of s.tickets) {
    if (t.date !== key || !['waiting', 'called'].includes(t.status)) continue;
    t.status = 'cancelled';
    t.cancelledBy = 'shop';
    t.cancelReason = message;
    history(t, n, 'Closed out at end of day');
    notify(s, t, 'shop_closed', 'Shop closed', message);
    count++;
  }
  for (const b of Object.values(s.barbers)) {
    if (b.locationId !== s.location.id || b.status === 'offline') continue;
    if (b.ticketId) {
      const t = s.tickets.find((x) => x.id === b.ticketId);
      if (t && t.status === 'serving') {
        t.status = 'done';
        t.completedAt = n;
        t.rev++;
      }
    }
    b.status = 'offline';
    b.ticketId = null;
    b.breakUntil = null;
    b.since = n;
  }
  if (count) log(s, 'warn', `End of day: ${count} unserved ticket(s) closed with apology`);
}

// Customer + barber queue commands. Every function mutates a draft state inside an atomic commit.
import type { Actor, BarberLive, Location, SimState, Staff, Ticket, TicketType } from './types';
import { SimError } from './types';
import { assertOperable, assertScope, biz, blockedReason, history, loc, log, now, planOf, ticket, ticketsThisMonth } from './ctx';
import { byKey, chooseNext, estimateNewJoin, isClosedToday, isOpenNow, project, reservationSlots, shiftFor, todayHours, waitingToday } from './queue';
import { notifyBarbers, notifyCustomer, openWaWindow, waReply, waWindowOpen } from './notify';
import { DAY, MIN, addDays, dayKey, fmtDate, fmtTime, inMins, uid } from './util';

export const ACTIVE: Ticket['status'][] = ['pending_confirmation', 'scheduled', 'waiting', 'called', 'serving'];

function nextCode(l: Location, n: number, type: TicketType) {
  if (type === 'reservation') {
    l.counter.r++;
    return 'R-' + String(l.counter.r).padStart(3, '0');
  }
  const key = dayKey(n);
  if (l.counter.date !== key) l.counter = { ...l.counter, date: key, n: 0 };
  l.counter.n++;
  return (type === 'walkin' ? 'W-' : 'A-') + String(l.counter.n).padStart(3, '0');
}

function servicesFor(s: SimState, l: Location, ids: string[], party: number) {
  const svc = s.services.filter((x) => ids.includes(x.id) && x.businessId === l.businessId && x.active);
  if (!svc.length) throw new SimError('Choose at least one service');
  return {
    expectedMin: svc.reduce((a, b) => a + b.durationMin, 0) * party,
    price: svc.reduce((a, b) => a + b.price, 0) * party,
  };
}

export function strikesFor(s: SimState, phone?: string) {
  if (!phone) return 0;
  const since = now(s) - 30 * DAY;
  return (s.strikes[phone] ?? []).filter((t) => t > since).length;
}

function baseTicket(s: SimState, l: Location, type: TicketType, input: JoinInput, date: string): Ticket {
  const n = now(s);
  const { expectedMin, price } = servicesFor(s, l, input.serviceIds, input.partySize);
  return {
    id: uid('t'), code: nextCode(l, n, type), businessId: l.businessId, locationId: l.id, date, type, status: 'waiting',
    name: input.name.trim(), phone: input.phone || undefined, deviceId: input.deviceId, partySize: input.partySize, serviceIds: input.serviceIds,
    expectedMin, price, createdAt: n, sortKey: n, rev: 0, arrived: type === 'walkin', arrivedAt: type === 'walkin' ? n : undefined,
    leadMinutes: input.leadMinutes ?? l.policy.defaultLeadMinutes,
    channels: { push: false, whatsapp: false, sms: !!input.wantSms },
    requeues: 0, voluntaryMoves: 0, notified: {}, flags: [], history: [],
  };
}

export interface JoinInput {
  locationId: string;
  mode: 'remote' | 'onsite';
  name: string;
  phone?: string;
  partySize: number;
  serviceIds: string[];
  leadMinutes?: number;
  deviceId?: string;
  wantPush?: boolean;
  wantSms?: boolean;
  bySystem?: boolean;
}

function findDuplicate(s: SimState, l: Location, phone?: string, deviceId?: string, exceptId?: string) {
  return s.tickets.find((t) => t.id !== exceptId && t.locationId === l.id && ['waiting', 'called', 'serving'].includes(t.status) && t.date === dayKey(now(s)) && ((phone && t.phone === phone) || (deviceId && t.deviceId === deviceId)));
}

export function joinQueue(s: SimState, actor: Actor, input: JoinInput): Ticket {
  const l = loc(s, input.locationId);
  const b = biz(s, l.businessId);
  const n = now(s);
  const staffAdd = actor.role === 'barber' || actor.role === 'business_owner';
  if (staffAdd) assertScope(s, actor, b.id);
  assertOperable(s, l);
  if (!input.name.trim()) throw new SimError('Please enter a name');
  if (input.partySize < 1 || input.partySize > 6) throw new SimError('Group size must be 1–6');
  if (input.phone && !/^0\d{9}$/.test(input.phone)) throw new SimError('Phone must be 10 digits, e.g. 0241234567');
  if (isClosedToday(l, n)) throw new SimError(`${l.name} is closed today: ${l.closure!.reason}`);
  if (!isOpenNow(l, n)) throw new SimError(`${l.name} is not open right now.`);
  const plan = planOf(s, b);
  const remote = input.mode === 'remote' && !staffAdd;
  if (!staffAdd) {
    if (remote && l.paused) throw new SimError('The shop has paused remote joining. You can still join at the shop.');
    if (!input.phone && remote) throw new SimError('A phone number is required to join remotely');
    const dup = findDuplicate(s, l, input.phone, input.deviceId);
    if (dup) throw new SimError(`You already have an active ticket (${dup.code}) here.`, { ticketId: dup.id });
    if (input.deviceId) {
      const today = s.tickets.filter((t) => t.deviceId === input.deviceId && t.date === dayKey(n) && t.type !== 'reservation').length;
      if (today >= l.policy.maxTicketsPerDevicePerDay) throw new SimError('Daily ticket limit for this device reached. Please join at the shop.');
    }
    if (remote && strikesFor(s, input.phone) >= l.policy.noShowStrikeLimit) throw new SimError('Remote joining is unavailable for this number after repeated missed turns. Please join at the shop.');
    const waitingCount = waitingToday(s, l.id, n).length;
    if (waitingCount >= l.policy.maxQueueLength) throw new SimError('The queue is full right now. Please try again shortly.');
    if (remote && ticketsThisMonth(s, b.id) >= plan.limits.monthlyTickets) throw new SimError('Online joining is temporarily unavailable at this shop.');
    if (remote) {
      const est = estimateNewJoin(s, l, n, 30);
      const h = todayHours(l, n)!;
      if (est.start === null || est.start > h.close - l.policy.remoteJoinCutoffMin * MIN) throw new SimError(`Today's remote queue is full — the shop can't serve more remote customers before closing. Book another day or join at the shop.`, { full: true });
    }
  }
  const t = baseTicket(s, l, remote ? 'remote' : 'walkin', input, dayKey(n));
  if (input.mode === 'onsite') {
    t.arrived = true;
    t.arrivedAt = n;
  }
  const device = input.deviceId ? s.devices.find((d) => d.id === input.deviceId) : undefined;
  if (device && input.phone && !device.phone) device.phone = input.phone;
  t.channels.push = !!input.wantPush && device?.push === 'granted' && (device.platform === 'android' || device.installed);
  t.channels.whatsapp = waWindowOpen(s, t.phone) && plan.features.whatsapp;
  history(t, n, staffAdd ? `Added by ${actor.name} at the counter` : remote ? 'Joined remotely' : 'Joined at the shop');
  s.tickets.push(t);
  const p = project(s, l, n).get(t.id);
  t.notified.lastEta = p?.start ?? undefined;
  notifyCustomer(s, t, 'joined', `You're in! Ticket ${t.code}`, `${b.name} · ${l.name}. ${p ? `${p.ahead} ahead of you` : ''}${p?.start ? `, est. ${fmtTime(p.start)}` : ''}.`);
  log(s, { businessId: b.id, locationId: l.id, kind: 'queue', level: 'info', text: `${t.code} ${t.name}${t.partySize > 1 ? ` (+${t.partySize - 1})` : ''} joined ${remote ? 'remotely' : 'at the shop'}${staffAdd ? ` (added by ${actor.name})` : ''}` });
  return t;
}

export interface BookInput extends Omit<JoinInput, 'mode'> { date: string; start: number }

export function bookReservation(s: SimState, actor: Actor, input: BookInput): Ticket {
  const l = loc(s, input.locationId);
  const b = biz(s, l.businessId);
  const n = now(s);
  assertOperable(s, l);
  const plan = planOf(s, b);
  if (!plan.features.bookings || !l.policy.reservationsEnabled) throw new SimError('This shop does not take advance bookings.');
  if (!input.phone || !/^0\d{9}$/.test(input.phone)) throw new SimError('A valid phone number is required to book');
  if (!input.name.trim()) throw new SimError('Please enter a name');
  const maxDay = addDays(dayKey(n), plan.limits.bookingDaysAhead);
  if (input.date > maxDay) throw new SimError(`Bookings are open up to ${fmtDate(Date.parse(maxDay))}`);
  if (input.date < dayKey(n)) throw new SimError('Pick a future date');
  if (strikesFor(s, input.phone) >= l.policy.noShowStrikeLimit) throw new SimError('Booking is unavailable for this number after repeated no-shows. Please walk in.');
  const existing = s.tickets.find((t) => t.locationId === l.id && t.type === 'reservation' && t.phone === input.phone && t.date === input.date && ACTIVE.includes(t.status));
  if (existing) throw new SimError(`You already have booking ${existing.code} on this date.`, { ticketId: existing.id });
  const pendingCount = s.tickets.filter((t) => t.phone === input.phone && t.status === 'pending_confirmation').length;
  if (pendingCount >= 2) throw new SimError('Too many unconfirmed bookings for this number. Confirm or cancel them first.');
  const { expectedMin } = servicesFor(s, l, input.serviceIds, input.partySize);
  const slot = reservationSlots(s, l, input.date, expectedMin, n).find((x) => x.start === input.start);
  if (!slot || !slot.available) throw new SimError('That time is no longer available. Please choose another.');
  const t = baseTicket(s, l, 'reservation', { ...input, mode: 'remote' }, input.date);
  t.status = 'pending_confirmation';
  t.scheduledStart = input.start;
  t.sortKey = input.start;
  t.protected = false;
  t.confirmBy = n + l.policy.bookingConfirmMinutes * MIN;
  t.confirmCode = String(Math.floor(1000 + Math.random() * 9000));
  t.channels.whatsapp = waWindowOpen(s, t.phone) && plan.features.whatsapp;
  const device = input.deviceId ? s.devices.find((d) => d.id === input.deviceId) : undefined;
  t.channels.push = !!input.wantPush && device?.push === 'granted' && (device.platform === 'android' || device.installed);
  history(t, n, `Booked for ${fmtDate(input.start)} ${fmtTime(input.start)} — awaiting confirmation`);
  s.tickets.push(t);
  if (plan.features.sms) {
    b.smsUsed++;
    s.notifications.unshift({ id: uid('n'), at: n, businessId: b.id, ticketId: t.id, deviceId: t.deviceId, phone: t.phone, audience: 'customer', channel: 'sms', kind: 'confirm_code', title: 'Booking code', body: `Your ${b.name} booking code is ${t.confirmCode}`, status: 'delivered', read: false });
  }
  log(s, { businessId: b.id, locationId: l.id, kind: 'booking', level: 'info', text: `${t.code} ${t.name} booked ${fmtDate(input.start)} ${fmtTime(input.start)} (pending confirmation)` });
  return t;
}

function activateReservation(s: SimState, t: Ticket) {
  const n = now(s);
  t.status = t.date === dayKey(n) ? 'waiting' : 'scheduled';
  t.protected = t.status === 'waiting' ? n <= t.scheduledStart! + loc(s, t.locationId).policy.reservationLateToleranceMin * MIN : false;
  t.confirmBy = undefined;
}

export function confirmReservation(s: SimState, ticketId: string, code?: string, viaWa = false) {
  const t = ticket(s, ticketId);
  if (t.status !== 'pending_confirmation') throw new SimError('This booking is not awaiting confirmation');
  if (!viaWa && code !== t.confirmCode) throw new SimError('Incorrect confirmation code');
  activateReservation(s, t);
  history(t, now(s), viaWa ? 'Confirmed via WhatsApp' : 'Confirmed with SMS code');
  const l = loc(s, t.locationId);
  notifyCustomer(s, t, 'booking_confirmed', `Booking ${t.code} confirmed`, `${l.name}, ${fmtDate(t.scheduledStart!)} at ${fmtTime(t.scheduledStart!)}. Please check in on arrival. Arriving more than ${l.policy.reservationLateToleranceMin} min late releases your priority.`);
  log(s, { businessId: t.businessId, locationId: t.locationId, kind: 'booking', level: 'success', text: `${t.code} confirmed for ${fmtDate(t.scheduledStart!)} ${fmtTime(t.scheduledStart!)}` });
  return t;
}

export function placeAfter(s: SimState, t: Ticket, places: number) {
  const n = now(s);
  const normal = waitingToday(s, t.locationId, n).filter((x) => x.id !== t.id && !(x.type === 'reservation' && x.protected)).sort(byKey);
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

export function addStrike(s: SimState, t: Ticket) {
  if (!t.phone) return;
  (s.strikes[t.phone] ??= []).push(now(s));
}

/** Grace expired without arrival: move back once (or more per policy), else no-show. */
export function missedTurn(s: SimState, t: Ticket) {
  const l = loc(s, t.locationId);
  const n = now(s);
  if (t.requeues < l.policy.maxRequeues) {
    t.requeues++;
    placeAfter(s, t, l.policy.requeueOffset);
    const p = project(s, l, n).get(t.id);
    history(t, n, `Missed turn — moved back ${l.policy.requeueOffset} places`);
    notifyCustomer(s, t, 'missed', 'You missed your turn', `We moved you back ${l.policy.requeueOffset} places${p ? ` — you're now #${p.position}` : ''}. Please come to ${l.name} now. Next miss will cancel your ticket.`);
    log(s, { businessId: t.businessId, locationId: l.id, kind: 'queue', level: 'warn', text: `${t.code} missed their turn — requeued (${t.requeues}/${l.policy.maxRequeues})` });
  } else {
    t.status = 'no_show';
    t.summonedAt = undefined;
    t.graceUntil = undefined;
    addStrike(s, t);
    history(t, n, 'Marked as no-show');
    notifyCustomer(s, t, 'no_show', 'Ticket cancelled', `You missed your turn again, so ticket ${t.code} was cancelled. You're welcome to join again at the shop.`);
    log(s, { businessId: t.businessId, locationId: l.id, kind: 'queue', level: 'warn', text: `${t.code} ${t.name} marked no-show` });
  }
}

function releaseBarberOf(s: SimState, t: Ticket) {
  for (const b of Object.values(s.barbers)) if (b.ticketId === t.id) {
    b.ticketId = null;
    b.status = 'available';
    b.since = now(s);
    b.plannedEnd = null;
  }
}

export type CustomerAction = 'on_my_way' | 'arrived' | 'late' | 'cancel' | 'move_back';

export function customerAction(s: SimState, actor: Actor, ticketId: string, action: CustomerAction, minutes = 10) {
  const t = ticket(s, ticketId);
  const l = loc(s, t.locationId);
  const n = now(s);
  if (actor.role === 'customer' && actor.deviceId && t.deviceId && t.deviceId !== actor.deviceId) throw new SimError('This ticket belongs to another device');
  if (!ACTIVE.includes(t.status)) throw new SimError('This ticket is no longer active');
  switch (action) {
    case 'on_my_way':
      t.onTheWayAt = n;
      t.expectedArrival = n + minutes * MIN;
      history(t, n, `On the way (~${minutes} min)`);
      break;
    case 'arrived': {
      if (t.status === 'pending_confirmation' || t.status === 'scheduled') throw new SimError('Your booking is not for today yet');
      if (!isOpenNow(l, n)) throw new SimError('The shop is not open right now');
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
      notifyBarbers(s, t.businessId, l.id, 'arrived', `${t.code} arrived`, `${t.name} checked in${t.summonedAt ? ' (was summoned)' : ''}`);
      log(s, { businessId: t.businessId, locationId: l.id, kind: 'queue', level: 'info', text: `${t.code} checked in${t.summonedAt ? ' (summoned, within grace)' : ''}` });
      break;
    }
    case 'late': {
      t.expectedArrival = n + minutes * MIN;
      history(t, n, `Running late (+${minutes} min)`);
      if (t.type === 'reservation' && t.protected && t.expectedArrival > t.scheduledStart! + l.policy.reservationLateToleranceMin * MIN)
        notifyCustomer(s, t, 'late_warning', 'Your priority may be released', `Arriving after ${fmtTime(t.scheduledStart! + l.policy.reservationLateToleranceMin * MIN)} releases your reserved slot. You'll then join the regular queue.`);
      log(s, { businessId: t.businessId, locationId: l.id, kind: 'queue', level: 'info', text: `${t.code} reports running ${minutes} min late` });
      break;
    }
    case 'move_back': {
      if (t.status !== 'waiting') throw new SimError('Only waiting tickets can move back');
      if (t.voluntaryMoves >= 2) throw new SimError('You can only move back twice');
      t.voluntaryMoves++;
      if (t.type === 'reservation') t.protected = false;
      placeAfter(s, t, l.policy.requeueOffset);
      history(t, n, `Moved back ${l.policy.requeueOffset} places by customer`);
      log(s, { businessId: t.businessId, locationId: l.id, kind: 'queue', level: 'info', text: `${t.code} moved themselves back ${l.policy.requeueOffset} places` });
      break;
    }
    case 'cancel':
      releaseBarberOf(s, t);
      t.status = 'cancelled';
      t.cancelledBy = 'customer';
      t.cancelReason = 'Cancelled by customer';
      history(t, n, 'Cancelled by customer');
      notifyCustomer(s, t, 'cancelled', `Ticket ${t.code} cancelled`, 'Your ticket has been cancelled. Hope to see you soon!');
      log(s, { businessId: t.businessId, locationId: l.id, kind: 'queue', level: 'info', text: `${t.code} cancelled by customer` });
      break;
  }
  t.rev++;
  return t;
}

export function reschedule(s: SimState, actor: Actor, ticketId: string, date: string, start: number) {
  const t = ticket(s, ticketId);
  const l = loc(s, t.locationId);
  if (t.type !== 'reservation' || !['pending_confirmation', 'scheduled', 'waiting'].includes(t.status) || t.arrived) throw new SimError('This booking can no longer be rescheduled');
  if (actor.role === 'customer' && t.deviceId && actor.deviceId !== t.deviceId) throw new SimError('Not your booking');
  const prevStatus = t.status;
  t.status = 'cancelled'; // exclude itself from capacity check
  const slot = reservationSlots(s, l, date, t.expectedMin, now(s)).find((x) => x.start === start);
  if (!slot || !slot.available) {
    t.status = prevStatus;
    throw new SimError('That time is not available');
  }
  t.date = date;
  t.scheduledStart = start;
  t.sortKey = start;
  t.notified = {};
  if (prevStatus === 'pending_confirmation') t.status = 'pending_confirmation';
  else activateReservation(s, t);
  history(t, now(s), `Rescheduled to ${fmtDate(start)} ${fmtTime(start)}`);
  notifyCustomer(s, t, 'rescheduled', `Booking ${t.code} moved`, `New time: ${fmtDate(start)} at ${fmtTime(start)}.`);
  log(s, { businessId: t.businessId, locationId: l.id, kind: 'booking', level: 'info', text: `${t.code} rescheduled to ${fmtDate(start)} ${fmtTime(start)}` });
  return t;
}

/** Inbound WhatsApp message to the platform number. Opening the chat creates a free 24h window. */
export function waInbound(s: SimState, phone: string, text: string) {
  const n = now(s);
  s.wa.push({ id: uid('wa'), phone, at: n, dir: 'in', text });
  openWaWindow(s, phone);
  const msg = text.trim();
  const up = msg.toUpperCase();
  const mine = s.tickets.filter((t) => t.phone === phone && ACTIVE.includes(t.status)).sort((a, b) => b.createdAt - a.createdAt);
  const join = /^JOIN\s+\S+\s+#(\w+)/i.exec(msg);
  if (join) {
    const t = s.tickets.find((x) => x.id.endsWith(join[1]));
    if (!t || !ACTIVE.includes(t.status)) return waReply(s, phone, "Sorry, we couldn't find an active ticket for that code.");
    if (!t.phone) t.phone = phone;
    const plan = planOf(s, biz(s, t.businessId));
    if (!plan.features.whatsapp) return waReply(s, phone, 'WhatsApp updates are not available for this shop.');
    t.channels.whatsapp = true;
    history(t, n, 'WhatsApp updates enabled');
    const l = loc(s, t.locationId);
    const p = project(s, l, n).get(t.id);
    if (t.status === 'pending_confirmation') {
      return waReply(s, phone, `Hi ${t.name.split(' ')[0]}! Reply *YES* to confirm booking ${t.code} on ${fmtDate(t.scheduledStart!)} at ${fmtTime(t.scheduledStart!)}.`);
    }
    return waReply(s, phone, `✅ You'll get updates for ticket *${t.code}* at ${l.name}.${p?.start ? ` You're #${p.position}, est. ${fmtTime(p.start)}.` : ''}\nReply STATUS, LATE, CANCEL or STOP anytime.`);
  }
  const t = mine[0];
  if (!t) return waReply(s, phone, 'Hi! You have no active ticket. Scan the QR code at the shop or open the shop link to join.');
  const l = loc(s, t.locationId);
  if (up.startsWith('YES')) {
    const pending = mine.find((x) => x.status === 'pending_confirmation');
    if (!pending) return waReply(s, phone, 'Nothing to confirm right now.');
    pending.channels.whatsapp = true;
    confirmReservation(s, pending.id, undefined, true);
    return;
  }
  if (up.startsWith('CANCEL')) {
    customerAction(s, { role: 'customer', name: t.name }, t.id, 'cancel');
    return;
  }
  if (up.startsWith('LATE')) {
    const m = parseInt(up.replace(/\D/g, '') || '10', 10);
    customerAction(s, { role: 'customer', name: t.name }, t.id, 'late', m);
    return waReply(s, phone, `Noted — we've told the shop you're ~${m} min late.`);
  }
  if (up.startsWith('STOP')) {
    t.channels.whatsapp = false;
    return waReply(s, phone, 'WhatsApp updates stopped. Your ticket is still active.');
  }
  if (up.startsWith('STATUS') || up.startsWith('HI')) {
    if (t.status === 'scheduled' || t.status === 'pending_confirmation') return waReply(s, phone, `Booking ${t.code}: ${fmtDate(t.scheduledStart!)} ${fmtTime(t.scheduledStart!)} (${t.status === 'scheduled' ? 'confirmed' : 'awaiting YES'}).`);
    const p = project(s, l, n).get(t.id);
    return waReply(s, phone, `Ticket ${t.code}: ${t.status === 'waiting' ? `#${p?.position ?? '?'}, ${p?.ahead ?? '?'} ahead${p?.start ? `, est. ${fmtTime(p.start)} (${inMins(p.start, n)} min)` : ''}` : t.status}.`);
  }
  return waReply(s, phone, 'Commands: STATUS · LATE 10 · CANCEL · STOP');
}

// ───────────── Barber operations ─────────────

function live(s: SimState, staffId: string): BarberLive {
  const b = s.barbers[staffId];
  if (!b || b.status === 'offline') throw new SimError('Clock in first');
  return b;
}

function staffOf(s: SimState, id: string): Staff {
  const st = s.staff.find((x) => x.id === id);
  if (!st) throw new SimError('Staff not found');
  return st;
}

function saveUndo(s: SimState, staffId: string, label: string, t: Ticket, b: BarberLive) {
  s.undo[staffId] = { staffId, realAt: Date.now(), label, ticket: structuredClone(t), barber: structuredClone(b), afterRev: -1 };
}
function sealUndo(s: SimState, staffId: string, t: Ticket) {
  const u = s.undo[staffId];
  if (u) u.afterRev = t.rev;
}

export function clockIn(s: SimState, actor: Actor, staffId: string, locationId: string) {
  const st = staffOf(s, staffId);
  assertScope(s, actor, st.businessId);
  const l = loc(s, locationId);
  if (st.status !== 'active') throw new SimError('Staff account is not active');
  if (!st.locationIds.includes(l.id) && !st.extraShifts.some((x) => x.locationId === l.id && x.date === dayKey(now(s)))) throw new SimError('Not assigned to this location');
  if (isClosedToday(l, now(s))) throw new SimError('Shop is closed today');
  const cur = s.barbers[staffId];
  if (cur && cur.status !== 'offline' && cur.locationId !== l.id) throw new SimError('Clock out of your other location first');
  s.barbers[staffId] = { staffId, locationId: l.id, status: 'available', ticketId: null, breakUntil: null, since: now(s) };
  log(s, { businessId: st.businessId, locationId: l.id, kind: 'queue', level: 'info', text: `${st.name} clocked in` });
}

export function clockOut(s: SimState, actor: Actor, staffId: string) {
  const st = staffOf(s, staffId);
  assertScope(s, actor, st.businessId);
  const b = live(s, staffId);
  if (b.ticketId) throw new SimError('Finish or release the current customer first');
  b.status = 'offline';
  b.since = now(s);
  log(s, { businessId: st.businessId, locationId: b.locationId, kind: 'queue', level: 'info', text: `${st.name} clocked out` });
}

export function setBreak(s: SimState, actor: Actor, staffId: string, minutes: number | null) {
  const st = staffOf(s, staffId);
  assertScope(s, actor, st.businessId);
  const b = live(s, staffId);
  if (minutes === null) {
    if (b.status !== 'break') throw new SimError('Not on break');
    b.status = 'available';
    b.breakUntil = null;
    log(s, { businessId: st.businessId, locationId: b.locationId, kind: 'queue', level: 'info', text: `${st.name} back from break` });
  } else {
    if (b.ticketId) throw new SimError('Finish the current customer before a break');
    b.status = 'break';
    b.breakUntil = now(s) + minutes * MIN;
    log(s, { businessId: st.businessId, locationId: b.locationId, kind: 'queue', level: 'info', text: `${st.name} on ${minutes}-min break` });
  }
  b.since = now(s);
}

function callTicket(s: SimState, st: Staff, b: BarberLive, t: Ticket) {
  const n = now(s);
  if (t.status !== 'waiting') {
    const by = s.staff.find((x) => x.id === t.barberId)?.name;
    throw new SimError(`${t.code} was already ${t.status === 'cancelled' ? 'cancelled' : `taken${by ? ' by ' + by : ''}`}. Queue refreshed.`);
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
  notifyCustomer(s, t, 'called', "It's your turn!", `Please go to ${st.name.split(' ')[0]}'s chair now.`);
  log(s, { businessId: st.businessId, locationId: b.locationId, kind: 'queue', level: 'info', text: `${st.name} called ${t.code} ${t.name}` });
  sealUndo(s, st.id, t);
}

export function summon(s: SimState, t: Ticket) {
  const l = loc(s, t.locationId);
  const n = now(s);
  t.summonedAt = n;
  t.graceUntil = n + l.policy.graceMinutes * MIN;
  history(t, n, `Summoned — ${l.policy.graceMinutes} min grace to arrive`);
  notifyCustomer(s, t, 'summoned', "You're up next — come now!", `Please arrive at ${l.name} within ${l.policy.graceMinutes} min (by ${fmtTime(t.graceUntil)}) to keep your place.`);
  t.rev++;
}

export function callNext(s: SimState, actor: Actor, staffId: string, opts: { override?: boolean; ticketId?: string } = {}) {
  const st = staffOf(s, staffId);
  assertScope(s, actor, st.businessId);
  const b = live(s, staffId);
  const l = loc(s, b.locationId);
  if (b.status === 'break') throw new SimError('End your break first');
  if (b.ticketId) throw new SimError('Finish your current customer first');
  if (opts.ticketId) {
    const t = ticket(s, opts.ticketId);
    if (t.locationId !== l.id) throw new SimError('Ticket is for another location');
    if (!t.arrived) throw new SimError(`${t.code} hasn't checked in yet`);
    callTicket(s, st, b, t);
    return { note: `Called ${t.code} out of order` };
  }
  const choice = chooseNext(s, l, staffId, now(s));
  for (const t of choice.summon) summon(s, t);
  if (choice.ticket) callTicket(s, st, b, choice.ticket);
  else if (choice.holdFor && opts.override && choice.override) {
    callTicket(s, st, b, choice.override);
    log(s, { businessId: st.businessId, locationId: l.id, kind: 'queue', level: 'warn', text: `${st.name} overrode reservation hold for ${choice.holdFor.code}` });
  }
  return { note: choice.note, holdFor: choice.holdFor?.code, needsOverride: !!choice.holdFor && !opts.override, called: choice.ticket?.code };
}

export function startService(s: SimState, actor: Actor, staffId: string) {
  const st = staffOf(s, staffId);
  assertScope(s, actor, st.businessId);
  const b = live(s, staffId);
  if (b.status !== 'calling' || !b.ticketId) throw new SimError('Call a customer first');
  const t = ticket(s, b.ticketId);
  saveUndo(s, staffId, `Start ${t.code}`, t, b);
  const n = now(s);
  t.status = 'serving';
  t.startedAt = n;
  if (!t.arrived) {
    t.arrived = true;
    t.arrivedAt = n;
  }
  history(t, n, `Service started by ${st.name}`);
  b.status = 'serving';
  b.since = n;
  log(s, { businessId: st.businessId, locationId: b.locationId, kind: 'queue', level: 'info', text: `${st.name} started ${t.code}` });
  sealUndo(s, staffId, t);
}

export function completeService(s: SimState, actor: Actor, staffId: string) {
  const st = staffOf(s, staffId);
  assertScope(s, actor, st.businessId);
  const b = live(s, staffId);
  if (b.status !== 'serving' || !b.ticketId) throw new SimError('No service in progress');
  const t = ticket(s, b.ticketId);
  saveUndo(s, staffId, `Complete ${t.code}`, t, b);
  const n = now(s);
  t.status = 'done';
  t.completedAt = n;
  t.actualMin = Math.max(1, Math.round((n - (t.startedAt ?? n)) / MIN));
  const ratio = t.actualMin / Math.max(1, t.expectedMin);
  st.learned = Math.min(1.8, Math.max(0.6, st.learned * 0.85 + ratio * 0.15));
  st.served++;
  history(t, n, `Completed by ${st.name} in ${t.actualMin} min`);
  b.status = 'available';
  b.ticketId = null;
  b.plannedEnd = null;
  b.since = n;
  notifyCustomer(s, t, 'done', 'Thanks for visiting!', `Hope you love it. See you next time at ${loc(s, t.locationId).name}.`);
  log(s, { businessId: st.businessId, locationId: b.locationId, kind: 'queue', level: 'success', text: `${st.name} completed ${t.code} (${t.actualMin} min${t.actualMin > t.expectedMin * 1.3 ? ', overran' : ''})` });
  sealUndo(s, staffId, t);
}

/** Called customer is not at the chair: give grace (keeps priority), barber is freed. */
export function markAbsent(s: SimState, actor: Actor, staffId: string) {
  const st = staffOf(s, staffId);
  assertScope(s, actor, st.businessId);
  const b = live(s, staffId);
  if (b.status !== 'calling' || !b.ticketId) throw new SimError('No called customer');
  const t = ticket(s, b.ticketId);
  saveUndo(s, staffId, `Absent ${t.code}`, t, b);
  t.status = 'waiting';
  t.barberId = undefined;
  t.arrived = false;
  b.status = 'available';
  b.ticketId = null;
  b.since = now(s);
  summon(s, t);
  log(s, { businessId: st.businessId, locationId: b.locationId, kind: 'queue', level: 'warn', text: `${st.name}: ${t.code} not present — grace period started` });
  sealUndo(s, staffId, t);
}

export function confirmArrival(s: SimState, actor: Actor, ticketId: string) {
  const t = ticket(s, ticketId);
  assertScope(s, actor, t.businessId);
  if (t.status !== 'waiting') throw new SimError('Ticket is not waiting');
  t.arrived = true;
  t.arrivedAt = now(s);
  history(t, now(s), `Arrival confirmed by ${actor.name}`);
  t.rev++;
  log(s, { businessId: t.businessId, locationId: t.locationId, kind: 'queue', level: 'info', text: `${actor.name} confirmed ${t.code} arrived` });
}

export function staffCancel(s: SimState, actor: Actor, ticketId: string, reason: string) {
  const t = ticket(s, ticketId);
  assertScope(s, actor, t.businessId);
  if (!ACTIVE.includes(t.status)) throw new SimError('Ticket is not active');
  releaseBarberOf(s, t);
  t.status = 'cancelled';
  t.cancelledBy = 'shop';
  t.cancelReason = reason;
  history(t, now(s), `Cancelled by ${actor.name}: ${reason}`);
  t.rev++;
  notifyCustomer(s, t, 'cancelled', `Ticket ${t.code} cancelled by the shop`, reason);
  log(s, { businessId: t.businessId, locationId: t.locationId, kind: 'queue', level: 'warn', text: `${actor.name} cancelled ${t.code}: ${reason}` });
}

export function requeueTicket(s: SimState, actor: Actor, ticketId: string) {
  const t = ticket(s, ticketId);
  assertScope(s, actor, t.businessId);
  if (t.status !== 'waiting') throw new SimError('Only waiting tickets can be moved');
  const l = loc(s, t.locationId);
  if (t.type === 'reservation') t.protected = false;
  placeAfter(s, t, l.policy.requeueOffset);
  history(t, now(s), `Moved back ${l.policy.requeueOffset} places by ${actor.name}`);
  log(s, { businessId: t.businessId, locationId: l.id, kind: 'queue', level: 'info', text: `${actor.name} moved ${t.code} back ${l.policy.requeueOffset} places` });
}

export function undo(s: SimState, actor: Actor, staffId: string) {
  const u = s.undo[staffId];
  if (!u) throw new SimError('Nothing to undo');
  if (Date.now() - u.realAt > 30_000) {
    delete s.undo[staffId];
    throw new SimError('Undo window (30s) has passed');
  }
  const t = ticket(s, u.ticket.id);
  assertScope(s, actor, t.businessId);
  if (t.rev !== u.afterRev) throw new SimError('Ticket changed since — cannot undo safely');
  const b = s.barbers[staffId];
  if (b && b.ticketId && b.ticketId !== u.ticket.id) throw new SimError('You have moved on to another customer');
  if (u.label.startsWith('Complete')) {
    const st = staffOf(s, staffId);
    st.served = Math.max(0, st.served - 1);
  }
  Object.assign(t, u.ticket, { rev: t.rev + 1 });
  history(t, now(s), `Undo: ${u.label}`);
  s.barbers[staffId] = { ...u.barber };
  delete s.undo[staffId];
  log(s, { businessId: t.businessId, locationId: t.locationId, kind: 'queue', level: 'warn', text: `${actor.name} undid "${u.label}"` });
}

export function shiftEndsSoon(st: Staff, locId: string, n: number) {
  const sh = shiftFor(st, locId, dayKey(n));
  return sh ? sh.end : null;
}

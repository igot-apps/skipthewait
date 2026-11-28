// Business owner commands (always tenant-scoped).
import type { Actor, DayHours, Network, QueuePolicy, SimState, Staff } from './types';
import { SimError } from './types';
import { assertScope, biz, history, loc, log, now, planOf, audit } from './ctx';
import { createPayment, resolvePayment, type PayOutcome } from './billing';
import { notifyCustomer } from './notify';
import { DEFAULT_POLICY, hours, shifts } from './defaults';
import { endOfDay } from './tick';
import { DAY, dayKey, fmtDate, slugify, uid } from './util';

export function updateBusiness(s: SimState, actor: Actor, bizId: string, patch: Partial<{ name: string; tagline: string; ownerPhone: string; email: string; brandColor: string }>) {
  assertScope(s, actor, bizId);
  const b = biz(s, bizId);
  Object.assign(b, patch);
  log(s, { businessId: b.id, kind: 'platform', level: 'info', text: `${actor.name} updated business profile` });
}

export function addLocation(s: SimState, actor: Actor, bizId: string, input: { name: string; address: string; city: string }) {
  assertScope(s, actor, bizId);
  const b = biz(s, bizId);
  const plan = planOf(s, b);
  const count = s.locations.filter((l) => l.businessId === bizId && l.status === 'active').length;
  if (count >= plan.limits.locations) throw new SimError(`Your ${plan.name} plan allows ${plan.limits.locations} location(s). Upgrade to add more.`);
  if (!input.name.trim()) throw new SimError('Location name required');
  let slug = slugify(input.name);
  if (s.locations.some((l) => l.businessId === bizId && l.slug === slug)) slug += '-' + (count + 1);
  const l = {
    id: uid('loc'), businessId: bizId, name: input.name.trim(), slug, address: input.address, city: input.city, hours: hours(), policy: { ...DEFAULT_POLICY },
    status: 'active' as const, paused: false, closure: null, outage: false, outbox: [], counter: { date: dayKey(now(s)), n: 0, r: 0 },
    autopilot: { customers: false, barbers: false, intensity: 1 }, createdAt: now(s),
  };
  s.locations.push(l);
  log(s, { businessId: bizId, locationId: l.id, kind: 'platform', level: 'success', text: `New location "${l.name}" added` });
  return l;
}

export function updateLocation(s: SimState, actor: Actor, locId: string, patch: Partial<{ name: string; address: string; city: string; hours: DayHours[]; policy: QueuePolicy; paused: boolean }>) {
  const l = loc(s, locId);
  assertScope(s, actor, l.businessId);
  if (patch.policy) {
    const p = patch.policy;
    if (p.reservationSharePct < 0 || p.reservationSharePct > 100) throw new SimError('Reservation share must be 0–100%');
    if (p.graceMinutes < 1) throw new SimError('Grace period must be at least 1 minute');
  }
  Object.assign(l, patch);
  log(s, { businessId: l.businessId, locationId: l.id, kind: 'queue', level: 'info', text: `${actor.name} updated ${Object.keys(patch).join(', ')} for ${l.name}` });
}

export function archiveLocation(s: SimState, actor: Actor, locId: string) {
  const l = loc(s, locId);
  assertScope(s, actor, l.businessId);
  if (s.locations.filter((x) => x.businessId === l.businessId && x.status === 'active').length <= 1) throw new SimError('A business needs at least one active location');
  if (s.tickets.some((t) => t.locationId === l.id && ['waiting', 'called', 'serving', 'scheduled'].includes(t.status))) throw new SimError('Location has active tickets or bookings');
  l.status = 'archived';
  log(s, { businessId: l.businessId, locationId: l.id, kind: 'platform', level: 'warn', text: `Location ${l.name} archived` });
}

/** Unexpected closure: cancel today's queue, offer rebooking to today's reservations. */
export function closeToday(s: SimState, actor: Actor, locId: string, reason: string) {
  const l = loc(s, locId);
  assertScope(s, actor, l.businessId);
  if (!reason.trim()) throw new SimError('Give customers a reason');
  const n = now(s);
  for (const t of s.tickets) {
    if (t.locationId === l.id && t.date === dayKey(n) && t.type === 'reservation' && ['scheduled', 'pending_confirmation'].includes(t.status)) {
      t.status = 'cancelled';
      t.cancelledBy = 'shop';
      t.cancelReason = reason;
      history(t, n, 'Shop closed unexpectedly');
      notifyCustomer(s, t, 'shop_closed', `${l.name} closed today`, `${reason}. Sorry! Please rebook from the shop link — your booking priority has been noted.`);
    }
  }
  endOfDay(s, l, `${l.name} had to close unexpectedly: ${reason}. We're sorry — please rebook or join another day.`);
  l.closure = { date: dayKey(n), reason, at: n };
  log(s, { businessId: l.businessId, locationId: l.id, kind: 'queue', level: 'error', text: `${actor.name} closed ${l.name} for today: ${reason}` });
}

export function reopenToday(s: SimState, actor: Actor, locId: string) {
  const l = loc(s, locId);
  assertScope(s, actor, l.businessId);
  l.closure = null;
  log(s, { businessId: l.businessId, locationId: l.id, kind: 'queue', level: 'success', text: `${l.name} reopened` });
}

export function upsertService(s: SimState, actor: Actor, bizId: string, svc: { id?: string; name: string; durationMin: number; price: number; active: boolean }) {
  assertScope(s, actor, bizId);
  if (!svc.name.trim()) throw new SimError('Service name required');
  if (svc.durationMin < 5 || svc.durationMin > 240) throw new SimError('Duration must be 5–240 min');
  if (svc.price < 0) throw new SimError('Price cannot be negative');
  if (svc.id) {
    const ex = s.services.find((x) => x.id === svc.id && x.businessId === bizId);
    if (!ex) throw new SimError('Service not found');
    Object.assign(ex, svc);
  } else s.services.push({ ...svc, id: uid('svc'), businessId: bizId });
  log(s, { businessId: bizId, kind: 'platform', level: 'info', text: `Service "${svc.name}" saved` });
}

export function barberCount(s: SimState, bizId: string) {
  return s.staff.filter((x) => x.businessId === bizId && x.role === 'barber' && x.status !== 'disabled').length;
}

export function inviteStaff(s: SimState, actor: Actor, bizId: string, input: { name: string; phone: string; locationIds: string[] }) {
  assertScope(s, actor, bizId);
  const b = biz(s, bizId);
  const plan = planOf(s, b);
  if (barberCount(s, bizId) >= plan.limits.barbers) throw new SimError(`Your ${plan.name} plan allows ${plan.limits.barbers} barbers. Upgrade to add more.`);
  if (!input.name.trim() || !/^0\d{9}$/.test(input.phone)) throw new SimError('Name and a valid phone are required');
  if (!input.locationIds.length) throw new SimError('Assign at least one location');
  if (s.staff.some((x) => x.businessId === bizId && x.phone === input.phone && x.status !== 'disabled')) throw new SimError('A staff member with this phone already exists');
  const st: Staff = {
    id: uid('st'), businessId: bizId, name: input.name.trim(), phone: input.phone, role: 'barber', status: 'invited', locationIds: input.locationIds,
    shifts: shifts([1, 2, 3, 4, 5, 6]), extraShifts: [], absences: [], speed: 1, learned: 1, served: 0,
    inviteCode: String(Math.floor(100000 + Math.random() * 900000)), createdAt: now(s),
  };
  s.staff.push(st);
  s.notifications.unshift({ id: uid('n'), at: now(s), businessId: bizId, phone: st.phone, audience: 'barber', channel: 'sms', kind: 'invite', title: 'Staff invite', body: `${b.name} invited you to SkipTheWait. Code: ${st.inviteCode}`, status: 'delivered', read: false });
  log(s, { businessId: bizId, kind: 'platform', level: 'info', text: `${actor.name} invited ${st.name} (code ${st.inviteCode})` });
  return st;
}

export function acceptInvite(s: SimState, code: string) {
  const st = s.staff.find((x) => x.inviteCode === code.trim() && x.status === 'invited');
  if (!st) throw new SimError('Invalid or used invite code');
  st.status = 'active';
  st.inviteCode = undefined;
  log(s, { businessId: st.businessId, kind: 'platform', level: 'success', text: `${st.name} accepted their invite and joined the team` });
  return st;
}

export function updateStaff(s: SimState, actor: Actor, staffId: string, patch: Partial<Pick<Staff, 'name' | 'phone' | 'locationIds' | 'shifts' | 'status'>>) {
  const st = s.staff.find((x) => x.id === staffId);
  if (!st) throw new SimError('Staff not found');
  assertScope(s, actor, st.businessId);
  if (st.role === 'owner' && patch.status === 'disabled') throw new SimError('Cannot disable the owner');
  if (patch.status === 'active' && st.status === 'disabled') {
    const plan = planOf(s, biz(s, st.businessId));
    if (barberCount(s, st.businessId) >= plan.limits.barbers) throw new SimError('Barber limit reached for your plan');
  }
  if (patch.status === 'disabled') {
    const b = s.barbers[st.id];
    if (b?.ticketId) throw new SimError(`${st.name} is serving a customer`);
    if (b) b.status = 'offline';
  }
  Object.assign(st, patch);
  log(s, { businessId: st.businessId, kind: 'platform', level: 'info', text: `${actor.name} updated staff ${st.name}` });
}

export function addExtraShift(s: SimState, actor: Actor, staffId: string, shift: { date: string; locationId: string; start: string; end: string }) {
  const st = s.staff.find((x) => x.id === staffId);
  if (!st) throw new SimError('Staff not found');
  assertScope(s, actor, st.businessId);
  if (shift.start >= shift.end) throw new SimError('Shift end must be after start');
  if (shift.date < dayKey(now(s))) throw new SimError('Pick today or a future date');
  st.extraShifts = st.extraShifts.filter((x) => x.date !== shift.date);
  st.extraShifts.push({ id: uid('xs'), ...shift });
  st.absences = st.absences.filter((a) => a.date !== shift.date);
  log(s, { businessId: st.businessId, locationId: shift.locationId, kind: 'booking', level: 'success', text: `${st.name} scheduled for ${fmtDate(Date.parse(shift.date))} ${shift.start}–${shift.end}` });
}

export function removeExtraShift(s: SimState, actor: Actor, staffId: string, shiftId: string) {
  const st = s.staff.find((x) => x.id === staffId);
  if (!st) throw new SimError('Staff not found');
  assertScope(s, actor, st.businessId);
  st.extraShifts = st.extraShifts.filter((x) => x.id !== shiftId);
}

export function markStaffAbsent(s: SimState, actor: Actor, staffId: string, date: string, reason: string) {
  const st = s.staff.find((x) => x.id === staffId);
  if (!st) throw new SimError('Staff not found');
  assertScope(s, actor, st.businessId);
  st.absences = [...st.absences.filter((a) => a.date !== date), { date, reason }];
  st.extraShifts = st.extraShifts.filter((x) => x.date !== date);
  const b = s.barbers[st.id];
  if (date === dayKey(now(s)) && b && b.status !== 'offline') {
    if (b.ticketId) {
      const t = s.tickets.find((x) => x.id === b.ticketId);
      if (t && t.status === 'called') {
        t.status = 'waiting';
        t.barberId = undefined;
        history(t, now(s), `${st.name} unavailable — returned to front of queue`);
      }
      if (t?.status === 'serving') throw new SimError(`${st.name} is mid-service. Complete it first.`);
    }
    b.status = 'offline';
    b.ticketId = null;
  }
  log(s, { businessId: st.businessId, kind: 'queue', level: 'warn', text: `${st.name} marked absent on ${fmtDate(Date.parse(date))}: ${reason}` });
}

export function removeAbsence(s: SimState, actor: Actor, staffId: string, date: string) {
  const st = s.staff.find((x) => x.id === staffId);
  if (!st) throw new SimError('Staff not found');
  assertScope(s, actor, st.businessId);
  st.absences = st.absences.filter((a) => a.date !== date);
}

export function startSubscriptionPayment(s: SimState, actor: Actor, bizId: string, input: { planId: string; network: Network; phone: string; coupon?: string }) {
  assertScope(s, actor, bizId);
  const b = biz(s, bizId);
  if (b.status === 'suspended') throw new SimError('Account suspended — contact support');
  if (s.payments.some((p) => p.businessId === bizId && p.status === 'pending')) throw new SimError('A payment prompt is already pending. Approve or cancel it first.');
  const plan = s.plans.find((p) => p.id === input.planId && p.active);
  if (!plan) throw new SimError('Plan unavailable');
  const st = b.subscription.status;
  const kind = st === 'expired' || st === 'cancelled' ? 'reactivation' : st === 'trial' ? 'new' : plan.id !== b.subscription.planId ? 'upgrade' : 'renewal';
  const p = createPayment(s, b, plan.id, input.network, input.phone, kind, false, input.coupon || undefined);
  audit(s, actor, 'billing.payment_started', { businessId: bizId, target: p.reference, detail: `${plan.name} via ${input.network}` });
  return p;
}

export function answerMomoPrompt(s: SimState, actor: Actor, paymentId: string, outcome: PayOutcome) {
  const p = s.payments.find((x) => x.id === paymentId);
  if (!p) throw new SimError('Payment not found');
  assertScope(s, actor, p.businessId);
  return resolvePayment(s, paymentId, outcome);
}

export function setAutoRenew(s: SimState, actor: Actor, bizId: string, on: boolean) {
  assertScope(s, actor, bizId);
  const b = biz(s, bizId);
  if (on && !b.subscription.momo) throw new SimError('Make one Mobile Money payment first to save a wallet for auto-renewal');
  b.subscription.autoRenew = on;
  log(s, { businessId: bizId, kind: 'billing', level: 'info', text: `Auto-renew turned ${on ? 'on' : 'off'}` });
}

export function cancelSubscription(s: SimState, actor: Actor, bizId: string) {
  assertScope(s, actor, bizId);
  const b = biz(s, bizId);
  b.subscription.autoRenew = false;
  log(s, { businessId: bizId, kind: 'billing', level: 'warn', text: `${b.name} turned off renewal — access continues until ${fmtDate(b.subscription.periodEnd)}` });
}

export function createSupportTicket(s: SimState, actor: Actor, bizId: string, input: { subject: string; category: string; text: string; priority: 'low' | 'normal' | 'high' }) {
  assertScope(s, actor, bizId);
  if (!input.subject.trim() || !input.text.trim()) throw new SimError('Subject and message required');
  const n = now(s);
  s.supportTickets.unshift({ id: uid('sup'), businessId: bizId, subject: input.subject, category: input.category, status: 'open', priority: input.priority, createdAt: n, updatedAt: n, messages: [{ at: n, from: 'owner', name: actor.name, text: input.text }] });
  log(s, { businessId: bizId, kind: 'platform', level: 'info', text: `Support request: ${input.subject}` });
}

export function ownerReplySupport(s: SimState, actor: Actor, ticketId: string, text: string) {
  const t = s.supportTickets.find((x) => x.id === ticketId);
  if (!t) throw new SimError('Support ticket not found');
  assertScope(s, actor, t.businessId);
  t.messages.push({ at: now(s), from: 'owner', name: actor.name, text });
  t.status = 'open';
  t.updatedAt = now(s);
}

export const daysLeft = (s: SimState, until?: number) => (until ? Math.ceil((until - now(s)) / DAY) : 0);

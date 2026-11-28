// Platform owner / support agent commands. Every action is audited.
import type { Actor, Announcement, Business, Coupon, Plan, PlatformSettings, SimState } from './types';
import { SimError } from './types';
import { assertPlatform, audit, biz, log, now } from './ctx';
import { notifyCustomer, notifyOwner } from './notify';
import { DEFAULT_POLICY, DEFAULT_SERVICES, hours } from './defaults';
import { DAY, MIN, dayKey, fmtDate, money, slugify, uid } from './util';

export interface RegisterInput {
  name: string;
  ownerName: string;
  ownerPhone: string;
  email: string;
  city: string;
  locationName: string;
  address: string;
  planId?: string;
}

export function registerBusiness(s: SimState, actor: Actor, input: RegisterInput) {
  if (actor.role !== 'public') assertPlatform(actor, true);
  else if (!s.settings.signupsOpen) throw new SimError('New registrations are temporarily closed.');
  if (s.settings.maintenance.enabled && actor.role === 'public') throw new SimError(s.settings.maintenance.message);
  if (!input.name.trim() || !input.ownerName.trim()) throw new SimError('Business and owner names are required');
  if (!/^0\d{9}$/.test(input.ownerPhone)) throw new SimError('Enter a valid 10-digit phone number');
  if (s.businesses.some((b) => b.ownerPhone === input.ownerPhone)) throw new SimError('An account with this phone already exists. Sign in instead.');
  const n = now(s);
  let slug = slugify(input.name);
  if (s.businesses.some((b) => b.slug === slug)) slug += '-' + Math.random().toString(36).slice(2, 5);
  const plan = s.plans.find((p) => p.id === (input.planId ?? 'plan_starter')) ?? s.plans[0];
  const trialDays = plan.trialDays || s.settings.defaultTrialDays;
  const b: Business = {
    id: uid('biz'), name: input.name.trim(), slug, ownerName: input.ownerName.trim(), ownerPhone: input.ownerPhone, email: input.email, city: input.city,
    createdAt: n, status: 'active',
    subscription: { planId: plan.id, status: 'trial', startedAt: n, trialEndsAt: n + trialDays * DAY, periodEnd: n + trialDays * DAY, autoRenew: false, renewAttempts: 0, reminders: [] },
    smsUsed: 0, brandColor: '#0f766e', tagline: '', notes: [], source: actor.role === 'public' ? 'signup' : 'admin',
  };
  s.businesses.push(b);
  const locId = uid('loc');
  s.locations.push({
    id: locId, businessId: b.id, name: input.locationName.trim() || 'Main shop', slug: slugify(input.locationName || 'main'), address: input.address, city: input.city,
    hours: hours(), policy: { ...DEFAULT_POLICY }, status: 'active', paused: false, closure: null, outage: false, outbox: [], counter: { date: dayKey(n), n: 0, r: 0 },
    autopilot: { customers: false, barbers: false, intensity: 1 }, createdAt: n,
  });
  s.staff.push({ id: uid('st'), businessId: b.id, name: b.ownerName, phone: b.ownerPhone, role: 'owner', status: 'active', locationIds: [locId], shifts: [], extraShifts: [], absences: [], speed: 1, learned: 1, served: 0, createdAt: n });
  for (const sv of DEFAULT_SERVICES.slice(0, 4)) s.services.push({ id: uid('svc'), businessId: b.id, active: true, ...sv });
  log(s, { businessId: b.id, kind: 'platform', level: 'success', text: `New business registered: ${b.name} (${b.city}) â€” ${trialDays}-day ${plan.name} trial started` });
  audit(s, actor, 'business.register', { businessId: b.id, target: b.name });
  notifyOwner(s, b, 'welcome', `Welcome to ${s.settings.brandName}!`, `Your ${trialDays}-day free trial has started. Add services, invite barbers and share your QR code.`);
  return b;
}

export function suspendBusiness(s: SimState, actor: Actor, bizId: string, reason: string) {
  assertPlatform(actor, true);
  if (!reason.trim()) throw new SimError('A reason is required');
  const b = biz(s, bizId);
  b.status = 'suspended';
  b.suspension = { at: now(s), reason, by: actor.name };
  for (const t of s.tickets) {
    if (t.businessId === bizId && ['waiting', 'called'].includes(t.status)) {
      t.status = 'cancelled';
      t.cancelledBy = 'system';
      t.cancelReason = 'Shop unavailable';
      notifyCustomer(s, t, 'shop_closed', 'Queue unavailable', 'This shop is temporarily unavailable online. Sorry for the inconvenience.');
    }
  }
  for (const bl of Object.values(s.barbers)) {
    const st = s.staff.find((x) => x.id === bl.staffId);
    if (st?.businessId === bizId) {
      bl.status = 'offline';
      bl.ticketId = null;
    }
  }
  notifyOwner(s, b, 'suspended', 'Account suspended', `Your account was suspended: ${reason}. Contact support to resolve.`);
  audit(s, actor, 'business.suspend', { businessId: bizId, target: b.name, detail: reason });
  log(s, { businessId: bizId, kind: 'platform', level: 'error', text: `${b.name} suspended by ${actor.name}: ${reason}` });
}

export function reactivateBusiness(s: SimState, actor: Actor, bizId: string) {
  assertPlatform(actor, true);
  const b = biz(s, bizId);
  b.status = 'active';
  b.suspension = undefined;
  notifyOwner(s, b, 'reactivated', 'Account reactivated', 'Your account is active again.');
  audit(s, actor, 'business.reactivate', { businessId: bizId, target: b.name });
  log(s, { businessId: bizId, kind: 'platform', level: 'success', text: `${b.name} reactivated by ${actor.name}` });
}

export function adjustSubscription(s: SimState, actor: Actor, bizId: string, op: { kind: 'extend_trial' | 'grant_days' | 'change_plan' | 'custom_price' | 'coupon' | 'expire'; days?: number; planId?: string; price?: number | null; code?: string }) {
  assertPlatform(actor, true);
  const b = biz(s, bizId);
  const sub = b.subscription;
  const n = now(s);
  let detail = '';
  switch (op.kind) {
    case 'extend_trial': {
      if (!op.days || op.days < 1) throw new SimError('Days required');
      const base = sub.status === 'trial' && sub.trialEndsAt ? Math.max(n, sub.trialEndsAt) : n;
      sub.status = 'trial';
      sub.trialEndsAt = base + op.days * DAY;
      sub.periodEnd = sub.trialEndsAt;
      sub.reminders = [];
      detail = `Trial extended ${op.days}d â†’ ${fmtDate(sub.trialEndsAt)}`;
      break;
    }
    case 'grant_days': {
      if (!op.days || op.days < 1) throw new SimError('Days required');
      sub.periodEnd = Math.max(n, sub.periodEnd) + op.days * DAY;
      if (sub.status !== 'trial') sub.status = 'active';
      else sub.trialEndsAt = sub.periodEnd;
      sub.graceUntil = undefined;
      detail = `${op.days} complimentary days â†’ ${fmtDate(sub.periodEnd)}`;
      break;
    }
    case 'change_plan': {
      const plan = s.plans.find((p) => p.id === op.planId);
      if (!plan) throw new SimError('Plan not found');
      sub.planId = plan.id;
      detail = `Plan changed to ${plan.name} (no charge)`;
      break;
    }
    case 'custom_price':
      sub.customPrice = op.price ?? undefined;
      detail = op.price ? `Custom price ${money(op.price)}` : 'Custom price removed';
      break;
    case 'coupon': {
      const c = s.coupons.find((x) => x.code.toUpperCase() === (op.code ?? '').toUpperCase() && x.active);
      if (!c) throw new SimError('Coupon not found');
      sub.coupon = { code: c.code, pct: c.pct, cyclesLeft: c.cycles };
      c.uses++;
      detail = `Coupon ${c.code} (${c.pct}% Ã— ${c.cycles} cycles)`;
      break;
    }
    case 'expire':
      sub.status = 'expired';
      sub.periodEnd = n;
      detail = 'Subscription force-expired';
      break;
  }
  audit(s, actor, 'subscription.' + op.kind, { businessId: bizId, target: b.name, detail });
  log(s, { businessId: bizId, kind: 'billing', level: 'info', text: `${actor.name}: ${detail} for ${b.name}` });
}

export function upsertPlan(s: SimState, actor: Actor, plan: Partial<Plan> & { name: string }) {
  assertPlatform(actor, true);
  if (!plan.name.trim()) throw new SimError('Plan name required');
  if ((plan.price ?? 0) < 0) throw new SimError('Price must be positive');
  if (plan.id) {
    const ex = s.plans.find((p) => p.id === plan.id);
    if (!ex) throw new SimError('Plan not found');
    Object.assign(ex, plan);
    audit(s, actor, 'plan.update', { target: ex.name, detail: `${money(ex.price)}/${ex.billingDays}d` });
  } else {
    const p: Plan = {
      id: uid('plan'), name: plan.name, description: plan.description ?? '', price: plan.price ?? 0, billingDays: plan.billingDays ?? 30, trialDays: plan.trialDays ?? 14,
      limits: plan.limits ?? { locations: 1, barbers: 3, monthlyTickets: 1000, bookingDaysAhead: 7, smsPerMonth: 0 },
      features: plan.features ?? { whatsapp: true, push: true, sms: false, tv: true, bookings: true, analytics: false }, active: true, public: plan.public ?? true, createdAt: now(s),
    };
    s.plans.push(p);
    audit(s, actor, 'plan.create', { target: p.name, detail: `${money(p.price)}/${p.billingDays}d` });
  }
}

export function upsertCoupon(s: SimState, actor: Actor, c: Omit<Coupon, 'uses'> & { uses?: number }) {
  assertPlatform(actor, true);
  if (!/^[A-Z0-9-]{3,20}$/i.test(c.code)) throw new SimError('Code must be 3â€“20 letters/numbers');
  if (c.pct <= 0 || c.pct > 100) throw new SimError('Discount must be 1â€“100%');
  const ex = s.coupons.find((x) => x.code.toUpperCase() === c.code.toUpperCase());
  if (ex) Object.assign(ex, c, { code: ex.code });
  else s.coupons.push({ ...c, code: c.code.toUpperCase(), uses: 0 });
  audit(s, actor, 'coupon.save', { target: c.code.toUpperCase(), detail: `${c.pct}% Ã— ${c.cycles}` });
}

export function refundPayment(s: SimState, actor: Actor, paymentId: string, reason: string) {
  assertPlatform(actor, true);
  const p = s.payments.find((x) => x.id === paymentId);
  if (!p || p.status !== 'success') throw new SimError('Only successful payments can be refunded');
  if (!reason.trim()) throw new SimError('Reason required');
  p.status = 'refunded';
  p.failureReason = reason;
  const b = biz(s, p.businessId);
  notifyOwner(s, b, 'refund', 'Refund issued', `${money(p.amount)} refunded to ${p.network} ${p.phone}. ${reason}`);
  audit(s, actor, 'payment.refund', { businessId: p.businessId, target: p.reference, detail: `${money(p.amount)} â€” ${reason}` });
  log(s, { businessId: p.businessId, kind: 'billing', level: 'warn', text: `Refund ${money(p.amount)} for ${p.reference}` });
}

export function startSupportSession(s: SimState, actor: Actor, bizId: string, reason: string, scope: 'read' | 'write', minutes: number) {
  assertPlatform(actor);
  if (reason.trim().length < 8) throw new SimError('Describe the reason (min 8 characters) â€” it is shown to the business');
  if (scope === 'write' && actor.role !== 'platform_owner') throw new SimError('Only the platform owner can open write-access sessions');
  const b = biz(s, bizId);
  const n = now(s);
  for (const x of s.supportSessions) if (x.adminId === actor.adminId && !x.endedAt && x.expiresAt > n) x.endedAt = n;
  const sess = { id: uid('ss'), adminId: actor.adminId ?? 'unknown', adminName: actor.name, businessId: bizId, reason, scope, startedAt: n, expiresAt: n + Math.min(120, Math.max(5, minutes)) * MIN };
  s.supportSessions.unshift(sess);
  audit(s, actor, 'support.session_start', { businessId: bizId, target: b.name, detail: `${scope} access, ${minutes} min: ${reason}` });
  notifyOwner(s, b, 'support_access', 'Support access granted', `${actor.name} from ${s.settings.brandName} support has ${scope} access to your dashboard until ${new Date(sess.expiresAt).toISOString().slice(11, 16)}. Reason: ${reason}`);
  return sess;
}

export function endSupportSession(s: SimState, actor: Actor, sessionId: string) {
  const x = s.supportSessions.find((y) => y.id === sessionId);
  if (!x) throw new SimError('Session not found');
  x.endedAt = now(s);
  audit(s, actor, 'support.session_end', { businessId: x.businessId });
}

export function adminReplySupport(s: SimState, actor: Actor, ticketId: string, text: string, status: 'open' | 'pending' | 'resolved') {
  assertPlatform(actor);
  const t = s.supportTickets.find((x) => x.id === ticketId);
  if (!t) throw new SimError('Ticket not found');
  if (text.trim()) t.messages.push({ at: now(s), from: 'admin', name: actor.name, text });
  t.status = status;
  t.updatedAt = now(s);
  audit(s, actor, 'support.reply', { businessId: t.businessId, target: t.subject, detail: status });
  if (text.trim()) notifyOwner(s, biz(s, t.businessId), 'support_reply', 'Support replied', text.slice(0, 120));
}

export function upsertAnnouncement(s: SimState, actor: Actor, a: Partial<Announcement> & { title: string; body: string }) {
  assertPlatform(actor, true);
  if (!a.title.trim()) throw new SimError('Title required');
  if (a.id) {
    const ex = s.announcements.find((x) => x.id === a.id);
    if (!ex) throw new SimError('Not found');
    Object.assign(ex, a);
  } else s.announcements.unshift({ id: uid('an'), audience: 'all', severity: 'info', active: true, createdAt: now(s), by: actor.name, ...a } as Announcement);
  audit(s, actor, 'announcement.save', { target: a.title, detail: `${a.audience ?? 'all'} Â· ${a.active === false ? 'inactive' : 'active'}` });
}

export function updateSettings(s: SimState, actor: Actor, patch: Partial<PlatformSettings>) {
  assertPlatform(actor, true);
  const before = JSON.stringify(s.settings.maintenance);
  Object.assign(s.settings, patch);
  audit(s, actor, 'settings.update', { detail: Object.keys(patch).join(', ') });
  if (patch.maintenance && JSON.stringify(patch.maintenance) !== before) {
    log(s, { kind: 'system', level: patch.maintenance.enabled ? 'warn' : 'success', text: `Maintenance mode ${patch.maintenance.enabled ? 'ENABLED' : 'disabled'} by ${actor.name}` });
  }
}

export function addNote(s: SimState, actor: Actor, bizId: string, text: string) {
  assertPlatform(actor);
  if (!text.trim()) throw new SimError('Note is empty');
  biz(s, bizId).notes.unshift({ at: now(s), by: actor.name, text });
  audit(s, actor, 'business.note', { businessId: bizId });
}

export function resolveIncident(s: SimState, actor: Actor, id: string) {
  assertPlatform(actor);
  const i = s.incidents.find((x) => x.id === id);
  if (!i) throw new SimError('Incident not found');
  i.resolvedAt = now(s);
  audit(s, actor, 'incident.resolve', { target: i.service, detail: i.text });
}

export function viewSensitive(s: SimState, actor: Actor, bizId: string, what: string) {
  audit(s, actor, 'data.view', { businessId: bizId, detail: what });
}

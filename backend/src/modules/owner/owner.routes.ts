// Business owner settings: /api/businesses/:businessId/...  (owner only; platform admins via a support session).
// Ported from simulation/src/engine/cmdOwner.ts. Changes that affect the live queue go through the location lock.
import { Router, type Request } from 'express';
import { z } from 'zod';
import { Prisma } from '../../generated/prisma';
import { prisma } from '../../shared/utils/prisma';
import { badRequest, conflict, notFound } from '../../shared/utils/errors';
import { DAY, dayKey, digits, num, parse, phoneSchema, slugify } from '../../shared/utils/common';
import { nowMs } from '../../shared/utils/clock';
import { authenticate } from '../../shared/middleware/auth.middleware';
import { businessAccess } from '../../shared/middleware/business-access';
import { audit, logEvent } from '../../shared/audit';
import { DEFAULT_POLICY, defaultHours, type PlanLimits } from '../../shared/defaults';
import { smsTo } from '../notifications/owner-notify';
import { withLocation } from '../queue/state';
import * as cmd from '../queue/engine/commands';

const router = Router({ mergeParams: true });
router.use(authenticate);
const read = businessAccess({ write: false });
const write = businessAccess({ write: true });
const bid = (req: Request) => String(req.params.businessId);
const by = (req: Request) => req.actor!.name + (req.access?.via === 'support' ? ' (support)' : '');
const trackSupport = async (req: Request, action: string, target?: string) => {
  if (req.access?.via === 'support') await audit(req.actor!, action, { businessId: bid(req), target, ip: req.ip });
};

async function planLimits(businessId: string) {
  const sub = await prisma.subscription.findUnique({ where: { businessId }, include: { plan: true } });
  return { name: sub?.plan.name ?? 'current', limits: (sub?.plan.limits ?? {}) as PlanLimits };
}
async function ownLocation(businessId: string, locationId: string) {
  const l = await prisma.location.findUnique({ where: { id: locationId } });
  if (!l || l.businessId !== businessId) throw notFound('Location');
  return l;
}
async function ownStaff(businessId: string, staffId: string) {
  const s = await prisma.staff.findUnique({ where: { id: staffId } });
  if (!s || s.businessId !== businessId) throw notFound('Staff member');
  return s;
}

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM time');
const hoursSchema = z.array(z.object({ open: hhmm, close: hhmm, closed: z.boolean() }).refine((h) => h.closed || h.open < h.close, 'Closing time must be after opening time')).length(7);
const policySchema = z.object({
  graceMinutes: z.number().int().min(1).max(60),
  maxRequeues: z.number().int().min(0).max(5),
  requeueOffset: z.number().int().min(1).max(20),
  remoteJoinCutoffMin: z.number().int().min(0).max(240),
  maxQueueLength: z.number().int().min(1).max(500),
  notifyAtPeopleAhead: z.number().int().min(0).max(20),
  defaultLeadMinutes: z.number().int().min(5).max(120),
  reservationsEnabled: z.boolean(),
  slotMinutes: z.number().int().min(10).max(120),
  reservationSharePct: z.number().int().min(0).max(100),
  reservationLateToleranceMin: z.number().int().min(0).max(60),
  reservationNoShowMin: z.number().int().min(5).max(120),
  maxActivePerPhone: z.number().int().min(1).max(5),
  maxTicketsPerDevicePerDay: z.number().int().min(1).max(20),
  noShowStrikeLimit: z.number().int().min(1).max(10),
  bookingConfirmMinutes: z.number().int().min(5).max(240),
}).partial();
const shiftsSchema = z.array(z.object({ day: z.number().int().min(0).max(6), start: hhmm, end: hhmm }).refine((s) => s.start < s.end, 'Shift end must be after start')).max(14);
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date');

// ───────────── profile ─────────────
router.patch('/', write, async (req, res) => {
  const b = parse(z.object({
    name: z.string().trim().min(2).max(80), tagline: z.string().trim().max(120), email: z.string().trim().email().or(z.literal('')),
    brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Pick a colour'), city: z.string().trim().max(60),
  }).partial(), req.body);
  const r = await prisma.business.update({ where: { id: bid(req) }, data: b });
  await logEvent({ businessId: r.id, kind: 'platform', text: `${by(req)} updated business profile` });
  await trackSupport(req, 'owner.profile_update');
  res.json({ success: true, data: { id: r.id, name: r.name, tagline: r.tagline, email: r.email, brandColor: r.brandColor, city: r.city } });
});

// ───────────── locations ─────────────
router.post('/locations', write, async (req, res) => {
  const b = parse(z.object({ name: z.string().trim().min(2, 'Location name required').max(60), address: z.string().trim().max(160).default(''), city: z.string().trim().max(60).default('') }), req.body);
  const { name: planName, limits } = await planLimits(bid(req));
  const count = await prisma.location.count({ where: { businessId: bid(req), status: 'active' } });
  if (count >= limits.locations) throw badRequest(`Your ${planName} plan allows ${limits.locations} location(s). Upgrade to add more.`);
  let slug = slugify(b.name);
  if (await prisma.location.findFirst({ where: { businessId: bid(req), slug } })) slug += '-' + (count + 1);
  const l = await prisma.location.create({ data: { businessId: bid(req), ...b, slug, hours: defaultHours(), policy: DEFAULT_POLICY, counterDate: dayKey(nowMs()) } });
  await logEvent({ businessId: l.businessId, locationId: l.id, kind: 'platform', level: 'success', text: `New location "${l.name}" added` });
  await trackSupport(req, 'owner.location_add', l.name);
  res.status(201).json({ success: true, data: l });
});

router.patch('/locations/:locationId', write, async (req, res) => {
  const l = await ownLocation(bid(req), String(req.params.locationId));
  const b = parse(z.object({ name: z.string().trim().min(2).max(60), address: z.string().trim().max(160), city: z.string().trim().max(60), hours: hoursSchema, policy: policySchema }).partial(), req.body);
  const data: Prisma.LocationUpdateInput = { ...b, policy: b.policy ? { ...(l.policy as object), ...b.policy } : undefined, hours: b.hours };
  const r = await prisma.location.update({ where: { id: l.id }, data });
  await logEvent({ businessId: l.businessId, locationId: l.id, kind: 'queue', text: `${by(req)} updated ${Object.keys(b).join(', ')} for ${l.name}` });
  await trackSupport(req, 'owner.location_update', l.name);
  res.json({ success: true, data: r });
});

router.post('/locations/:locationId/archive', write, async (req, res) => {
  const l = await ownLocation(bid(req), String(req.params.locationId));
  if ((await prisma.location.count({ where: { businessId: l.businessId, status: 'active' } })) <= 1) throw badRequest('A business needs at least one active location');
  if (await prisma.ticket.findFirst({ where: { locationId: l.id, status: { in: ['waiting', 'called', 'serving', 'scheduled', 'pending_confirmation'] } } })) throw badRequest('Location has active tickets or bookings');
  if (await prisma.barberLive.findFirst({ where: { locationId: l.id, status: { not: 'offline' } } })) throw badRequest('Barbers are still clocked in here');
  await prisma.location.update({ where: { id: l.id }, data: { status: 'archived' } });
  await logEvent({ businessId: l.businessId, locationId: l.id, kind: 'platform', level: 'warn', text: `Location ${l.name} archived` });
  await trackSupport(req, 'owner.location_archive', l.name);
  res.json({ success: true });
});

router.post('/locations/:locationId/close-today', write, async (req, res) => {
  const l = await ownLocation(bid(req), String(req.params.locationId));
  const b = parse(z.object({ reason: z.string().trim().min(3, 'Give customers a reason').max(200) }), req.body);
  await withLocation(l.id, (s) => cmd.closeToday(s, b.reason, by(req)));
  await trackSupport(req, 'owner.close_today', l.name);
  res.json({ success: true });
});
router.post('/locations/:locationId/reopen', write, async (req, res) => {
  const l = await ownLocation(bid(req), String(req.params.locationId));
  await withLocation(l.id, (s) => cmd.reopenToday(s, by(req)));
  res.json({ success: true });
});
router.post('/locations/:locationId/pause', write, async (req, res) => {
  const l = await ownLocation(bid(req), String(req.params.locationId));
  const b = parse(z.object({ paused: z.boolean() }), req.body);
  await withLocation(l.id, (s) => cmd.setPaused(s, b.paused, by(req)));
  res.json({ success: true });
});

// ───────────── services ─────────────
const serviceSchema = z.object({
  name: z.string().trim().min(1, 'Service name required').max(60),
  durationMin: z.number().int().min(5, 'Duration must be 5–240 min').max(240, 'Duration must be 5–240 min'),
  price: z.number().min(0, 'Price cannot be negative').max(100000),
  active: z.boolean().default(true),
  sortOrder: z.number().int().optional(),
});
router.post('/services', write, async (req, res) => {
  const b = parse(serviceSchema, req.body);
  const sortOrder = b.sortOrder ?? (await prisma.service.count({ where: { businessId: bid(req) } }));
  const r = await prisma.service.create({ data: { ...b, sortOrder, businessId: bid(req) } });
  await logEvent({ businessId: bid(req), kind: 'platform', text: `Service "${r.name}" added` });
  res.status(201).json({ success: true, data: { ...r, price: num(r.price) } });
});
router.patch('/services/:serviceId', write, async (req, res) => {
  const ex = await prisma.service.findUnique({ where: { id: String(req.params.serviceId) } });
  if (!ex || ex.businessId !== bid(req)) throw notFound('Service');
  const b = parse(serviceSchema.partial(), req.body);
  if (b.active === false && (await prisma.service.count({ where: { businessId: bid(req), active: true } })) <= 1 && ex.active) throw badRequest('Keep at least one active service');
  const r = await prisma.service.update({ where: { id: ex.id }, data: b });
  await logEvent({ businessId: bid(req), kind: 'platform', text: `Service "${r.name}" saved` });
  res.json({ success: true, data: { ...r, price: num(r.price) } });
});

// ───────────── team ─────────────
const staffView = (s: Awaited<ReturnType<typeof ownStaff>>) => ({
  id: s.id, name: s.name, phone: s.phone, email: s.email, role: s.role, status: s.status, locationIds: s.locationIds, shifts: s.shifts, extraShifts: s.extraShifts,
  absences: s.absences, learned: s.learned, served: s.served, lastLoginAt: s.lastLoginAt, createdAt: s.createdAt,
  inviteCode: s.status === 'invited' ? s.inviteCode : null, inviteExpiresAt: s.status === 'invited' ? s.inviteExpiresAt : null,
});
const barberCount = (businessId: string) => prisma.staff.count({ where: { businessId, role: 'barber', status: { not: 'disabled' } } });

router.get('/staff', read, async (req, res) => {
  const [rows, lives] = await Promise.all([
    prisma.staff.findMany({ where: { businessId: bid(req) }, orderBy: [{ role: 'asc' }, { createdAt: 'asc' }] }),
    prisma.barberLive.findMany({ where: { staff: { businessId: bid(req) } } }),
  ]);
  res.json({ success: true, data: rows.map((s) => ({ ...staffView(s), live: lives.find((l) => l.staffId === s.id) ?? null })) });
});

router.post('/staff/invite', write, async (req, res) => {
  const b = parse(z.object({ name: z.string().trim().min(2, 'Enter a name').max(60), phone: phoneSchema, locationIds: z.array(z.string()).min(1, 'Assign at least one location'), shifts: shiftsSchema.optional() }), req.body);
  const businessId = bid(req);
  const { name: planName, limits } = await planLimits(businessId);
  if ((await barberCount(businessId)) >= limits.barbers) throw badRequest(`Your ${planName} plan allows ${limits.barbers} barbers. Upgrade to add more.`);
  const locs = await prisma.location.count({ where: { id: { in: b.locationIds }, businessId, status: 'active' } });
  if (locs !== new Set(b.locationIds).size) throw badRequest('Choose locations of this business');
  const existing = await prisma.staff.findUnique({ where: { businessId_phone: { businessId, phone: b.phone } } });
  if (existing && existing.status !== 'disabled') throw conflict('A staff member with this phone already exists');
  const code = digits(6);
  const data = {
    name: b.name, role: 'barber' as const, status: 'invited' as const, locationIds: b.locationIds, inviteCode: code, inviteExpiresAt: new Date(nowMs() + 7 * DAY),
    shifts: b.shifts ?? [1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '08:00', end: '18:00' })), passwordHash: null,
  };
  const s = existing
    ? await prisma.staff.update({ where: { id: existing.id }, data: { ...data, sessionVersion: { increment: 1 } } })
    : await prisma.staff.create({ data: { ...data, businessId, phone: b.phone } });
  const biz = await prisma.business.findUniqueOrThrow({ where: { id: businessId }, select: { name: true } });
  const sent = await smsTo(businessId, s.phone, 'barber', 'invite', 'Staff invite', `${biz.name} invited you to SkipTheWait. Your code: ${code} (valid 7 days).`);
  await logEvent({ businessId, kind: 'platform', text: `${by(req)} invited ${s.name}` });
  await trackSupport(req, 'owner.staff_invite', s.name);
  res.status(201).json({ success: true, data: { ...staffView(s), smsDelivered: sent } });
});

router.post('/staff/:staffId/invite/resend', write, async (req, res) => {
  const s = await ownStaff(bid(req), String(req.params.staffId));
  if (s.status !== 'invited') throw badRequest('This person has already joined');
  const code = digits(6);
  const r = await prisma.staff.update({ where: { id: s.id }, data: { inviteCode: code, inviteExpiresAt: new Date(nowMs() + 7 * DAY) } });
  const biz = await prisma.business.findUniqueOrThrow({ where: { id: s.businessId }, select: { name: true } });
  const sent = await smsTo(s.businessId, s.phone, 'barber', 'invite', 'Staff invite', `${biz.name} invited you to SkipTheWait. Your code: ${code} (valid 7 days).`);
  res.json({ success: true, data: { ...staffView(r), smsDelivered: sent } });
});

router.patch('/staff/:staffId', write, async (req, res) => {
  const s = await ownStaff(bid(req), String(req.params.staffId));
  const b = parse(z.object({ name: z.string().trim().min(2).max(60), locationIds: z.array(z.string()).min(1), shifts: shiftsSchema, status: z.enum(['active', 'disabled']) }).partial(), req.body);
  if (s.role === 'owner' && b.status === 'disabled') throw badRequest('Cannot disable the owner');
  if (b.locationIds) {
    const n = await prisma.location.count({ where: { id: { in: b.locationIds }, businessId: s.businessId, status: 'active' } });
    if (n !== new Set(b.locationIds).size) throw badRequest('Choose locations of this business');
  }
  if (b.status === 'active' && s.status === 'disabled') {
    if (!s.passwordHash) throw badRequest('Send a new invite instead — this person never set a password');
    const { limits } = await planLimits(s.businessId);
    if ((await barberCount(s.businessId)) >= limits.barbers) throw badRequest('Barber limit reached for your plan');
  }
  if (b.status === 'disabled') {
    const live = await prisma.barberLive.findUnique({ where: { staffId: s.id } });
    if (live && live.status !== 'offline') await withLocation(live.locationId, (st) => cmd.forceOffline(st, s.id, 'account disabled'));
  }
  const r = await prisma.staff.update({ where: { id: s.id }, data: { ...b, ...(b.status === 'disabled' ? { sessionVersion: { increment: 1 } } : {}) } });
  await logEvent({ businessId: s.businessId, kind: 'platform', text: `${by(req)} updated staff ${r.name}` });
  await trackSupport(req, 'owner.staff_update', r.name);
  res.json({ success: true, data: staffView(r) });
});

router.post('/staff/:staffId/extra-shifts', write, async (req, res) => {
  const s = await ownStaff(bid(req), String(req.params.staffId));
  const b = parse(z.object({ date: dateSchema, locationId: z.string(), start: hhmm, end: hhmm }), req.body);
  if (b.start >= b.end) throw badRequest('Shift end must be after start');
  if (b.date < dayKey(nowMs())) throw badRequest('Pick today or a future date');
  await ownLocation(s.businessId, b.locationId);
  const extra = (s.extraShifts as { id: string; date: string }[]).filter((x) => x.date !== b.date);
  extra.push({ id: 'xs' + digits(8), ...b });
  const absences = (s.absences as { date: string }[]).filter((a) => a.date !== b.date);
  const r = await prisma.staff.update({ where: { id: s.id }, data: { extraShifts: extra, absences } });
  await logEvent({ businessId: s.businessId, locationId: b.locationId, kind: 'booking', level: 'success', text: `${s.name} scheduled for ${b.date} ${b.start}–${b.end}` });
  res.json({ success: true, data: staffView(r) });
});
router.delete('/staff/:staffId/extra-shifts/:shiftId', write, async (req, res) => {
  const s = await ownStaff(bid(req), String(req.params.staffId));
  const r = await prisma.staff.update({ where: { id: s.id }, data: { extraShifts: (s.extraShifts as { id: string }[]).filter((x) => x.id !== req.params.shiftId) } });
  res.json({ success: true, data: staffView(r) });
});

router.post('/staff/:staffId/absences', write, async (req, res) => {
  const s = await ownStaff(bid(req), String(req.params.staffId));
  const b = parse(z.object({ date: dateSchema, reason: z.string().trim().min(2, 'Give a reason').max(120) }), req.body);
  if (b.date < dayKey(nowMs())) throw badRequest('Pick today or a future date');
  if (b.date === dayKey(nowMs())) {
    const live = await prisma.barberLive.findUnique({ where: { staffId: s.id } });
    if (live && live.status !== 'offline') await withLocation(live.locationId, (st) => cmd.forceOffline(st, s.id, `absent: ${b.reason}`));
  }
  const absences = [...(s.absences as { date: string }[]).filter((a) => a.date !== b.date), b];
  const extraShifts = (s.extraShifts as { date: string }[]).filter((x) => x.date !== b.date);
  const r = await prisma.staff.update({ where: { id: s.id }, data: { absences, extraShifts } });
  await logEvent({ businessId: s.businessId, kind: 'queue', level: 'warn', text: `${s.name} marked absent on ${b.date}: ${b.reason}` });
  res.json({ success: true, data: staffView(r) });
});
router.delete('/staff/:staffId/absences/:date', write, async (req, res) => {
  const s = await ownStaff(bid(req), String(req.params.staffId));
  const r = await prisma.staff.update({ where: { id: s.id }, data: { absences: (s.absences as { date: string }[]).filter((a) => a.date !== req.params.date) } });
  res.json({ success: true, data: staffView(r) });
});

// ───────────── reports, bookings, activity ─────────────
router.get('/reports', read, async (req, res) => {
  const q = parse(z.object({ days: z.coerce.number().int().min(1).max(366).default(30), locationId: z.string().optional() }), req.query);
  const from = dayKey(nowMs() - q.days * DAY);
  const stats = await prisma.dailyStat.findMany({ where: { businessId: bid(req), date: { gte: from }, ...(q.locationId ? { locationId: q.locationId } : {}) }, orderBy: { date: 'asc' } });
  const today = dayKey(nowMs());
  const live = await prisma.ticket.groupBy({ by: ['locationId', 'status'], where: { businessId: bid(req), date: today }, _count: true });
  res.json({ success: true, data: { from, stats: stats.map((d) => ({ ...d, revenue: num(d.revenue) })), today: live } });
});

router.get('/bookings', read, async (req, res) => {
  const q = parse(z.object({ from: dateSchema.optional(), to: dateSchema.optional(), locationId: z.string().optional() }), req.query);
  const from = q.from ?? dayKey(nowMs());
  const to = q.to ?? dayKey(nowMs() + 14 * DAY);
  const rows = await prisma.ticket.findMany({
    where: { businessId: bid(req), type: 'reservation', date: { gte: from, lte: to }, ...(q.locationId ? { locationId: q.locationId } : {}) },
    orderBy: { scheduledStart: 'asc' },
    select: { id: true, code: true, locationId: true, date: true, status: true, name: true, phone: true, partySize: true, serviceIds: true, expectedMin: true, price: true, scheduledStart: true, arrived: true, flags: true },
  });
  // Demand forecast: average daily tickets by weekday over the last 8 weeks.
  const hist = await prisma.dailyStat.findMany({ where: { businessId: bid(req), date: { gte: dayKey(nowMs() - 56 * DAY) }, ...(q.locationId ? { locationId: q.locationId } : {}) } });
  const byDay = Array.from({ length: 7 }, () => ({ total: 0, days: new Set<string>() }));
  for (const d of hist) {
    const w = new Date(d.date + 'T00:00:00Z').getUTCDay();
    byDay[w].total += d.served + d.noShows + d.cancelled;
    byDay[w].days.add(d.date);
  }
  res.json({ success: true, data: { from, to, reservations: rows.map((r) => ({ ...r, price: num(r.price) })), weekdayAverage: byDay.map((x) => (x.days.size ? Math.round(x.total / x.days.size) : 0)) } });
});

router.get('/events', read, async (req, res) => {
  const q = parse(z.object({ locationId: z.string().optional(), kind: z.string().optional(), take: z.coerce.number().int().min(1).max(500).default(100) }), req.query);
  const rows = await prisma.eventLog.findMany({ where: { businessId: bid(req), locationId: q.locationId, kind: q.kind }, orderBy: { at: 'desc' }, take: q.take });
  res.json({ success: true, data: rows });
});

router.get('/notifications', read, async (req, res) => {
  const rows = await prisma.notification.findMany({ where: { businessId: bid(req), audience: 'owner', channel: 'in_app' }, orderBy: { at: 'desc' }, take: 50 });
  res.json({ success: true, data: rows });
});
router.post('/notifications/read', businessAccess({ write: true, billing: true }), async (req, res) => {
  await prisma.notification.updateMany({ where: { businessId: bid(req), audience: 'owner', read: false }, data: { read: true } });
  res.json({ success: true });
});

/** Transparency: every time platform staff opened this business. */
router.get('/support-sessions', businessAccess({ write: false, billing: true }), async (req, res) => {
  const rows = await prisma.supportSession.findMany({ where: { businessId: bid(req) }, orderBy: { startedAt: 'desc' }, take: 50, include: { admin: { select: { name: true } } } });
  res.json({ success: true, data: rows.map(({ admin, adminId: _a, ...r }) => ({ ...r, adminName: admin.name })) });
});

// ───────────── support requests (to the platform) ─────────────
router.get('/support', read, async (req, res) => {
  res.json({ success: true, data: await prisma.supportTicket.findMany({ where: { businessId: bid(req) }, orderBy: { updatedAt: 'desc' } }) });
});
router.post('/support', businessAccess({ write: true, billing: true }), async (req, res) => {
  const b = parse(z.object({ subject: z.string().trim().min(3).max(120), category: z.string().trim().max(40).default('general'), text: z.string().trim().min(3).max(2000), priority: z.enum(['low', 'normal', 'high']).default('normal') }), req.body);
  const t = await prisma.supportTicket.create({ data: { businessId: bid(req), subject: b.subject, category: b.category, priority: b.priority, messages: [{ at: new Date(nowMs()).toISOString(), from: 'owner', name: req.actor!.name, text: b.text }] } });
  await logEvent({ businessId: bid(req), kind: 'platform', text: `Support request: ${b.subject}` });
  res.status(201).json({ success: true, data: t });
});
router.post('/support/:ticketId/reply', businessAccess({ write: true, billing: true }), async (req, res) => {
  const b = parse(z.object({ text: z.string().trim().min(1).max(2000) }), req.body);
  const t = await prisma.supportTicket.findUnique({ where: { id: String(req.params.ticketId) } });
  if (!t || t.businessId !== bid(req)) throw notFound('Support request');
  const messages = [...(t.messages as object[]), { at: new Date(nowMs()).toISOString(), from: 'owner', name: req.actor!.name, text: b.text }];
  res.json({ success: true, data: await prisma.supportTicket.update({ where: { id: t.id }, data: { messages, status: 'open' } }) });
});

export default router;

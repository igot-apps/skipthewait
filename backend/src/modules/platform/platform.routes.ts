// Platform owner / support agent area (/api/platform). Ported from simulation/src/engine/cmdAdmin.ts.
// Business data is summary-level and phone numbers are masked unless an admin reveals them (audited).
import { Router, type Request } from 'express';
import { z } from 'zod';
import { Prisma } from '../../generated/prisma';
import { prisma } from '../../shared/utils/prisma';
import { authenticate, requireAdmin } from '../../shared/middleware/auth.middleware';
import { badRequest, conflict, forbidden, notFound } from '../../shared/utils/errors';
import { DAY, HOUR, dayKey, hashPassword, maskPhone, num, parse, passwordSchema } from '../../shared/utils/common';
import { nowMs } from '../../shared/utils/clock';
import { audit, logEvent } from '../../shared/audit';
import { registerBusiness, registerSchema } from '../business/business.service';
import { adminResolvePayment, mrr, refundPayment } from '../billing/billing.service';
import { notifyOwner } from '../notifications/owner-notify';
import { clearProviderCache } from '../notifications/providers';
import { withLocation } from '../queue/state';
import { shutDown } from '../queue/engine/commands';

const router = Router();
router.use(authenticate, requireAdmin());
const owner = requireAdmin('owner');
const id = (req: Request) => String(req.params.id);
const money = (n: number) => `GHS ${n.toLocaleString('en-GH', { maximumFractionDigits: 2 })}`;
const subView = <T extends { customPrice: unknown; plan: { price: unknown } }>(s: T | null) => s && { ...s, customPrice: num(s.customPrice), plan: { ...s.plan, price: num(s.plan.price) } };

// ───────────── overview & monitoring ─────────────
router.get('/overview', async (_req, res) => {
  const now = nowMs();
  const monthStart = new Date(dayKey(now).slice(0, 7) + '-01T00:00:00Z');
  const lastMonthStart = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() - 1, 1));
  const sum = async (from: Date, to: Date) => num((await prisma.payment.aggregate({ _sum: { amount: true }, where: { status: 'success', resolvedAt: { gte: from, lt: to } } }))._sum.amount ?? 0) as number;
  const [byStatus, suspended, subsByStatus, planMix, notif24, failed24, signups, ticketsDaily, attention, revenueByMonth] = await Promise.all([
    prisma.business.count(),
    prisma.business.count({ where: { status: 'suspended' } }),
    prisma.subscription.groupBy({ by: ['status'], _count: true }),
    prisma.subscription.groupBy({ by: ['planId'], _count: true, where: { status: { in: ['active', 'past_due', 'trial'] } } }),
    prisma.notification.count({ where: { channel: { not: 'in_app' }, at: { gte: new Date(now - DAY) } } }),
    prisma.notification.count({ where: { channel: { not: 'in_app' }, status: 'failed', at: { gte: new Date(now - DAY) } } }),
    prisma.$queryRaw<{ week: string; n: bigint }[]>`SELECT to_char(date_trunc('week', "createdAt"), 'YYYY-MM-DD') AS week, COUNT(*) AS n FROM "Business" WHERE "createdAt" > now() - interval '84 days' GROUP BY 1 ORDER BY 1`,
    prisma.$queryRaw<{ date: string; n: bigint }[]>`SELECT date, SUM(served + "noShows" + cancelled) AS n FROM "DailyStat" WHERE date >= ${dayKey(now - 30 * DAY)} GROUP BY date ORDER BY date`,
    prisma.supportTicket.findMany({ where: { status: 'open', priority: 'high' }, include: { business: { select: { name: true } } }, take: 10 }),
    prisma.$queryRaw<{ month: string; total: number }[]>`SELECT to_char("resolvedAt", 'YYYY-MM') AS month, SUM(amount)::float AS total FROM "Payment" WHERE status = 'success' AND "resolvedAt" > now() - interval '6 months' GROUP BY 1 ORDER BY 1`,
  ]);
  res.json({
    success: true,
    data: {
      mrr: await mrr(),
      revenueThisMonth: await sum(monthStart, new Date(now + DAY)),
      revenueLastMonth: await sum(lastMonthStart, monthStart),
      revenueByMonth,
      businesses: byStatus,
      suspended,
      subscriptions: Object.fromEntries(subsByStatus.map((x) => [x.status, x._count])),
      planMix: Object.fromEntries(planMix.map((x) => [x.planId, x._count])),
      notifications24h: { sent: notif24, failed: failed24, failureRate: notif24 ? failed24 / notif24 : 0 },
      signupsByWeek: signups.map((x) => ({ week: x.week, n: Number(x.n) })),
      ticketsByDay: ticketsDaily.map((x) => ({ date: x.date, n: Number(x.n) })),
      attention: attention.map((t) => ({ id: t.id, subject: t.subject, business: t.business.name, businessId: t.businessId })),
    },
  });
});

router.get('/monitoring', async (_req, res) => {
  const since = new Date(nowMs() - DAY);
  const [byChannel, failures, incidents, errors] = await Promise.all([
    prisma.notification.groupBy({ by: ['channel', 'status'], _count: true, where: { at: { gte: since }, channel: { not: 'in_app' } } }),
    prisma.notification.findMany({ where: { status: 'failed', at: { gte: since } }, orderBy: { at: 'desc' }, take: 50, select: { at: true, channel: true, kind: true, error: true, businessId: true, phone: true } }),
    prisma.incident.findMany({ orderBy: { at: 'desc' }, take: 30 }),
    prisma.eventLog.findMany({ where: { level: 'error', at: { gte: since } }, orderBy: { at: 'desc' }, take: 50 }),
  ]);
  const lastTick = await prisma.eventLog.findFirst({ where: { kind: 'queue' }, orderBy: { at: 'desc' }, select: { at: true } });
  res.json({ success: true, data: { byChannel, failures: failures.map((f) => ({ ...f, phone: maskPhone(f.phone) })), incidents, errors, lastQueueEvent: lastTick?.at ?? null } });
});

// ───────────── businesses ─────────────
router.get('/businesses', async (req, res) => {
  const q = String(req.query.q || '').trim();
  const list = await prisma.business.findMany({
    where: q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { slug: { contains: q.toLowerCase() } }, { city: { contains: q, mode: 'insensitive' } }] } : undefined,
    include: { subscription: { include: { plan: { select: { id: true, name: true, price: true } } } }, _count: { select: { locations: true, staff: true } } },
    orderBy: { createdAt: 'desc' },
    take: 300,
  });
  res.json({
    success: true,
    data: list.map((b) => ({
      id: b.id, name: b.name, slug: b.slug, city: b.city, status: b.status, source: b.source, createdAt: b.createdAt,
      ownerName: b.ownerName, ownerPhone: maskPhone(b.ownerPhone), email: b.email, subscription: subView(b.subscription), locations: b._count.locations, staff: b._count.staff,
    })),
  });
});

router.post('/businesses', owner, async (req, res) => {
  const input = parse(registerSchema, req.body);
  const r = await registerBusiness({ ...input, password: undefined }, req.actor!, req.ip);
  res.status(201).json({ success: true, data: { businessId: r.business.id, slug: r.business.slug, ownerInviteCode: r.inviteCode } });
});

router.get('/businesses/:id', async (req, res) => {
  const b = await prisma.business.findUnique({
    where: { id: id(req) },
    include: {
      subscription: { include: { plan: true } },
      locations: { select: { id: true, name: true, slug: true, city: true, status: true, paused: true, closure: true } },
      staff: { select: { id: true, name: true, role: true, status: true, phone: true, lastLoginAt: true } },
      payments: { orderBy: { createdAt: 'desc' }, take: 30 },
      supportTickets: { orderBy: { updatedAt: 'desc' }, take: 10 },
    },
  });
  if (!b) throw notFound('Business');
  const month = dayKey(nowMs()).slice(0, 7);
  const [ticketsThisMonth, events] = await Promise.all([
    prisma.ticket.count({ where: { businessId: b.id, date: { gte: month + '-01', lte: month + '-31' } } }),
    prisma.eventLog.findMany({ where: { businessId: b.id }, orderBy: { at: 'desc' }, take: 40 }),
  ]);
  res.json({
    success: true,
    data: {
      ...b, ownerPhone: maskPhone(b.ownerPhone), subscription: subView(b.subscription),
      staff: b.staff.map((s) => ({ ...s, phone: maskPhone(s.phone) })),
      payments: b.payments.map((p) => ({ ...p, amount: num(p.amount), discount: num(p.discount), phone: maskPhone(p.phone) })),
      usage: { ticketsThisMonth, smsUsed: b.smsUsed },
      events,
    },
  });
});

/** Reveal masked contact data (e.g. to call the owner). Always audited. */
router.post('/businesses/:id/reveal', async (req, res) => {
  const b = parse(z.object({ reason: z.string().trim().min(5, 'Give a reason').max(200) }), req.body);
  const biz = await prisma.business.findUnique({ where: { id: id(req) }, select: { id: true, ownerPhone: true, email: true } });
  if (!biz) throw notFound('Business');
  await audit(req.actor!, 'data.view', { businessId: biz.id, detail: `Owner contact revealed: ${b.reason}`, ip: req.ip });
  res.json({ success: true, data: { ownerPhone: biz.ownerPhone, email: biz.email } });
});

router.post('/businesses/:id/suspend', owner, async (req, res) => {
  const b = parse(z.object({ reason: z.string().trim().min(5, 'A reason is required').max(300) }), req.body);
  const biz = await prisma.business.findUnique({ where: { id: id(req) }, include: { locations: { where: { status: 'active' }, select: { id: true } } } });
  if (!biz) throw notFound('Business');
  if (biz.status === 'suspended') throw badRequest('Already suspended');
  await prisma.business.update({ where: { id: biz.id }, data: { status: 'suspended', suspension: { at: new Date(nowMs()).toISOString(), reason: b.reason, by: req.actor!.name } } });
  for (const l of biz.locations) await withLocation(l.id, (s) => shutDown(s, 'This shop is temporarily unavailable online. Sorry for the inconvenience.'));
  await notifyOwner(biz.id, 'suspended', 'Account suspended', `Your account was suspended: ${b.reason}. Contact support to resolve.`);
  await audit(req.actor!, 'business.suspend', { businessId: biz.id, target: biz.name, detail: b.reason, ip: req.ip });
  await logEvent({ businessId: biz.id, kind: 'platform', level: 'error', text: `${biz.name} suspended by ${req.actor!.name}: ${b.reason}` });
  res.json({ success: true });
});

router.post('/businesses/:id/reactivate', owner, async (req, res) => {
  const biz = await prisma.business.findUnique({ where: { id: id(req) } });
  if (!biz) throw notFound('Business');
  await prisma.business.update({ where: { id: biz.id }, data: { status: 'active', suspension: Prisma.DbNull } });
  await notifyOwner(biz.id, 'reactivated', 'Account reactivated', 'Your account is active again.');
  await audit(req.actor!, 'business.reactivate', { businessId: biz.id, target: biz.name, ip: req.ip });
  await logEvent({ businessId: biz.id, kind: 'platform', level: 'success', text: `${biz.name} reactivated by ${req.actor!.name}` });
  res.json({ success: true });
});

/**
 * Permanently delete a business and all its data (locations, staff, tickets, payments, support history…).
 * Platform owner only, the business must be suspended first, and the slug must be typed to confirm.
 * The audit trail is kept so the deletion itself stays on record.
 */
router.delete('/businesses/:id', owner, async (req, res) => {
  const b = parse(z.object({ confirm: z.string().trim(), reason: z.string().trim().min(5, 'Give a reason (at least 5 characters)').max(300) }), req.body);
  const biz = await prisma.business.findUnique({ where: { id: id(req) }, select: { id: true, name: true, slug: true, status: true } });
  if (!biz) throw notFound('Business');
  if (biz.status !== 'suspended') throw badRequest('Suspend the business before deleting it permanently.');
  if (b.confirm !== biz.slug) throw badRequest(`Type the business slug "${biz.slug}" to confirm.`);
  await prisma.$transaction([
    prisma.notification.deleteMany({ where: { businessId: biz.id } }),
    prisma.eventLog.deleteMany({ where: { businessId: biz.id } }),
    prisma.business.delete({ where: { id: biz.id } }),
  ]);
  await audit(req.actor!, 'business.delete', { businessId: biz.id, target: biz.name, detail: `Permanently deleted (${biz.slug}): ${b.reason}`, ip: req.ip });
  await logEvent({ kind: 'platform', level: 'warn', text: `${biz.name} (${biz.slug}) permanently deleted by ${req.actor!.name}` });
  res.json({ success: true });
});

router.post('/businesses/:id/adjust', owner, async (req, res) => {
  const op = parse(z.object({
    kind: z.enum(['extend_trial', 'grant_days', 'change_plan', 'custom_price', 'coupon', 'expire']),
    days: z.number().int().min(1).max(365).optional(),
    planId: z.string().optional(),
    price: z.number().min(0).max(100000).nullable().optional(),
    code: z.string().trim().max(20).optional(),
  }), req.body);
  const biz = await prisma.business.findUnique({ where: { id: id(req) }, include: { subscription: true } });
  if (!biz?.subscription) throw notFound('Business');
  const sub = biz.subscription;
  const now = nowMs();
  let data: Prisma.SubscriptionUpdateInput = {};
  let detail = '';
  switch (op.kind) {
    case 'extend_trial': {
      if (!op.days) throw badRequest('Days required');
      const base = sub.status === 'trial' && sub.trialEndsAt ? Math.max(now, sub.trialEndsAt.getTime()) : now;
      const end = new Date(base + op.days * DAY);
      data = { status: 'trial', trialEndsAt: end, periodEnd: end, reminders: [] };
      detail = `Trial extended ${op.days}d → ${dayKey(end.getTime())}`;
      break;
    }
    case 'grant_days': {
      if (!op.days) throw badRequest('Days required');
      const end = new Date(Math.max(now, sub.periodEnd.getTime()) + op.days * DAY);
      data = sub.status === 'trial' ? { periodEnd: end, trialEndsAt: end } : { periodEnd: end, status: 'active', graceUntil: null };
      detail = `${op.days} complimentary days → ${dayKey(end.getTime())}`;
      break;
    }
    case 'change_plan': {
      const plan = await prisma.plan.findUnique({ where: { id: op.planId ?? '' } });
      if (!plan) throw notFound('Plan');
      data = { plan: { connect: { id: plan.id } } };
      detail = `Plan changed to ${plan.name} (no charge)`;
      break;
    }
    case 'custom_price':
      data = { customPrice: op.price ?? null };
      detail = op.price != null ? `Custom price ${money(op.price)}` : 'Custom price removed';
      break;
    case 'coupon': {
      const c = await prisma.coupon.findUnique({ where: { code: (op.code ?? '').toUpperCase() } });
      if (!c || !c.active) throw notFound('Coupon');
      await prisma.coupon.update({ where: { code: c.code }, data: { uses: { increment: 1 } } });
      data = { coupon: { code: c.code, pct: c.pct, cyclesLeft: c.cycles } };
      detail = `Coupon ${c.code} (${c.pct}% × ${c.cycles} cycles)`;
      break;
    }
    case 'expire':
      data = { status: 'expired', periodEnd: new Date(now) };
      detail = 'Subscription force-expired';
      break;
  }
  await prisma.subscription.update({ where: { businessId: biz.id }, data });
  await audit(req.actor!, 'subscription.' + op.kind, { businessId: biz.id, target: biz.name, detail, ip: req.ip });
  await logEvent({ businessId: biz.id, kind: 'billing', text: `${req.actor!.name}: ${detail}` });
  res.json({ success: true, data: { detail } });
});

router.post('/businesses/:id/notes', async (req, res) => {
  const b = parse(z.object({ text: z.string().trim().min(1, 'Note is empty').max(1000) }), req.body);
  const biz = await prisma.business.findUnique({ where: { id: id(req) }, select: { id: true, notes: true } });
  if (!biz) throw notFound('Business');
  const notes = [{ at: new Date(nowMs()).toISOString(), by: req.actor!.name, text: b.text }, ...(biz.notes as object[])];
  await prisma.business.update({ where: { id: biz.id }, data: { notes } });
  await audit(req.actor!, 'business.note', { businessId: biz.id, ip: req.ip });
  res.json({ success: true, data: notes });
});

// ───────────── support sessions (only way into a business's data) ─────────────
router.get('/support-sessions', async (req, res) => {
  const a = req.actor!;
  const sessions = await prisma.supportSession.findMany({
    where: a.kind === 'admin' && a.role === 'platform_owner' ? {} : { adminId: a.id },
    include: { admin: { select: { name: true } }, business: { select: { name: true } } },
    orderBy: { startedAt: 'desc' },
    take: 100,
  });
  res.json({ success: true, data: sessions });
});

router.post('/support-sessions', async (req, res) => {
  const b = parse(z.object({
    businessId: z.string().min(1),
    reason: z.string().trim().min(5, 'Give a reason (at least 5 characters)').max(300),
    scope: z.enum(['read', 'write']).default('read'),
    minutes: z.number().int().min(5).max(240).default(60),
  }), req.body);
  const actor = req.actor!;
  if (b.scope === 'write' && actor.kind === 'admin' && actor.role !== 'platform_owner') throw forbidden('Only the platform owner can open a write session.');
  const biz = await prisma.business.findUnique({ where: { id: b.businessId }, select: { id: true, name: true } });
  if (!biz) throw notFound('Business');
  await prisma.supportSession.updateMany({ where: { adminId: actor.id, endedAt: null }, data: { endedAt: new Date() } });
  const s = await prisma.supportSession.create({ data: { adminId: actor.id, businessId: biz.id, reason: b.reason, scope: b.scope, expiresAt: new Date(Date.now() + b.minutes * 60_000) } });
  await audit(actor, 'support.session_start', { businessId: biz.id, target: biz.name, detail: `${b.scope} · ${b.minutes} min · ${b.reason}`, ip: req.ip });
  await notifyOwner(biz.id, 'support_access', 'Support access granted', `${actor.name} from support has ${b.scope} access to your dashboard for ${b.minutes} min. Reason: ${b.reason}`, { sms: false });
  res.status(201).json({ success: true, data: s });
});

router.post('/support-sessions/:id/end', async (req, res) => {
  const s = await prisma.supportSession.findUnique({ where: { id: id(req) } });
  if (!s) throw notFound('Support session');
  if (s.adminId !== req.actor!.id) throw forbidden('You can only end your own support sessions.');
  if (s.endedAt) throw badRequest('This session has already ended.');
  const ended = await prisma.supportSession.update({ where: { id: s.id }, data: { endedAt: new Date() } });
  await audit(req.actor!, 'support.session_end', { businessId: s.businessId, ip: req.ip });
  res.json({ success: true, data: ended });
});

// ───────────── support requests from businesses ─────────────
router.get('/support-tickets', async (req, res) => {
  const status = req.query.status ? String(req.query.status) : undefined;
  const rows = await prisma.supportTicket.findMany({ where: { status }, include: { business: { select: { name: true } } }, orderBy: { updatedAt: 'desc' }, take: 200 });
  res.json({ success: true, data: rows });
});

router.post('/support-tickets/:id/reply', async (req, res) => {
  const b = parse(z.object({ text: z.string().trim().max(2000).default(''), status: z.enum(['open', 'pending', 'resolved']) }), req.body);
  const t = await prisma.supportTicket.findUnique({ where: { id: id(req) } });
  if (!t) throw notFound('Support request');
  const messages = b.text ? [...(t.messages as object[]), { at: new Date(nowMs()).toISOString(), from: 'admin', name: req.actor!.name, text: b.text }] : (t.messages as object[]);
  const r = await prisma.supportTicket.update({ where: { id: t.id }, data: { messages, status: b.status } });
  await audit(req.actor!, 'support.reply', { businessId: t.businessId, target: t.subject, detail: b.status, ip: req.ip });
  if (b.text) await notifyOwner(t.businessId, 'support_reply', 'Support replied', b.text.slice(0, 120), { sms: false });
  res.json({ success: true, data: r });
});

// ───────────── plans & coupons ─────────────
const limitsSchema = z.object({ locations: z.number().int().min(1), barbers: z.number().int().min(1), monthlyTickets: z.number().int().min(1), bookingDaysAhead: z.number().int().min(0).max(365), smsPerMonth: z.number().int().min(0) });
const featuresSchema = z.object({ whatsapp: z.boolean(), push: z.boolean(), sms: z.boolean(), tv: z.boolean(), bookings: z.boolean(), analytics: z.boolean() });
const planSchema = z.object({
  name: z.string().trim().min(2).max(40), description: z.string().trim().max(200).default(''), price: z.number().min(0).max(1_000_000),
  billingDays: z.number().int().min(1).max(730), trialDays: z.number().int().min(0).max(90), limits: limitsSchema, features: featuresSchema,
  active: z.boolean().default(true), public: z.boolean().default(true),
});

router.get('/plans', async (_req, res) => {
  const plans = await prisma.plan.findMany({ orderBy: { price: 'asc' }, include: { _count: { select: { subscriptions: true } } } });
  res.json({ success: true, data: plans.map((p) => ({ ...p, price: num(p.price) })) });
});
router.post('/plans', owner, async (req, res) => {
  const b = parse(planSchema, req.body);
  const p = await prisma.plan.create({ data: { ...b, id: 'plan_' + b.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 24) + '_' + Date.now().toString(36).slice(-4) } });
  await audit(req.actor!, 'plan.create', { target: p.name, detail: `${money(b.price)}/${b.billingDays}d`, ip: req.ip });
  res.status(201).json({ success: true, data: { ...p, price: num(p.price) } });
});
router.patch('/plans/:id', owner, async (req, res) => {
  const b = parse(planSchema.partial(), req.body);
  const ex = await prisma.plan.findUnique({ where: { id: id(req) } });
  if (!ex) throw notFound('Plan');
  const p = await prisma.plan.update({ where: { id: ex.id }, data: b });
  await audit(req.actor!, 'plan.update', { target: p.name, detail: `${money(Number(p.price))}/${p.billingDays}d`, ip: req.ip });
  res.json({ success: true, data: { ...p, price: num(p.price) } });
});

router.get('/coupons', async (_req, res) => {
  res.json({ success: true, data: await prisma.coupon.findMany({ orderBy: { createdAt: 'desc' } }) });
});
router.post('/coupons', owner, async (req, res) => {
  const b = parse(z.object({
    code: z.string().trim().regex(/^[A-Za-z0-9-]{3,20}$/, 'Code must be 3–20 letters/numbers').transform((v) => v.toUpperCase()),
    pct: z.number().int().min(1, 'Discount must be 1–100%').max(100, 'Discount must be 1–100%'),
    cycles: z.number().int().min(1).max(24), maxUses: z.number().int().min(1).max(100000),
    expiresAt: z.coerce.date(), active: z.boolean().default(true), note: z.string().trim().max(200).optional(),
  }), req.body);
  const c = await prisma.coupon.upsert({ where: { code: b.code }, create: b, update: b });
  await audit(req.actor!, 'coupon.save', { target: c.code, detail: `${c.pct}% × ${c.cycles}`, ip: req.ip });
  res.json({ success: true, data: c });
});

// ───────────── payments ─────────────
router.get('/payments', async (req, res) => {
  const status = req.query.status ? String(req.query.status) : undefined;
  const rows = await prisma.payment.findMany({ where: { status }, include: { business: { select: { name: true } }, plan: { select: { name: true } } }, orderBy: { createdAt: 'desc' }, take: 300 });
  res.json({ success: true, data: rows.map((p) => ({ ...p, amount: num(p.amount), discount: num(p.discount), phone: maskPhone(p.phone) })) });
});
router.post('/payments/:id/refund', owner, async (req, res) => {
  const b = parse(z.object({ reason: z.string().trim().min(3, 'Reason required').max(200) }), req.body);
  const p = await refundPayment(id(req), b.reason);
  await audit(req.actor!, 'payment.refund', { businessId: p.businessId, target: p.reference, detail: `${money(Number(p.amount))} — ${b.reason}`, ip: req.ip });
  res.json({ success: true });
});

// ───────────── announcements, incidents, settings ─────────────
const announcementSchema = z.object({
  title: z.string().trim().min(1, 'Title required').max(120), body: z.string().trim().max(1000).default(''),
  audience: z.enum(['all', 'owners', 'barbers', 'customers']).default('all'), severity: z.enum(['info', 'warning', 'critical']).default('info'), active: z.boolean().default(true),
});
router.get('/announcements', async (_req, res) => {
  res.json({ success: true, data: await prisma.announcement.findMany({ orderBy: { createdAt: 'desc' } }) });
});
router.post('/announcements', owner, async (req, res) => {
  const b = parse(announcementSchema, req.body);
  const a = await prisma.announcement.create({ data: { ...b, by: req.actor!.name } });
  await audit(req.actor!, 'announcement.save', { target: a.title, detail: `${a.audience} · ${a.active ? 'active' : 'inactive'}`, ip: req.ip });
  res.status(201).json({ success: true, data: a });
});
router.patch('/announcements/:id', owner, async (req, res) => {
  const b = parse(announcementSchema.partial(), req.body);
  const a = await prisma.announcement.update({ where: { id: id(req) }, data: b });
  await audit(req.actor!, 'announcement.save', { target: a.title, detail: `${a.audience} · ${a.active ? 'active' : 'inactive'}`, ip: req.ip });
  res.json({ success: true, data: a });
});

router.get('/incidents', async (_req, res) => {
  res.json({ success: true, data: await prisma.incident.findMany({ orderBy: { at: 'desc' }, take: 100 }) });
});
router.post('/incidents', async (req, res) => {
  const b = parse(z.object({ service: z.string().trim().min(2).max(40), text: z.string().trim().min(3).max(500), severity: z.enum(['minor', 'major']).default('minor') }), req.body);
  const i = await prisma.incident.create({ data: b });
  await audit(req.actor!, 'incident.open', { target: b.service, detail: b.text, ip: req.ip });
  res.status(201).json({ success: true, data: i });
});
router.post('/incidents/:id/resolve', async (req, res) => {
  const i = await prisma.incident.findUnique({ where: { id: id(req) } });
  if (!i) throw notFound('Incident');
  if (i.resolvedAt) throw badRequest('Already resolved');
  await prisma.incident.update({ where: { id: i.id }, data: { resolvedAt: new Date() } });
  await audit(req.actor!, 'incident.resolve', { target: i.service, detail: i.text, ip: req.ip });
  res.json({ success: true });
});

router.get('/settings', async (_req, res) => {
  res.json({ success: true, data: await prisma.platformSettings.findUniqueOrThrow({ where: { id: 1 } }) });
});
const rate = z.number().min(0).max(1);
router.patch('/settings', owner, async (req, res) => {
  const b = parse(z.object({
    brandName: z.string().trim().min(2).max(40), tagline: z.string().trim().max(120), primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    supportPhone: z.string().trim().max(20), supportWhatsapp: z.string().trim().max(20), defaultTrialDays: z.number().int().min(0).max(90),
    graceDays: z.number().int().min(0).max(30), reminderDays: z.number().int().min(1).max(14), signupsOpen: z.boolean(),
    maintenance: z.object({ enabled: z.boolean(), message: z.string().trim().max(300) }),
    providerSim: z.object({
      failureRates: z.object({ push: rate, whatsapp: rate, sms: rate }),
      outages: z.object({ push: z.boolean(), whatsapp: z.boolean(), sms: z.boolean() }),
      renewalSuccessRate: rate,
    }),
  }).partial(), req.body);
  const before = await prisma.platformSettings.findUniqueOrThrow({ where: { id: 1 } });
  const s = await prisma.platformSettings.update({ where: { id: 1 }, data: b });
  clearProviderCache();
  await audit(req.actor!, 'settings.update', { detail: Object.keys(b).join(', '), ip: req.ip });
  const m = b.maintenance;
  if (m && m.enabled !== (before.maintenance as { enabled: boolean }).enabled) {
    await logEvent({ kind: 'system', level: m.enabled ? 'warn' : 'success', text: `Maintenance mode ${m.enabled ? 'ENABLED' : 'disabled'} by ${req.actor!.name}` });
  }
  res.json({ success: true, data: s });
});

// ───────────── provider sandbox (simulated WhatsApp / SMS / MoMo) ─────────────
router.get('/sandbox', async (_req, res) => {
  const [wa, sms, pending] = await Promise.all([
    prisma.waMessage.findMany({ orderBy: { at: 'desc' }, take: 100 }),
    prisma.notification.findMany({ where: { channel: 'sms' }, orderBy: { at: 'desc' }, take: 100 }),
    prisma.payment.findMany({ where: { status: 'pending' }, include: { business: { select: { name: true } }, plan: { select: { name: true } } }, orderBy: { createdAt: 'desc' } }),
  ]);
  res.json({
    success: true,
    data: {
      whatsapp: wa.map((m) => ({ ...m, phone: maskPhone(m.phone) })),
      sms: sms.map((m) => ({ ...m, phone: maskPhone(m.phone) })),
      pendingPayments: pending.map((p) => ({ ...p, amount: num(p.amount), discount: num(p.discount), phone: maskPhone(p.phone), ageMin: Math.round((nowMs() - p.createdAt.getTime()) / 60000) })),
      promptTimeoutMin: (2 * HOUR) / 60000,
    },
  });
});
/** Platform owner answers a simulated MoMo prompt on the customer's behalf (testing / stuck prompts). */
router.post('/sandbox/payments/:id/resolve', owner, async (req, res) => {
  const b = parse(z.object({ outcome: z.enum(['success', 'declined', 'insufficient', 'timeout', 'wrong_pin']) }), req.body);
  const p = await adminResolvePayment(id(req), b.outcome);
  await audit(req.actor!, 'sandbox.payment_resolve', { businessId: p.businessId, target: p.reference, detail: b.outcome, ip: req.ip });
  res.json({ success: true, data: { status: p.status } });
});

// ───────────── admin accounts (role separation) ─────────────
router.get('/admins', owner, async (_req, res) => {
  const rows = await prisma.platformAdmin.findMany({ orderBy: { createdAt: 'asc' }, select: { id: true, name: true, email: true, role: true, active: true, lastLoginAt: true, createdAt: true } });
  res.json({ success: true, data: rows });
});
router.post('/admins', owner, async (req, res) => {
  const b = parse(z.object({ name: z.string().trim().min(2).max(60), email: z.string().trim().email().transform((v) => v.toLowerCase()), role: z.enum(['platform_owner', 'support_agent']), password: passwordSchema }), req.body);
  if (await prisma.platformAdmin.findUnique({ where: { email: b.email } })) throw conflict('An admin with this email already exists');
  const a = await prisma.platformAdmin.create({ data: { name: b.name, email: b.email, role: b.role, passwordHash: await hashPassword(b.password) } });
  await audit(req.actor!, 'admin.create', { target: a.email, detail: a.role, ip: req.ip });
  res.status(201).json({ success: true, data: { id: a.id, name: a.name, email: a.email, role: a.role, active: a.active } });
});
router.patch('/admins/:id', owner, async (req, res) => {
  const b = parse(z.object({ active: z.boolean().optional(), role: z.enum(['platform_owner', 'support_agent']).optional() }), req.body);
  if (id(req) === req.actor!.id) throw badRequest('You cannot change your own access.');
  const a = await prisma.platformAdmin.findUnique({ where: { id: id(req) } });
  if (!a) throw notFound('Admin');
  if ((b.active === false || b.role === 'support_agent') && a.role === 'platform_owner') {
    const owners = await prisma.platformAdmin.count({ where: { role: 'platform_owner', active: true } });
    if (owners <= 1) throw badRequest('Keep at least one active platform owner.');
  }
  const r = await prisma.platformAdmin.update({ where: { id: a.id }, data: { ...b, sessionVersion: { increment: 1 } } });
  if (b.active === false) await prisma.supportSession.updateMany({ where: { adminId: a.id, endedAt: null }, data: { endedAt: new Date() } });
  await audit(req.actor!, 'admin.update', { target: a.email, detail: JSON.stringify(b), ip: req.ip });
  res.json({ success: true, data: { id: r.id, name: r.name, email: r.email, role: r.role, active: r.active } });
});

router.get('/audit', owner, async (req, res) => {
  const businessId = req.query.businessId ? String(req.query.businessId) : undefined;
  const denied = req.query.denied === '1' ? true : undefined;
  const rows = await prisma.auditEntry.findMany({ where: { businessId, denied }, orderBy: { at: 'desc' }, take: 300 });
  res.json({ success: true, data: rows });
});

export default router;

// Owner billing: /api/businesses/:businessId/billing/...  Works even when the subscription has expired.
import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma } from '../../shared/utils/prisma';
import { notFound } from '../../shared/utils/errors';
import { num, parse, phoneSchema } from '../../shared/utils/common';
import { authenticate } from '../../shared/middleware/auth.middleware';
import { businessAccess } from '../../shared/middleware/business-access';
import { audit } from '../../shared/audit';
import { answerPrompt, quote, setAutoRenew, startPayment } from './billing.service';

const router = Router({ mergeParams: true });
router.use(authenticate);
const read = businessAccess({ write: false });
const write = businessAccess({ write: true, billing: true });
const bid = (req: Request) => String(req.params.businessId);
const network = z.enum(['MTN', 'Telecel', 'AT']);

router.get('/', read, async (req, res) => {
  const sub = await prisma.subscription.findUnique({ where: { businessId: bid(req) }, include: { plan: true } });
  if (!sub) throw notFound('Subscription');
  const [plans, payments, usage] = await Promise.all([
    prisma.plan.findMany({ where: { active: true, OR: [{ public: true }, { id: sub.planId }] }, orderBy: { price: 'asc' } }),
    prisma.payment.findMany({ where: { businessId: bid(req) }, orderBy: { createdAt: 'desc' }, take: 50, include: { plan: { select: { name: true } } } }),
    Promise.all([
      prisma.location.count({ where: { businessId: bid(req), status: 'active' } }),
      prisma.staff.count({ where: { businessId: bid(req), role: 'barber', status: { not: 'disabled' } } }),
      prisma.business.findUniqueOrThrow({ where: { id: bid(req) }, select: { smsUsed: true } }),
    ]),
  ]);
  const current = await quote(prisma, sub, sub.plan);
  res.json({
    success: true,
    data: {
      subscription: { ...sub, customPrice: num(sub.customPrice), plan: { ...sub.plan, price: num(sub.plan.price) } },
      renewalQuote: current,
      plans: plans.map((p) => ({ ...p, price: num(p.price) })),
      payments: payments.map((p) => ({ ...p, amount: num(p.amount), discount: num(p.discount) })),
      pending: payments.find((p) => p.status === 'pending') ?? null,
      usage: { locations: usage[0], barbers: usage[1], smsUsed: usage[2].smsUsed },
    },
  });
});

router.post('/quote', read, async (req, res) => {
  const b = parse(z.object({ planId: z.string(), coupon: z.string().trim().max(20).optional() }), req.body);
  const [sub, plan] = await Promise.all([prisma.subscription.findUniqueOrThrow({ where: { businessId: bid(req) } }), prisma.plan.findFirst({ where: { id: b.planId, active: true } })]);
  if (!plan) throw notFound('Plan');
  res.json({ success: true, data: await quote(prisma, sub, plan, b.coupon || undefined) });
});

router.post('/payments', write, async (req, res) => {
  const b = parse(z.object({ planId: z.string(), network, phone: phoneSchema, coupon: z.string().trim().max(20).optional() }), req.body);
  const p = await startPayment(bid(req), b);
  await audit(req.actor!, 'billing.payment_started', { businessId: bid(req), target: p.reference, detail: `${b.planId} via ${b.network}`, ip: req.ip });
  res.status(201).json({ success: true, data: { ...p, amount: num(p.amount), discount: num(p.discount) } });
});

/** Answer the simulated MoMo prompt (the owner "enters the PIN" or declines on their phone). */
router.post('/payments/:paymentId/respond', write, async (req, res) => {
  const b = parse(z.object({ outcome: z.enum(['success', 'declined', 'insufficient', 'timeout', 'wrong_pin']) }), req.body);
  const p = await answerPrompt(bid(req), String(req.params.paymentId), b.outcome);
  res.json({ success: true, data: { id: p.id, status: p.status, reference: p.reference } });
});

router.post('/auto-renew', write, async (req, res) => {
  const b = parse(z.object({ on: z.boolean() }), req.body);
  await setAutoRenew(bid(req), b.on);
  res.json({ success: true });
});

export default router;

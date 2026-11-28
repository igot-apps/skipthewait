// Subscription billing with SIMULATED Mobile Money (no real money moves, also in production).
// Ported from simulation/src/engine/billing.ts. Each business's billing runs under its own lock.
import { randomBytes } from 'crypto';
import { Prisma } from '../../generated/prisma';
import { prisma, type Tx } from '../../shared/utils/prisma';
import { badRequest, conflict, notFound } from '../../shared/utils/errors';
import { nowMs } from '../../shared/utils/clock';
import { logEvent } from '../../shared/audit';
import { DAY, HOUR } from '../../shared/utils/common';
import { notifyOwner } from '../notifications/owner-notify';
import { providerSim } from '../notifications/providers';

export type Network = 'MTN' | 'Telecel' | 'AT';
export type PayOutcome = 'success' | 'declined' | 'insufficient' | 'timeout' | 'wrong_pin';
type Notice = [kind: string, title: string, body: string];

const REASONS: Record<Exclude<PayOutcome, 'success'>, string> = {
  declined: 'Customer declined the prompt',
  insufficient: 'Insufficient wallet balance',
  timeout: 'Prompt timed out (no PIN entered)',
  wrong_pin: 'Wrong PIN entered 3 times',
};
const money = (n: number) => `GHS ${n.toLocaleString('en-GH', { maximumFractionDigits: 2 })}`;
const fmtDate = (d: Date) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(d);
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Run billing work for one business exclusively (owner payments vs. automatic renewals). */
export async function withBusinessLock<R>(businessId: string, fn: (tx: Tx) => Promise<R>) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'biz:' + businessId}))`;
    return fn(tx);
  }, { timeout: 20_000, maxWait: 15_000 });
}

type SubRow = NonNullable<Awaited<ReturnType<typeof loadSub>>>;
const loadSub = (db: Tx | typeof prisma, businessId: string) =>
  db.subscription.findUnique({ where: { businessId }, include: { plan: true, business: { select: { id: true, name: true, status: true } } } });

/** Price for a plan for this business: custom price (same plan), then a new coupon or the remaining saved coupon. */
export async function quote(db: Tx | typeof prisma, sub: { planId: string; customPrice: unknown; coupon: unknown }, plan: { id: string; price: unknown }, couponCode?: string) {
  const base = sub.customPrice != null && plan.id === sub.planId ? Number(sub.customPrice) : Number(plan.price);
  let pct = 0;
  let code: string | undefined;
  const saved = sub.coupon as { code: string; pct: number; cyclesLeft: number } | null;
  if (couponCode) {
    const c = await db.coupon.findUnique({ where: { code: couponCode.trim().toUpperCase() } });
    if (!c || !c.active) throw badRequest('Invalid coupon code');
    if (c.expiresAt.getTime() < nowMs()) throw badRequest('Coupon has expired');
    if (c.uses >= c.maxUses) throw badRequest('Coupon usage limit reached');
    pct = c.pct;
    code = c.code;
  } else if (saved && saved.cyclesLeft > 0 && plan.id === sub.planId) {
    pct = saved.pct;
    code = saved.code;
  }
  const discount = round2((base * pct) / 100);
  return { base, pct, code, discount, total: Math.max(0, round2(base - discount)) };
}

async function createPaymentTx(tx: Tx, sub: SubRow, planId: string, network: Network, phone: string, kind: string, auto: boolean, couponCode?: string) {
  const plan = await tx.plan.findUnique({ where: { id: planId } });
  if (!plan) throw notFound('Plan');
  const q = await quote(tx, sub, plan, couponCode);
  const p = await tx.payment.create({
    data: {
      businessId: sub.businessId, planId, amount: q.total, discount: q.discount, network, phone, status: 'pending', kind, auto,
      reference: 'STW-' + randomBytes(4).toString('hex').toUpperCase(), createdAt: new Date(nowMs()),
    },
  });
  if (q.code && couponCode) {
    const c = await tx.coupon.update({ where: { code: q.code }, data: { uses: { increment: 1 } } });
    await tx.subscription.update({ where: { businessId: sub.businessId }, data: { coupon: { code: c.code, pct: c.pct, cyclesLeft: c.cycles } } });
  }
  await logEvent({ businessId: sub.businessId, kind: 'billing', text: `MoMo prompt sent to ${network} ${phone} for ${money(q.total)} (${plan.name}, ${p.reference})` }, tx);
  return p;
}

/** Apply the outcome of a MoMo prompt. Exactly-once: a payment can only leave "pending" one time. */
async function resolvePaymentTx(tx: Tx, paymentId: string, outcome: PayOutcome, notices: Notice[]) {
  const now = new Date(nowMs());
  const p = await tx.payment.findUnique({ where: { id: paymentId }, include: { plan: true } });
  if (!p) throw notFound('Payment');
  const claimed = await tx.payment.updateMany({
    where: { id: p.id, status: 'pending' },
    data: outcome === 'success' ? { status: 'success', resolvedAt: now } : { status: 'failed', failureReason: REASONS[outcome], resolvedAt: now },
  });
  if (claimed.count !== 1) throw conflict('This payment has already been completed.');
  const sub = (await loadSub(tx, p.businessId))!;
  const settings = await tx.platformSettings.findUnique({ where: { id: 1 } });

  if (outcome !== 'success') {
    await logEvent({ businessId: p.businessId, kind: 'billing', level: 'error', text: `Payment ${p.reference} failed: ${REASONS[outcome]}` }, tx);
    if (p.auto && sub.status === 'active') {
      const graceUntil = new Date(now.getTime() + (settings?.graceDays ?? 3) * DAY);
      await tx.subscription.update({ where: { businessId: p.businessId }, data: { status: 'past_due', graceUntil } });
      notices.push(['renewal_failed', 'Renewal failed', `We couldn't renew your ${p.plan.name} plan (${REASONS[outcome]}). Pay before ${fmtDate(graceUntil)} to avoid interruption.`]);
    } else if (!p.auto) {
      notices.push(['payment_failed', 'Payment failed', `${REASONS[outcome]}. No money was taken. Please try again.`]);
    }
    return { ...p, status: 'failed' as const };
  }

  const samePlan = sub.planId === p.planId && sub.status === 'active';
  const from = samePlan ? Math.max(now.getTime(), sub.periodEnd.getTime()) : now.getTime();
  const periodEnd = new Date(from + p.plan.billingDays * DAY);
  const coupon = sub.coupon as { code: string; pct: number; cyclesLeft: number } | null;
  const nextCoupon = coupon ? (coupon.cyclesLeft - 1 > 0 ? { ...coupon, cyclesLeft: coupon.cyclesLeft - 1 } : null) : null;
  await tx.subscription.update({
    where: { businessId: p.businessId },
    data: {
      planId: p.planId, status: 'active', periodEnd, graceUntil: null, renewAttempts: 0, reminders: [],
      trialEndsAt: sub.trialEndsAt && sub.trialEndsAt > now ? now : sub.trialEndsAt,
      momo: { network: p.network, phone: p.phone },
      coupon: nextCoupon ?? Prisma.DbNull,
    },
  });
  await logEvent({ businessId: p.businessId, kind: 'billing', level: 'success', text: `${sub.business.name}: ${money(Number(p.amount))} received via ${p.network} (${p.reference}). ${p.plan.name} active until ${fmtDate(periodEnd)}` }, tx);
  notices.push(['payment_success', 'Payment received', `${money(Number(p.amount))} received. Your ${p.plan.name} plan is active until ${fmtDate(periodEnd)}. Receipt ${p.reference}.`]);
  return { ...p, status: 'success' as const };
}

const send = async (businessId: string, notices: Notice[]) => {
  for (const [kind, title, body] of notices) await notifyOwner(businessId, kind, title, body);
};

// ───────────── owner actions ─────────────

export async function startPayment(businessId: string, input: { planId: string; network: Network; phone: string; coupon?: string }) {
  const p = await withBusinessLock(businessId, async (tx) => {
    const sub = await loadSub(tx, businessId);
    if (!sub) throw notFound('Subscription');
    if (sub.business.status === 'suspended') throw badRequest('Account suspended — contact support');
    if (await tx.payment.findFirst({ where: { businessId, status: 'pending' } })) throw conflict('A payment prompt is already pending. Approve or cancel it first.');
    const plan = await tx.plan.findFirst({ where: { id: input.planId, active: true } });
    if (!plan) throw badRequest('Plan unavailable');
    const kind = sub.status === 'expired' || sub.status === 'cancelled' ? 'reactivation' : sub.status === 'trial' ? 'new' : plan.id !== sub.planId ? 'upgrade' : 'renewal';
    return createPaymentTx(tx, sub, plan.id, input.network, input.phone, kind, false, input.coupon || undefined);
  });
  return p;
}

/** The owner answers the (simulated) MoMo prompt on their phone. */
export async function answerPrompt(businessId: string, paymentId: string, outcome: PayOutcome) {
  const notices: Notice[] = [];
  const p = await withBusinessLock(businessId, async (tx) => {
    const pay = await tx.payment.findUnique({ where: { id: paymentId }, select: { businessId: true } });
    if (!pay || pay.businessId !== businessId) throw notFound('Payment');
    return resolvePaymentTx(tx, paymentId, outcome, notices);
  });
  await send(businessId, notices);
  return p;
}

export async function setAutoRenew(businessId: string, on: boolean) {
  const sub = await prisma.subscription.findUniqueOrThrow({ where: { businessId } });
  if (on && !sub.momo) throw badRequest('Make one Mobile Money payment first to save a wallet for auto-renewal');
  await prisma.subscription.update({ where: { businessId }, data: { autoRenew: on } });
  await logEvent({ businessId, kind: 'billing', text: `Auto-renew turned ${on ? 'on' : 'off'}` });
}

// ───────────── platform owner actions ─────────────

export async function adminResolvePayment(paymentId: string, outcome: PayOutcome) {
  const pay = await prisma.payment.findUnique({ where: { id: paymentId }, select: { businessId: true } });
  if (!pay) throw notFound('Payment');
  return answerPrompt(pay.businessId, paymentId, outcome);
}

export async function refundPayment(paymentId: string, reason: string) {
  const p = await prisma.payment.findUnique({ where: { id: paymentId } });
  if (!p || p.status !== 'success') throw badRequest('Only successful payments can be refunded');
  const done = await prisma.payment.updateMany({ where: { id: p.id, status: 'success' }, data: { status: 'refunded', failureReason: reason } });
  if (done.count !== 1) throw conflict('This payment was already refunded.');
  await logEvent({ businessId: p.businessId, kind: 'billing', level: 'warn', text: `Refund ${money(Number(p.amount))} for ${p.reference}` });
  await notifyOwner(p.businessId, 'refund', 'Refund issued', `${money(Number(p.amount))} refunded to ${p.network} ${p.phone}. ${reason}`);
  return p;
}

// ───────────── automatic lifecycle (minute ticker) ─────────────

/** Reminders, trial expiry, auto-renewal (simulated MoMo), dunning with retries, grace expiry, prompt timeouts. */
export async function processSubscriptions(now = nowMs(), only?: string[]) {
  const subs = await prisma.subscription.findMany({ where: { status: { in: ['trial', 'active', 'past_due'] }, ...(only ? { businessId: { in: only } } : {}) }, select: { businessId: true } });
  const settings = await prisma.platformSettings.findUnique({ where: { id: 1 } });
  const reminderDays = settings?.reminderDays ?? 3;
  const sim = await providerSim();
  for (const { businessId } of subs) {
    const notices: Notice[] = [];
    try {
      await withBusinessLock(businessId, async (tx) => {
        const sub = await loadSub(tx, businessId);
        if (!sub) return;
        const name = sub.business.name;
        const remind = async (key: string, n: Notice) => {
          if (sub.reminders.includes(key)) return;
          sub.reminders.push(key);
          await tx.subscription.update({ where: { businessId }, data: { reminders: sub.reminders } });
          notices.push(n);
        };
        if (sub.status === 'trial') {
          const end = (sub.trialEndsAt ?? sub.periodEnd).getTime();
          const daysLeft = Math.ceil((end - now) / DAY);
          for (const d of [reminderDays, 1]) {
            if (daysLeft <= d && daysLeft > 0) await remind(`trial-${d}`, ['trial_ending', 'Trial ending soon', `Your free trial ends in ${daysLeft} day(s). Subscribe with Mobile Money to keep your queue running.`]);
          }
          if (now >= end) {
            await tx.subscription.update({ where: { businessId }, data: { status: 'expired' } });
            notices.push(['trial_expired', 'Trial ended', 'Your free trial has ended. Customers can no longer join online until you subscribe.']);
            await logEvent({ businessId, kind: 'billing', level: 'warn', text: `${name}: trial expired` }, tx);
          }
        } else if (sub.status === 'active') {
          const end = sub.periodEnd.getTime();
          const daysLeft = Math.ceil((end - now) / DAY);
          if (daysLeft <= reminderDays && daysLeft > 0) {
            const q = await quote(tx, sub, sub.plan);
            const momo = sub.momo as { network: Network; phone: string } | null;
            await remind(`renew-${end}`, ['renewal_upcoming', 'Renewal coming up', sub.autoRenew && momo ? `We'll request ${money(q.total)} from ${momo.network} ${momo.phone} on ${fmtDate(sub.periodEnd)}.` : `Your plan ends on ${fmtDate(sub.periodEnd)}. Renew to avoid interruption.`]);
          }
          if (now >= end) {
            const momo = sub.momo as { network: Network; phone: string } | null;
            if (sub.autoRenew && momo && sub.business.status === 'active') {
              const p = await createPaymentTx(tx, sub, sub.planId, momo.network, momo.phone, 'renewal', true);
              await tx.subscription.update({ where: { businessId }, data: { renewAttempts: { increment: 1 } } });
              const ok = Math.random() < (sim.renewalSuccessRate ?? 0.9);
              const fails: PayOutcome[] = ['insufficient', 'timeout', 'declined'];
              await resolvePaymentTx(tx, p.id, ok ? 'success' : fails[Math.floor(Math.random() * fails.length)], notices);
            } else {
              await tx.subscription.update({ where: { businessId }, data: { status: 'expired' } });
              notices.push(['expired', 'Subscription expired', 'Your subscription has expired. Renew to reactivate online queueing.']);
              await logEvent({ businessId, kind: 'billing', level: 'warn', text: `${name}: subscription expired (auto-renew off)` }, tx);
            }
          }
        } else if (sub.status === 'past_due' && sub.graceUntil) {
          const momo = sub.momo as { network: Network; phone: string } | null;
          const lastTry = await tx.payment.findFirst({ where: { businessId, auto: true }, orderBy: { createdAt: 'desc' } });
          if (momo && sub.renewAttempts < 3 && lastTry && now - lastTry.createdAt.getTime() >= DAY && now < sub.graceUntil.getTime()) {
            const p = await createPaymentTx(tx, sub, sub.planId, momo.network, momo.phone, 'renewal', true);
            await tx.subscription.update({ where: { businessId }, data: { renewAttempts: { increment: 1 } } });
            const ok = Math.random() < (sim.renewalSuccessRate ?? 0.9) * 0.8;
            const r = await resolvePaymentTx(tx, p.id, ok ? 'success' : 'insufficient', notices);
            if (r.status === 'success') return;
          }
          if (now >= sub.graceUntil.getTime()) {
            await tx.subscription.update({ where: { businessId }, data: { status: 'expired' } });
            notices.push(['expired', 'Subscription expired', 'Grace period ended without payment. Online queueing is paused until you pay.']);
            await logEvent({ businessId, kind: 'billing', level: 'error', text: `${name}: expired after grace period` }, tx);
          }
        }
      });
    } catch (e) {
      console.error('[billing] subscription processing failed', businessId, e);
    }
    await send(businessId, notices);
  }

  // Manual prompts nobody answered time out after 2 hours.
  const stale = await prisma.payment.findMany({ where: { status: 'pending', auto: false, createdAt: { lt: new Date(now - 2 * HOUR) }, ...(only ? { businessId: { in: only } } : {}) }, select: { id: true, businessId: true } });
  for (const p of stale) await answerPrompt(p.businessId, p.id, 'timeout').catch(() => undefined);
}

/** Monthly recurring revenue (paying businesses, normalised to 30 days). */
export async function mrr() {
  const subs = await prisma.subscription.findMany({ where: { status: { in: ['active', 'past_due'] }, business: { status: 'active' } }, include: { plan: true } });
  let total = 0;
  for (const s of subs) total += ((await quote(prisma, s, s.plan)).total * 30) / s.plan.billingDays;
  return round2(total);
}

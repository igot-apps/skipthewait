// Simulated Mobile Money subscription billing and lifecycle.
import type { Business, Network, Payment, Plan, SimState } from './types';
import { SimError } from './types';
import { log, now, planOf } from './ctx';
import { notifyOwner } from './notify';
import { DAY, HOUR, chance, fmtDate, money, pick, uid } from './util';

export function quote(s: SimState, b: Business, plan: Plan, couponCode?: string) {
  const base = b.subscription.customPrice && plan.id === b.subscription.planId ? b.subscription.customPrice : plan.price;
  let pct = 0;
  let code: string | undefined;
  if (couponCode) {
    const c = s.coupons.find((x) => x.code.toUpperCase() === couponCode.toUpperCase());
    if (!c || !c.active) throw new SimError('Invalid coupon code');
    if (c.expiresAt < now(s)) throw new SimError('Coupon has expired');
    if (c.uses >= c.maxUses) throw new SimError('Coupon usage limit reached');
    pct = c.pct;
    code = c.code;
  } else if (b.subscription.coupon && b.subscription.coupon.cyclesLeft > 0 && plan.id === b.subscription.planId) {
    pct = b.subscription.coupon.pct;
    code = b.subscription.coupon.code;
  }
  const discount = Math.round(base * pct) / 100;
  return { base, pct, code, discount, total: Math.max(0, Math.round((base - discount) * 100) / 100) };
}

export function createPayment(s: SimState, b: Business, planId: string, network: Network, phone: string, kind: Payment['kind'], auto: boolean, couponCode?: string) {
  const plan = s.plans.find((p) => p.id === planId);
  if (!plan) throw new SimError('Plan not found');
  if (!/^0\d{9}$/.test(phone)) throw new SimError('Enter a valid 10-digit Mobile Money number');
  const q = quote(s, b, plan, couponCode);
  const p: Payment = {
    id: uid('pay'), businessId: b.id, planId, amount: q.total, discount: q.discount, network, phone, status: 'pending', kind,
    createdAt: now(s), reference: 'STW-' + Math.random().toString(36).slice(2, 8).toUpperCase(), auto,
  };
  s.payments.unshift(p);
  if (q.code && couponCode) {
    const c = s.coupons.find((x) => x.code === q.code)!;
    c.uses++;
    b.subscription.coupon = { code: c.code, pct: c.pct, cyclesLeft: c.cycles };
  }
  log(s, { businessId: b.id, kind: 'billing', level: 'info', text: `MoMo prompt sent to ${network} ${phone} for ${money(p.amount)} (${plan.name}, ${p.reference})` });
  return p;
}

export type PayOutcome = 'success' | 'declined' | 'insufficient' | 'timeout' | 'wrong_pin';
const REASONS: Record<Exclude<PayOutcome, 'success'>, string> = {
  declined: 'Customer declined the prompt',
  insufficient: 'Insufficient wallet balance',
  timeout: 'Prompt timed out (no PIN entered)',
  wrong_pin: 'Wrong PIN entered 3 times',
};

export function resolvePayment(s: SimState, paymentId: string, outcome: PayOutcome) {
  const p = s.payments.find((x) => x.id === paymentId);
  if (!p) throw new SimError('Payment not found');
  if (p.status !== 'pending') throw new SimError('Payment already resolved');
  const b = s.businesses.find((x) => x.id === p.businessId)!;
  const plan = s.plans.find((x) => x.id === p.planId)!;
  const sub = b.subscription;
  p.resolvedAt = now(s);
  if (outcome !== 'success') {
    p.status = 'failed';
    p.failureReason = REASONS[outcome];
    log(s, { businessId: b.id, kind: 'billing', level: 'error', text: `Payment ${p.reference} failed: ${p.failureReason}` });
    if (p.auto && sub.status === 'active') {
      sub.status = 'past_due';
      sub.graceUntil = now(s) + s.settings.graceDays * DAY;
      notifyOwner(s, b, 'renewal_failed', 'Renewal failed', `We couldn't renew your ${plan.name} plan (${p.failureReason}). Pay before ${fmtDate(sub.graceUntil)} to avoid interruption.`);
    } else if (!p.auto) {
      notifyOwner(s, b, 'payment_failed', 'Payment failed', `${p.failureReason}. No money was taken. Please try again.`);
    }
    return p;
  }
  p.status = 'success';
  const n = now(s);
  const samePlan = sub.planId === plan.id && sub.status === 'active';
  const from = samePlan ? Math.max(n, sub.periodEnd) : n;
  sub.planId = plan.id;
  sub.status = 'active';
  sub.periodEnd = from + plan.billingDays * DAY;
  sub.graceUntil = undefined;
  sub.trialEndsAt = sub.trialEndsAt && sub.trialEndsAt > n ? n : sub.trialEndsAt;
  sub.renewAttempts = 0;
  sub.reminders = [];
  sub.momo = { network: p.network, phone: p.phone };
  if (sub.coupon) {
    sub.coupon.cyclesLeft--;
    if (sub.coupon.cyclesLeft <= 0) sub.coupon = undefined;
  }
  if (b.status === 'active') log(s, { businessId: b.id, kind: 'billing', level: 'success', text: `${b.name}: ${money(p.amount)} received via ${p.network} (${p.reference}). ${plan.name} active until ${fmtDate(sub.periodEnd)}` });
  notifyOwner(s, b, 'payment_success', 'Payment received', `${money(p.amount)} received. Your ${plan.name} plan is active until ${fmtDate(sub.periodEnd)}. Receipt ${p.reference}.`);
  return p;
}

/** Runs every simulated minute: reminders, trial expiry, auto-renewal, dunning and expiry. */
export function processSubscriptions(s: SimState) {
  const n = now(s);
  for (const b of s.businesses) {
    const sub = b.subscription;
    const plan = planOf(s, b);
    if (sub.status === 'trial' && sub.trialEndsAt) {
      const daysLeft = Math.ceil((sub.trialEndsAt - n) / DAY);
      for (const d of [s.settings.reminderDays, 1]) {
        const key = `trial-${d}`;
        if (daysLeft <= d && daysLeft > 0 && !sub.reminders.includes(key)) {
          sub.reminders.push(key);
          notifyOwner(s, b, 'trial_ending', 'Trial ending soon', `Your free trial ends in ${daysLeft} day(s). Subscribe with Mobile Money to keep your queue running.`);
          log(s, { businessId: b.id, kind: 'billing', level: 'info', text: `${b.name}: trial reminder (${daysLeft}d left)` });
        }
      }
      if (n >= sub.trialEndsAt) {
        sub.status = 'expired';
        notifyOwner(s, b, 'trial_expired', 'Trial ended', 'Your free trial has ended. Customers can no longer join online until you subscribe.');
        log(s, { businessId: b.id, kind: 'billing', level: 'warn', text: `${b.name}: trial expired` });
      }
    } else if (sub.status === 'active') {
      const daysLeft = Math.ceil((sub.periodEnd - n) / DAY);
      const key = `renew-${sub.periodEnd}`;
      if (daysLeft <= s.settings.reminderDays && daysLeft > 0 && !sub.reminders.includes(key)) {
        sub.reminders.push(key);
        notifyOwner(s, b, 'renewal_upcoming', 'Renewal coming up', sub.autoRenew && sub.momo ? `We'll request ${money(quote(s, b, plan).total)} from ${sub.momo.network} ${sub.momo.phone} on ${fmtDate(sub.periodEnd)}.` : `Your plan ends on ${fmtDate(sub.periodEnd)}. Renew to avoid interruption.`);
      }
      if (n >= sub.periodEnd) {
        if (sub.autoRenew && sub.momo) {
          const p = createPayment(s, b, plan.id, sub.momo.network, sub.momo.phone, 'renewal', true);
          sub.renewAttempts++;
          const ok = !sub.forceNextRenewalFail && chance(s.sim.renewalSuccessRate);
          sub.forceNextRenewalFail = false;
          resolvePayment(s, p.id, ok ? 'success' : pick(['insufficient', 'timeout', 'declined'] as const));
        } else {
          sub.status = 'expired';
          notifyOwner(s, b, 'expired', 'Subscription expired', 'Your subscription has expired. Renew to reactivate online queueing.');
          log(s, { businessId: b.id, kind: 'billing', level: 'warn', text: `${b.name}: subscription expired (auto-renew off)` });
        }
      }
    } else if (sub.status === 'past_due' && sub.graceUntil) {
      const lastTry = s.payments.find((p) => p.businessId === b.id && p.auto);
      if (sub.momo && sub.renewAttempts < 3 && lastTry && n - lastTry.createdAt >= DAY && n < sub.graceUntil) {
        const p = createPayment(s, b, plan.id, sub.momo.network, sub.momo.phone, 'renewal', true);
        sub.renewAttempts++;
        resolvePayment(s, p.id, chance(s.sim.renewalSuccessRate * 0.8) ? 'success' : 'insufficient');
        if (b.subscription.status === 'active') continue;
        sub.status = 'past_due';
      }
      if (n >= sub.graceUntil) {
        sub.status = 'expired';
        notifyOwner(s, b, 'expired', 'Subscription expired', 'Grace period ended without payment. Online queueing is paused until you pay.');
        log(s, { businessId: b.id, kind: 'billing', level: 'error', text: `${b.name}: expired after grace period` });
      }
    }
  }
  // Pending manual prompts time out after 2h
  for (const p of s.payments) if (p.status === 'pending' && !p.auto && n - p.createdAt > 2 * HOUR) resolvePayment(s, p.id, 'timeout');
}

export function mrr(s: SimState) {
  return s.businesses
    .filter((b) => b.status === 'active' && (b.subscription.status === 'active' || b.subscription.status === 'past_due'))
    .reduce((a, b) => {
      const plan = planOf(s, b);
      const q = quote(s, b, plan);
      return a + (q.total * 30) / plan.billingDays;
    }, 0);
}

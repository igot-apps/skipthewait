// Shared helpers that read or append to a draft state.
import type { Actor, Business, EventLog, Location, Plan, SimState, Ticket } from './types';
import { SimError } from './types';
import { uid } from './util';

export const now = (s: SimState) => s.clock.processedTo;

export function log(s: SimState, e: Omit<EventLog, 'id' | 'at'> & { at?: number }) {
  s.events.unshift({ id: uid('ev'), at: e.at ?? now(s), ...e });
  if (s.events.length > 1500) s.events.length = 1500;
}

export function audit(s: SimState, actor: Actor, action: string, extra: { businessId?: string; target?: string; detail?: string; denied?: boolean } = {}) {
  s.audit.unshift({ id: uid('au'), at: now(s), actor: actor.name, role: actor.role, action, ...extra });
  if (s.audit.length > 2000) s.audit.length = 2000;
}

export const biz = (s: SimState, id: string) => {
  const b = s.businesses.find((x) => x.id === id);
  if (!b) throw new SimError('Business not found');
  return b;
};
export const loc = (s: SimState, id: string) => {
  const l = s.locations.find((x) => x.id === id);
  if (!l) throw new SimError('Location not found');
  return l;
};
export const ticket = (s: SimState, id: string) => {
  const t = s.tickets.find((x) => x.id === id);
  if (!t) throw new SimError('Ticket not found');
  return t;
};
export const planOf = (s: SimState, b: Business): Plan => s.plans.find((p) => p.id === b.subscription.planId) ?? s.plans[0];

export type Access = 'full' | 'grace' | 'blocked';
export function access(b: Business): Access {
  if (b.status === 'suspended') return 'blocked';
  const st = b.subscription.status;
  if (st === 'trial' || st === 'active') return 'full';
  if (st === 'past_due') return 'grace';
  return 'blocked';
}

export function blockedReason(s: SimState, b: Business): string | null {
  if (s.settings.maintenance.enabled) return s.settings.maintenance.message || 'Scheduled maintenance in progress.';
  if (b.status === 'suspended') return 'This business is temporarily unavailable on SkipTheWait.';
  if (access(b) === 'blocked') return 'Online queueing is currently unavailable for this business.';
  return null;
}

export function history(t: Ticket, at: number, text: string) {
  t.history.push({ at, text });
  t.rev++;
}

/** Tenant isolation: business-scoped actors may only touch their own business. */
export function assertScope(s: SimState, actor: Actor, businessId: string, write = true) {
  if (actor.role === 'platform_owner') return;
  if (actor.role === 'support_agent') {
    const sess = s.supportSessions.find((x) => x.id === actor.supportSessionId && !x.endedAt && x.expiresAt > now(s) && x.businessId === businessId);
    if (!sess) {
      audit(s, actor, 'access.denied', { businessId, detail: 'No active support session', denied: true });
      throw new SimError('Access denied: open an audited support session for this business first.');
    }
    if (write && sess.scope !== 'write') {
      audit(s, actor, 'access.denied', { businessId, detail: 'Read-only support session', denied: true });
      throw new SimError('Access denied: support session is read-only.');
    }
    return;
  }
  if ((actor.role === 'business_owner' || actor.role === 'barber') && actor.businessId === businessId) {
    if (actor.supportSessionId) {
      const sess = s.supportSessions.find((x) => x.id === actor.supportSessionId);
      if (!sess || sess.endedAt || sess.expiresAt <= now(s)) throw new SimError('Support session expired.');
      if (write && sess.scope !== 'write') throw new SimError('Support session is read-only — changes are blocked.');
    }
    return;
  }
  if (actor.role === 'customer' || actor.role === 'public') return;
  audit(s, actor, 'access.denied', { businessId, detail: 'Cross-tenant access attempt', denied: true });
  throw new SimError('Access denied: you can only access your own business.');
}

export function assertPlatform(actor: Actor, ownerOnly = false) {
  if (actor.role === 'platform_owner') return;
  if (!ownerOnly && actor.role === 'support_agent') return;
  throw new SimError(ownerOnly ? 'Only the platform owner can do this.' : 'Platform staff only.');
}

export function assertOperable(s: SimState, l: Location) {
  const b = biz(s, l.businessId);
  const reason = blockedReason(s, b);
  if (reason) throw new SimError(reason);
}

export const monthKey = (ms: number) => new Date(ms).toISOString().slice(0, 7);
export const ticketsThisMonth = (s: SimState, businessId: string) => {
  const m = monthKey(now(s));
  const live = s.tickets.filter((t) => t.businessId === businessId && t.date.startsWith(m)).length;
  const hist = s.dailyStats.filter((d) => d.businessId === businessId && d.date.startsWith(m) && !s.tickets.some((t) => t.date === d.date && t.locationId === d.locationId))
    .reduce((a, d) => a + d.served + d.noShows + d.cancelled, 0);
  return live + hist;
};

import type { NextFunction, Request, Response } from 'express';
import { prisma } from '../utils/prisma';
import { AppError, forbidden, notFound } from '../utils/errors';
import { audit } from '../audit';

export type BlockReason = { code: 'SUSPENDED' | 'EXPIRED' | 'MAINTENANCE'; message: string };

/** Why a business cannot operate right now (null = fine). Shared by middleware, public pages and the queue. */
export async function blockedReason(businessId: string): Promise<BlockReason | null> {
  const [b, settings] = await Promise.all([
    prisma.business.findUnique({ where: { id: businessId }, select: { status: true, subscription: { select: { status: true, trialEndsAt: true, graceUntil: true, periodEnd: true } } } }),
    prisma.platformSettings.findUnique({ where: { id: 1 }, select: { maintenance: true } }),
  ]);
  const m = settings?.maintenance as { enabled?: boolean; message?: string } | undefined;
  if (m?.enabled) return { code: 'MAINTENANCE', message: m.message || 'We are doing scheduled maintenance. Please try again shortly.' };
  if (!b) return null;
  if (b.status === 'suspended') return { code: 'SUSPENDED', message: 'This account is suspended. Contact support.' };
  const sub = b.subscription;
  const now = Date.now();
  if (!sub || sub.status === 'expired' || sub.status === 'cancelled'
    || (sub.status === 'trial' && (sub.trialEndsAt ?? sub.periodEnd).getTime() < now)
    || (sub.status === 'past_due' && (sub.graceUntil?.getTime() ?? 0) < now)) {
    return { code: 'EXPIRED', message: 'The subscription has expired. Renew on the Billing page to continue.' };
  }
  return null;
}

/**
 * Tenant isolation for every /businesses/:businessId route.
 *  - Staff: only their own business (barbers only where `barbers` is allowed).
 *  - Platform admins: only through an active support session for that business (header X-Support-Session);
 *    writes need a session granted with write scope. Every denial is audited.
 *  - Writes are locked while the business is suspended/expired, except routes marked `billing`.
 */
export const businessAccess = (opts: { write?: boolean; barbers?: boolean; billing?: boolean } = {}) =>
  async (req: Request, _res: Response, next: NextFunction) => {
    const businessId = String(req.params.businessId || '');
    const actor = req.actor!;
    const write = opts.write ?? req.method !== 'GET';
    const deny = async (message: string) => {
      await audit(actor, 'access.denied', { businessId, target: req.originalUrl, detail: message, denied: true, ip: req.ip });
      throw forbidden(message, 'TENANT_DENIED');
    };

    if (actor.kind === 'staff') {
      if (actor.businessId !== businessId) await deny('You can only access your own business.');
      if (actor.role === 'barber' && !opts.barbers) await deny('Only the business owner can do this.');
      req.access = { businessId, write, via: 'staff' };
    } else {
      const sid = String(req.headers['x-support-session'] || '');
      const session = sid ? await prisma.supportSession.findUnique({ where: { id: sid } }) : null;
      if (!session || session.adminId !== actor.id || session.businessId !== businessId || session.endedAt || session.expiresAt.getTime() < Date.now()) {
        await deny('Start a support session for this business first.');
      }
      if (write && session!.scope !== 'write') await deny('This support session is read-only.');
      req.access = { businessId, write, via: 'support', supportSessionId: session!.id };
    }

    const exists = await prisma.business.findUnique({ where: { id: businessId }, select: { id: true } });
    if (!exists) throw notFound('Business');

    if (write && !opts.billing && actor.kind === 'staff') {
      const blocked = await blockedReason(businessId);
      if (blocked) throw new AppError(403, blocked.message, blocked.code);
    }
    next();
  };

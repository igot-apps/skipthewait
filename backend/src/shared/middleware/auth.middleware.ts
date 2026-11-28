import type { NextFunction, Request, Response } from 'express';
import { prisma } from '../utils/prisma';
import { verifyAccessToken } from '../utils/jwt';
import { forbidden, unauthorized } from '../utils/errors';

export type Actor =
  | { kind: 'admin'; id: string; name: string; role: 'platform_owner' | 'support_agent' }
  | { kind: 'staff'; id: string; name: string; businessId: string; role: 'owner' | 'barber' };

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      actor?: Actor;
      /** Set by businessAccess(): the business this request may act on. */
      access?: { businessId: string; write: boolean; via: 'staff' | 'support'; supportSessionId?: string };
    }
  }
}

/** Verifies the bearer token AND the account's current state (disabled accounts and changed passwords log out at once). */
export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) throw unauthorized('Please sign in.');
  const p = verifyAccessToken(header.slice(7));
  if (!p) throw unauthorized('Your session has expired. Please sign in again.', 'TOKEN_EXPIRED');

  if (p.kind === 'admin') {
    const a = await prisma.platformAdmin.findUnique({ where: { id: p.adminId }, select: { id: true, name: true, role: true, active: true, sessionVersion: true } });
    if (!a?.active) throw unauthorized('This admin account is disabled.', 'ACCOUNT_DISABLED');
    if (a.sessionVersion !== p.sv) throw unauthorized('Your password changed. Please sign in again.', 'SESSION_EXPIRED');
    req.actor = { kind: 'admin', id: a.id, name: a.name, role: a.role };
  } else {
    const s = await prisma.staff.findUnique({ where: { id: p.staffId }, select: { id: true, name: true, role: true, status: true, businessId: true, sessionVersion: true } });
    if (!s || s.status !== 'active' || s.businessId !== p.businessId) throw unauthorized('Your account access has changed. Ask the shop owner.', 'ACCOUNT_DISABLED');
    if (s.sessionVersion !== p.sv) throw unauthorized('Please sign in again.', 'SESSION_EXPIRED');
    req.actor = { kind: 'staff', id: s.id, name: s.name, businessId: s.businessId, role: s.role };
  }
  next();
}

/** Platform routes: admins only; `owner` = platform owner only. */
export const requireAdmin = (level: 'any' | 'owner' = 'any') => (req: Request, _res: Response, next: NextFunction) => {
  const a = req.actor;
  if (a?.kind !== 'admin') throw forbidden('Platform administrator access required.');
  if (level === 'owner' && a.role !== 'platform_owner') throw forbidden('Only the platform owner can do this.');
  next();
};

/** Business staff only (owner, or any staff when `barbers` is true). */
export const requireStaff = (opts: { barbers?: boolean } = {}) => (req: Request, _res: Response, next: NextFunction) => {
  const a = req.actor;
  if (a?.kind !== 'staff') throw forbidden('Business staff access required.');
  if (a.role === 'barber' && !opts.barbers) throw forbidden('Only the business owner can do this.');
  next();
};

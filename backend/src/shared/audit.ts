import { prisma, type Tx } from './utils/prisma';
import type { Actor } from './middleware/auth.middleware';

type Db = Tx | typeof prisma;

/** Who did what, kept for the platform audit log. Never throws (auditing must not break the action). */
export async function audit(
  actor: Actor | { name: string; role: string } | null,
  action: string,
  opts: { businessId?: string | null; target?: string; detail?: string; denied?: boolean; ip?: string } = {},
  db: Db = prisma,
) {
  try {
    await db.auditEntry.create({
      data: {
        actor: actor?.name ?? 'system',
        role: actor ? ('kind' in actor ? (actor.kind === 'admin' ? actor.role : actor.role === 'owner' ? 'business_owner' : 'barber') : actor.role) : 'system',
        action,
        businessId: opts.businessId ?? null,
        target: opts.target,
        detail: opts.detail,
        denied: opts.denied ?? false,
        ip: opts.ip,
      },
    });
  } catch (e) {
    console.error('[audit] could not record', action, e);
  }
}

/** Operational event (queue, billing, notify…) shown in owner and platform activity logs. */
export async function logEvent(
  e: { businessId?: string | null; locationId?: string | null; kind: string; level?: 'info' | 'success' | 'warn' | 'error'; text: string },
  db: Db = prisma,
) {
  try {
    await db.eventLog.create({ data: { businessId: e.businessId ?? null, locationId: e.locationId ?? null, kind: e.kind, level: e.level ?? 'info', text: e.text } });
  } catch (err) {
    console.error('[event] could not record', e.text, err);
  }
}

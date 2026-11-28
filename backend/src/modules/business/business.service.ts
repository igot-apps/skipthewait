import { z } from 'zod';
import { prisma } from '../../shared/utils/prisma';
import { badRequest, conflict, forbidden } from '../../shared/utils/errors';
import { DAY, dayKey, hashPassword, passwordSchema, phoneSchema, slugify, token } from '../../shared/utils/common';
import { DEFAULT_POLICY, DEFAULT_SERVICES, defaultHours } from '../../shared/defaults';
import { audit, logEvent } from '../../shared/audit';
import type { Actor } from '../../shared/middleware/auth.middleware';

export const registerSchema = z.object({
  name: z.string().trim().min(2, 'Enter the business name').max(80),
  ownerName: z.string().trim().min(2, 'Enter the owner name').max(80),
  ownerPhone: phoneSchema,
  email: z.string().trim().email('Enter a valid email').max(120).or(z.literal('')).default(''),
  city: z.string().trim().max(60).default(''),
  locationName: z.string().trim().max(60).default(''),
  address: z.string().trim().max(160).default(''),
  planId: z.string().optional(),
  /** Required for self sign-up; an admin-created business gets an invite code instead. */
  password: passwordSchema.optional(),
});
export type RegisterInput = z.infer<typeof registerSchema>;

async function uniqueSlug(name: string) {
  const base = slugify(name);
  for (let i = 0; i < 20; i++) {
    const slug = i === 0 ? base : `${base}-${token(3).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 4)}`;
    if (!(await prisma.business.findUnique({ where: { slug }, select: { id: true } }))) return slug;
  }
  throw conflict('Could not create a unique link for this business name. Try a slightly different name.');
}

/** Creates the business, a trial subscription, its first location, the owner account and starter services. */
export async function registerBusiness(input: RegisterInput, actor: Actor | null, ip?: string) {
  const settings = await prisma.platformSettings.findUnique({ where: { id: 1 } });
  if (!actor) {
    if (settings && !settings.signupsOpen) throw forbidden('New registrations are temporarily closed.');
    const m = settings?.maintenance as { enabled?: boolean; message?: string } | undefined;
    if (m?.enabled) throw forbidden(m.message || 'We are doing scheduled maintenance.');
    if (!input.password) throw badRequest('Choose a password');
  } else if (actor.kind !== 'admin') {
    throw forbidden();
  }
  if (await prisma.staff.findFirst({ where: { phone: input.ownerPhone, role: 'owner' }, select: { id: true } })) {
    throw conflict('An account with this phone already exists. Sign in instead.');
  }
  const plan = (input.planId && (await prisma.plan.findFirst({ where: { id: input.planId, active: true } })))
    || (await prisma.plan.findUnique({ where: { id: 'plan_starter' } }))
    || (await prisma.plan.findFirst({ where: { active: true }, orderBy: { price: 'asc' } }));
  if (!plan) throw badRequest('No plans are available yet.');

  const trialDays = plan.trialDays || settings?.defaultTrialDays || 14;
  const now = new Date();
  const trialEnd = new Date(now.getTime() + trialDays * DAY);
  const slug = await uniqueSlug(input.name);
  const passwordHash = input.password ? await hashPassword(input.password) : null;
  const inviteCode = passwordHash ? null : String(Math.floor(100000 + Math.random() * 900000));

  const result = await prisma.$transaction(async (tx) => {
    const business = await tx.business.create({
      data: {
        name: input.name, slug, ownerName: input.ownerName, ownerPhone: input.ownerPhone, email: input.email, city: input.city,
        source: actor ? 'admin' : 'signup',
        subscription: { create: { planId: plan.id, status: 'trial', trialEndsAt: trialEnd, periodEnd: trialEnd, autoRenew: false } },
      },
    });
    const location = await tx.location.create({
      data: {
        businessId: business.id, name: input.locationName || 'Main shop', slug: slugify(input.locationName || 'main'),
        address: input.address, city: input.city, hours: defaultHours(), policy: DEFAULT_POLICY, counterDate: dayKey(now),
      },
    });
    const owner = await tx.staff.create({
      data: {
        businessId: business.id, name: input.ownerName, phone: input.ownerPhone, email: input.email || null, role: 'owner',
        status: passwordHash ? 'active' : 'invited', passwordHash, inviteCode,
        inviteExpiresAt: inviteCode ? new Date(now.getTime() + 7 * DAY) : null, locationIds: [location.id],
      },
    });
    await tx.service.createMany({ data: DEFAULT_SERVICES.slice(0, 4).map((s, i) => ({ ...s, businessId: business.id, sortOrder: i })) });
    await logEvent({ businessId: business.id, kind: 'platform', level: 'success', text: `New business registered: ${business.name} (${business.city || '—'}) — ${trialDays}-day ${plan.name} trial started` }, tx);
    await audit(actor, 'business.register', { businessId: business.id, target: business.name, ip }, tx);
    return { business, location, owner };
  });
  return { ...result, inviteCode };
}

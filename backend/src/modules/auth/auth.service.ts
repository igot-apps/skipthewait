import { prisma } from '../../shared/utils/prisma';
import { badRequest, unauthorized } from '../../shared/utils/errors';
import { checkPassword, hashPassword } from '../../shared/utils/common';
import { signAccessToken, signRefreshToken, verifyRefreshToken, type TokenPayload } from '../../shared/utils/jwt';
import { audit } from '../../shared/audit';

const tokens = (p: TokenPayload) => ({ accessToken: signAccessToken(p), refreshToken: signRefreshToken(p) });
const WRONG = 'Wrong phone number or password.';

export async function adminLogin(email: string, password: string, ip?: string) {
  const a = await prisma.platformAdmin.findUnique({ where: { email: email.trim().toLowerCase() } });
  if (!a || !a.active || !(await checkPassword(password, a.passwordHash))) {
    await audit({ name: email, role: 'platform' }, 'auth.admin_login_failed', { denied: true, ip });
    throw unauthorized('Wrong email or password.', 'BAD_CREDENTIALS');
  }
  await prisma.platformAdmin.update({ where: { id: a.id }, data: { lastLoginAt: new Date() } });
  await audit({ name: a.name, role: a.role }, 'auth.admin_login', { ip });
  return { ...tokens({ kind: 'admin', adminId: a.id, role: a.role, sv: a.sessionVersion }), user: { kind: 'admin' as const, id: a.id, name: a.name, email: a.email, role: a.role } };
}

const staffView = (s: { id: string; name: string; phone: string; role: string; businessId: string; locationIds: string[] }, business: { id: string; name: string; slug: string }) => ({
  kind: 'staff' as const, id: s.id, name: s.name, phone: s.phone, role: s.role, businessId: s.businessId, locationIds: s.locationIds, business,
});

/** Staff sign in with phone + password. A phone may work at several businesses; `businessId` picks one. */
export async function staffLogin(phone: string, password: string, businessId: string | undefined, ip?: string) {
  const all = await prisma.staff.findMany({ where: { phone, status: 'active' }, include: { business: { select: { id: true, name: true, slug: true } } } });
  const matches = [];
  for (const s of all) if (await checkPassword(password, s.passwordHash)) matches.push(s);
  if (!matches.length) {
    await audit({ name: phone.slice(0, 3) + '****', role: 'staff' }, 'auth.staff_login_failed', { denied: true, ip });
    throw unauthorized(WRONG, 'BAD_CREDENTIALS');
  }
  const s = businessId ? matches.find((m) => m.businessId === businessId) : matches.length === 1 ? matches[0] : null;
  if (!s) return { chooseBusiness: matches.map((m) => ({ ...m.business, role: m.role })) };
  await prisma.staff.update({ where: { id: s.id }, data: { lastLoginAt: new Date() } });
  await audit({ name: s.name, role: s.role === 'owner' ? 'business_owner' : 'barber' }, 'auth.staff_login', { businessId: s.businessId, ip });
  return { ...tokens({ kind: 'staff', staffId: s.id, businessId: s.businessId, role: s.role, sv: s.sessionVersion }), user: staffView(s, s.business) };
}

/** New barber (or admin-created owner) sets a password using the 6-digit invite code. */
export async function acceptInvite(phone: string, code: string, password: string, ip?: string) {
  const s = await prisma.staff.findFirst({ where: { phone, inviteCode: code, status: 'invited' }, include: { business: { select: { id: true, name: true, slug: true } } } });
  if (!s || (s.inviteExpiresAt && s.inviteExpiresAt.getTime() < Date.now())) throw badRequest('That invite code is wrong or has expired. Ask the shop owner for a new one.');
  const updated = await prisma.staff.update({
    where: { id: s.id },
    data: { status: 'active', passwordHash: await hashPassword(password), inviteCode: null, inviteExpiresAt: null, lastLoginAt: new Date() },
  });
  await audit({ name: s.name, role: s.role === 'owner' ? 'business_owner' : 'barber' }, 'staff.invite_accepted', { businessId: s.businessId, ip });
  return { ...tokens({ kind: 'staff', staffId: s.id, businessId: s.businessId, role: s.role, sv: updated.sessionVersion }), user: staffView(updated, s.business) };
}

export async function refresh(refreshToken: string) {
  const p = verifyRefreshToken(refreshToken);
  if (!p) throw unauthorized('Please sign in again.', 'TOKEN_EXPIRED');
  if (p.kind === 'admin') {
    const a = await prisma.platformAdmin.findUnique({ where: { id: p.adminId } });
    if (!a?.active || a.sessionVersion !== p.sv) throw unauthorized('Please sign in again.', 'SESSION_EXPIRED');
    return tokens({ kind: 'admin', adminId: a.id, role: a.role, sv: a.sessionVersion });
  }
  const s = await prisma.staff.findUnique({ where: { id: p.staffId } });
  if (!s || s.status !== 'active' || s.sessionVersion !== p.sv || s.businessId !== p.businessId) throw unauthorized('Please sign in again.', 'SESSION_EXPIRED');
  return tokens({ kind: 'staff', staffId: s.id, businessId: s.businessId, role: s.role, sv: s.sessionVersion });
}

export async function me(actor: NonNullable<Express.Request['actor']>) {
  if (actor.kind === 'admin') {
    const a = await prisma.platformAdmin.findUniqueOrThrow({ where: { id: actor.id } });
    return { kind: 'admin' as const, id: a.id, name: a.name, email: a.email, role: a.role };
  }
  const s = await prisma.staff.findUniqueOrThrow({ where: { id: actor.id }, include: { business: { select: { id: true, name: true, slug: true } } } });
  return staffView(s, s.business);
}

/** Changing a password logs out every other device (sessionVersion bump). */
export async function changePassword(actor: NonNullable<Express.Request['actor']>, current: string, next: string) {
  if (actor.kind === 'admin') {
    const a = await prisma.platformAdmin.findUniqueOrThrow({ where: { id: actor.id } });
    if (!(await checkPassword(current, a.passwordHash))) throw badRequest('Your current password is wrong.');
    const u = await prisma.platformAdmin.update({ where: { id: a.id }, data: { passwordHash: await hashPassword(next), sessionVersion: { increment: 1 } } });
    await audit(actor, 'auth.password_changed');
    return tokens({ kind: 'admin', adminId: u.id, role: u.role, sv: u.sessionVersion });
  }
  const s = await prisma.staff.findUniqueOrThrow({ where: { id: actor.id } });
  if (!(await checkPassword(current, s.passwordHash))) throw badRequest('Your current password is wrong.');
  const u = await prisma.staff.update({ where: { id: s.id }, data: { passwordHash: await hashPassword(next), sessionVersion: { increment: 1 } } });
  await audit(actor, 'auth.password_changed', { businessId: s.businessId });
  return tokens({ kind: 'staff', staffId: u.id, businessId: u.businessId, role: u.role, sv: u.sessionVersion });
}

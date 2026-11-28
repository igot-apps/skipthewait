// Notices to a business owner: always in-app, plus a (simulated) SMS to the owner's phone.
import { prisma } from '../../shared/utils/prisma';
import { nowMs } from '../../shared/utils/clock';
import { sendSms } from './providers';

export async function notifyOwner(businessId: string, kind: string, title: string, body: string, opts: { sms?: boolean } = {}) {
  try {
    const b = await prisma.business.findUnique({ where: { id: businessId }, select: { ownerPhone: true } });
    if (!b) return;
    const at = new Date(nowMs());
    const rows: object[] = [{ at, businessId, audience: 'owner', channel: 'in_app', kind, title, body, status: 'delivered' }];
    if (opts.sms !== false) {
      const r = await sendSms(b.ownerPhone, `${title}: ${body}`);
      rows.push({ at, businessId, phone: b.ownerPhone, audience: 'owner', channel: 'sms', kind, title, body, status: r.ok ? 'delivered' : 'failed', error: r.error ?? null });
    }
    await prisma.notification.createMany({ data: rows as never });
  } catch (e) {
    console.error('[notifyOwner] failed', kind, e);
  }
}

/** Simulated SMS to any phone (e.g. a staff invite code), recorded in the notification log. */
export async function smsTo(businessId: string, phone: string, audience: 'owner' | 'barber', kind: string, title: string, body: string) {
  const r = await sendSms(phone, body);
  await prisma.notification.create({ data: { at: new Date(nowMs()), businessId, phone, audience, channel: 'sms', kind, title, body, status: r.ok ? 'delivered' : 'failed', error: r.error ?? null } });
  return r.ok;
}

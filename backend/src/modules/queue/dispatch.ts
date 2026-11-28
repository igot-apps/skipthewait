// Delivers engine notifications after the queue change is committed.
// Customer chain: WhatsApp (24h window) → Web Push → SMS (critical kinds, plan allowance) with automatic fallback.
// Every customer message is also mirrored in-app (the live ticket page). Ported from simulation/src/engine/notify.ts.
import { prisma } from '../../shared/utils/prisma';
import { nowMs } from '../../shared/utils/clock';
import { logEvent } from '../../shared/audit';
import { sendPush, sendSms, sendWhatsApp, waWindowOpen } from '../notifications/providers';
import type { LocState, NotifyIntent } from './engine/types';

type Channel = 'whatsapp' | 'push' | 'sms';
const SMS_KINDS = ['summoned', 'leave_now', 'shop_closed', 'missed', 'confirm_code'];
const frontend = () => (process.env.FRONTEND_URL || 'http://localhost:5191').split(',')[0].trim();

async function deliverCustomer(n: NotifyIntent, s: LocState) {
  const t = s.tickets.find((x) => x.id === n.ticketId);
  if (!t) return;
  const at = new Date(nowMs());
  const f = s.business.features;
  const device = t.deviceId ? await prisma.device.findUnique({ where: { id: t.deviceId } }) : null;

  const chain: Channel[] = [];
  if (t.channels.whatsapp && f.whatsapp && t.phone && (await waWindowOpen(t.phone))) chain.push('whatsapp');
  const pushCapable = device && device.push === 'granted' && (device.platform !== 'iphone' || device.installed);
  if (t.channels.push && f.push && pushCapable) chain.push('push');
  if (f.sms && t.phone && SMS_KINDS.includes(n.kind) && (t.channels.sms || !chain.length || n.kind === 'confirm_code')) {
    const b = await prisma.business.findUnique({ where: { id: t.businessId }, select: { smsUsed: true } });
    if ((b?.smsUsed ?? 0) < s.business.limits.smsPerMonth) chain.push('sms');
  }

  const base = { at, businessId: t.businessId, ticketId: t.id, deviceId: t.deviceId ?? null, phone: t.phone ?? null, audience: 'customer', kind: n.kind, title: n.title, body: n.body };
  const rows: object[] = [];
  let delivered = false;
  for (const [i, ch] of chain.entries()) {
    const r = ch === 'whatsapp' ? await sendWhatsApp(t.phone!, `*${n.title}*\n${n.body}`)
      : ch === 'push' ? await sendPush(device!, { title: n.title, body: n.body, url: `${frontend()}/t/${t.accessToken}`, tag: t.id })
      : await sendSms(t.phone!, `${n.title}: ${n.body}`);
    if (ch === 'sms' && r.ok) await prisma.business.update({ where: { id: t.businessId }, data: { smsUsed: { increment: 1 } } });
    rows.push({ ...base, channel: ch, status: r.ok ? 'delivered' : 'failed', error: r.error ?? null, fallback: i > 0 });
    if (r.ok) {
      delivered = true;
      break;
    }
    await logEvent({ businessId: t.businessId, locationId: t.locationId, kind: 'notify', level: 'warn', text: `${ch} to ${t.code} failed: ${r.error}` });
  }
  rows.push({ ...base, channel: 'in_app', status: 'delivered' });
  await prisma.notification.createMany({ data: rows as never });

  if (chain.length && !delivered && !t.flags.includes('unreachable')) {
    await prisma.ticket.update({ where: { id: t.id }, data: { flags: { push: 'unreachable' } } });
    await logEvent({ businessId: t.businessId, locationId: t.locationId, kind: 'notify', level: 'error', text: `${t.code} unreachable on all channels (${n.kind}). Staff should call ${t.phone ?? 'them'}.` });
  }
}

export async function dispatchAll(intents: NotifyIntent[], s: LocState) {
  const staffRows: object[] = [];
  for (const n of intents) {
    if (n.audience === 'customer') {
      try {
        await deliverCustomer(n, s);
      } catch (e) {
        console.error('[dispatch] customer notification failed', n.kind, e);
      }
    } else {
      staffRows.push({ at: new Date(nowMs()), businessId: n.businessId, audience: n.audience, channel: 'in_app', kind: n.kind, title: n.title, body: n.body, status: 'delivered', ticketId: n.ticketId ?? null });
    }
  }
  if (staffRows.length) await prisma.notification.createMany({ data: staffRows as never });
}

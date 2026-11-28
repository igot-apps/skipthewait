// Simulated notification gateways: Web Push, WhatsApp Cloud API (customer-initiated 24h window), SMS.
import type { Business, Channel, Notification, SimState, Ticket } from './types';
import { biz, log, now, planOf } from './ctx';
import { DAY, chance, pick, uid } from './util';

const FAIL_REASONS: Record<string, string[]> = {
  push: ['Device unreachable (battery saver)', 'Push subscription expired (410 Gone)', 'Browser killed in background'],
  whatsapp: ['Message undeliverable (131026)', 'Rate limit hit (131056)', 'Recipient phone offline > 30 days'],
  sms: ['Network rejected (DLR failed)', 'Invalid number', 'Operator timeout'],
};

export const waWindowOpen = (s: SimState, phone?: string) => !!phone && (s.waWindows[phone] ?? 0) > now(s);

function attempt(s: SimState, channel: Channel, phone?: string): { ok: boolean; error?: string } {
  if (channel === 'in_app') return { ok: true };
  const ch = channel as 'push' | 'whatsapp' | 'sms';
  if (s.sim.outages[ch]) return { ok: false, error: `${ch === 'whatsapp' ? 'WhatsApp Cloud API' : ch === 'push' ? 'Push service' : 'SMS gateway'} outage` };
  if (ch === 'whatsapp' && !waWindowOpen(s, phone)) return { ok: false, error: '24h customer service window closed — template required' };
  if (chance(s.sim.failureRates[ch])) return { ok: false, error: pick(FAIL_REASONS[ch]) };
  return { ok: true };
}

function push(s: SimState, n: Omit<Notification, 'id' | 'at' | 'read'>) {
  const full: Notification = { id: uid('n'), at: now(s), read: false, ...n };
  s.notifications.unshift(full);
  if (s.notifications.length > 2500) s.notifications.length = 2500;
  if (n.channel === 'whatsapp' && n.phone) {
    s.wa.push({ id: uid('wa'), phone: n.phone, at: now(s), dir: 'out', text: `*${n.title}*\n${n.body}`, status: n.status });
    if (s.wa.length > 3000) s.wa.splice(0, s.wa.length - 3000);
  }
  return full;
}

/** Sends a customer notification through the best channel with automatic fallback. Always mirrors to the live page. */
export function notifyCustomer(s: SimState, t: Ticket, kind: string, title: string, body: string) {
  const b = biz(s, t.businessId);
  const plan = planOf(s, b);
  const device = t.deviceId ? s.devices.find((d) => d.id === t.deviceId) : undefined;
  const chain: Channel[] = [];
  if (t.channels.whatsapp && plan.features.whatsapp && t.phone) chain.push('whatsapp');
  const pushCapable = device && device.push === 'granted' && (device.platform === 'android' || device.installed);
  if (t.channels.push && pushCapable) chain.push('push');
  const smsLeft = plan.limits.smsPerMonth - b.smsUsed;
  const wantsSms = t.channels.sms || (!chain.length && t.phone);
  if (plan.features.sms && t.phone && smsLeft > 0 && wantsSms && ['summoned', 'leave_now', 'shop_closed', 'missed'].includes(kind)) chain.push('sms');

  const base = { businessId: t.businessId, ticketId: t.id, deviceId: t.deviceId, phone: t.phone, audience: 'customer' as const, kind, title, body };
  let delivered = false;
  let first = true;
  for (const ch of chain) {
    const r = attempt(s, ch, t.phone);
    if (ch === 'sms' && r.ok) b.smsUsed++;
    push(s, { ...base, channel: ch, status: r.ok ? 'delivered' : 'failed', error: r.error, fallback: !first });
    first = false;
    if (r.ok) {
      delivered = true;
      break;
    }
    log(s, { businessId: t.businessId, locationId: t.locationId, kind: 'notify', level: 'warn', text: `${ch} to ${t.code} failed: ${r.error}` });
  }
  push(s, { ...base, channel: 'in_app', status: 'delivered' });
  if (chain.length && !delivered) {
    t.flags = Array.from(new Set([...t.flags, 'unreachable']));
    log(s, { businessId: t.businessId, locationId: t.locationId, kind: 'notify', level: 'error', text: `${t.code} unreachable on all channels (${kind}). Staff should call ${t.phone ?? 'them'}.` });
  }
  return delivered;
}

export function notifyOwner(s: SimState, b: Business, kind: string, title: string, body: string) {
  const r = attempt(s, 'sms', b.ownerPhone);
  push(s, { businessId: b.id, phone: b.ownerPhone, audience: 'owner', channel: 'sms', kind, title, body, status: r.ok ? 'delivered' : 'failed', error: r.error });
  push(s, { businessId: b.id, audience: 'owner', channel: 'in_app', kind, title, body, status: 'delivered' });
}

export function notifyBarbers(s: SimState, businessId: string, locationId: string, kind: string, title: string, body: string) {
  push(s, { businessId, audience: 'barber', channel: 'in_app', kind, title, body, status: 'delivered', ticketId: locationId });
}

/** Customer → platform WhatsApp message opens a free 24h service window. */
export function openWaWindow(s: SimState, phone: string) {
  s.waWindows[phone] = now(s) + DAY;
}

export function waReply(s: SimState, phone: string, text: string) {
  const r = attempt(s, 'whatsapp', phone);
  s.wa.push({ id: uid('wa'), phone, at: now(s), dir: 'out', text, status: r.ok ? 'delivered' : 'failed' });
  s.notifications.unshift({ id: uid('n'), at: now(s), phone, audience: 'customer', channel: 'whatsapp', kind: 'reply', title: 'WhatsApp reply', body: text, status: r.ok ? 'delivered' : 'failed', error: r.error, read: false });
}

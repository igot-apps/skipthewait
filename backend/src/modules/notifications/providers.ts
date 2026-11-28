// Third-party channel providers. WhatsApp, SMS (and MoMo, in billing) are SIMULATED, also in production,
// with behaviour (outages, failure rates) controlled by the platform owner. Web Push is real when VAPID keys are set.
import webpush from 'web-push';
import { prisma } from '../../shared/utils/prisma';
import { nowMs } from '../../shared/utils/clock';

export type Result = { ok: boolean; error?: string; simulated: boolean };
type Ch = 'push' | 'whatsapp' | 'sms';
type ProviderSim = { failureRates: Record<Ch, number>; outages: Record<Ch, boolean>; renewalSuccessRate: number };

const FAIL_REASONS: Record<Ch, string[]> = {
  push: ['Device unreachable (battery saver)', 'Push subscription expired (410 Gone)', 'Browser killed in background'],
  whatsapp: ['Message undeliverable (131026)', 'Rate limit hit (131056)', 'Recipient phone offline > 30 days'],
  sms: ['Network rejected (DLR failed)', 'Invalid number', 'Operator timeout'],
};
const OUTAGE: Record<Ch, string> = { push: 'Push service outage', whatsapp: 'WhatsApp Cloud API outage', sms: 'SMS gateway outage' };

let cache: { at: number; value: ProviderSim } | null = null;
export async function providerSim(): Promise<ProviderSim> {
  if (cache && Date.now() - cache.at < 5000) return cache.value;
  const s = await prisma.platformSettings.findUnique({ where: { id: 1 }, select: { providerSim: true } });
  const value = (s?.providerSim as ProviderSim) ?? { failureRates: { push: 0, whatsapp: 0, sms: 0 }, outages: { push: false, whatsapp: false, sms: false }, renewalSuccessRate: 0.9 };
  cache = { at: Date.now(), value };
  return value;
}
export const clearProviderCache = () => {
  cache = null;
};

async function simulate(ch: Ch): Promise<Result> {
  const sim = await providerSim();
  if (sim.outages?.[ch]) return { ok: false, error: OUTAGE[ch], simulated: true };
  if (Math.random() < (sim.failureRates?.[ch] ?? 0)) {
    const r = FAIL_REASONS[ch];
    return { ok: false, error: r[Math.floor(Math.random() * r.length)], simulated: true };
  }
  return { ok: true, simulated: true };
}

// ── WhatsApp (simulated Cloud API). Free-form messages only inside the 24h window opened by the customer. ──
export async function waWindowOpen(phone: string) {
  const w = await prisma.waWindow.findUnique({ where: { phone } });
  return !!w && w.until.getTime() > nowMs();
}

export async function sendWhatsApp(phone: string, text: string): Promise<Result> {
  let r: Result;
  if (!(await waWindowOpen(phone))) r = { ok: false, error: '24h customer service window closed — template required', simulated: true };
  else r = await simulate('whatsapp');
  await prisma.waMessage.create({ data: { phone, dir: 'out', text, status: r.ok ? 'delivered' : 'failed', at: new Date(nowMs()) } });
  return r;
}

/** Customer → platform number. Opens (or extends) the free 24-hour window. */
export async function receiveWhatsApp(phone: string, text: string) {
  const at = new Date(nowMs());
  await prisma.$transaction([
    prisma.waMessage.create({ data: { phone, dir: 'in', text, at } }),
    prisma.waWindow.upsert({ where: { phone }, create: { phone, until: new Date(at.getTime() + 24 * 3600_000) }, update: { until: new Date(at.getTime() + 24 * 3600_000) } }),
  ]);
}

// ── SMS (simulated gateway) ──
export const sendSms = (_phone: string, _text: string) => simulate('sms');

// ── Web Push (real when VAPID keys are configured, otherwise simulated) ──
const vapid = process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY;
if (vapid) webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:support@skipthewait.local', process.env.VAPID_PUBLIC_KEY!, process.env.VAPID_PRIVATE_KEY!);
export const pushIsReal = !!vapid;

export async function sendPush(device: { id: string; pushSubscription: unknown }, payload: { title: string; body: string; url?: string; tag?: string }): Promise<Result> {
  const outage = (await providerSim()).outages?.push;
  if (outage) return { ok: false, error: OUTAGE.push, simulated: !vapid };
  if (!vapid || !device.pushSubscription) return simulate('push');
  try {
    await webpush.sendNotification(device.pushSubscription as webpush.PushSubscription, JSON.stringify(payload), { TTL: 600, urgency: 'high' });
    return { ok: true, simulated: false };
  } catch (e: any) {
    if (e?.statusCode === 404 || e?.statusCode === 410) {
      await prisma.device.update({ where: { id: device.id }, data: { pushSubscription: undefined, push: 'default' } }).catch(() => undefined);
      return { ok: false, error: 'Push subscription expired (410 Gone)', simulated: false };
    }
    return { ok: false, error: `Push failed (${e?.statusCode ?? 'network'})`, simulated: false };
  }
}

// Real Web Push: registers the service worker, asks permission, and sends the subscription to the API.
// iPhone Safari only allows push for sites added to the Home Screen (iOS 16.4+).
import { api, deviceId } from '../api/client';

export const platform = (): 'android' | 'iphone' | 'other' => {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iphone';
  if (/Android/i.test(ua)) return 'android';
  return 'other';
};
export const installed = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const pushState = (): 'granted' | 'denied' | 'default' | 'unsupported' => (pushSupported() ? Notification.permission : 'unsupported');
export const needsInstallForPush = () => platform() === 'iphone' && !installed();

function b64ToBytes(b64: string) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export async function registerSW() {
  if (!('serviceWorker' in navigator)) return null;
  try {
    return await navigator.serviceWorker.register('/sw.js');
  } catch {
    return null;
  }
}

/** Tell the API about this browser (platform, permission, install state). */
export async function syncDevice(extra: Record<string, unknown> = {}) {
  const p = pushState();
  await api.post('/api/queue/devices', { id: deviceId(), platform: platform(), push: p === 'unsupported' ? 'default' : p, installed: installed(), ...extra }).catch(() => undefined);
}

/** Ask for notification permission and subscribe. Returns a message describing the result. */
export async function enablePush(): Promise<{ ok: boolean; message: string }> {
  if (needsInstallForPush()) return { ok: false, message: 'On iPhone, add this site to your Home Screen first (Share → Add to Home Screen), or use WhatsApp updates.' };
  if (!pushSupported()) return { ok: false, message: 'This browser does not support notifications. Use WhatsApp updates instead.' };
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') {
    await syncDevice();
    return { ok: false, message: perm === 'denied' ? 'Notifications are blocked in your browser settings.' : 'Notifications not enabled.' };
  }
  const cfg = await api.get<{ real: boolean; publicKey: string | null }>('/api/queue/push/config').catch(() => null);
  const reg = (await registerSW()) && (await navigator.serviceWorker.ready);
  let sub: PushSubscriptionJSON | null = null;
  if (reg && cfg?.publicKey) {
    try {
      const s = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(cfg.publicKey) }));
      sub = s.toJSON();
    } catch {
      /* subscription failed; permission still recorded */
    }
  }
  await syncDevice(sub ? { pushSubscription: { endpoint: sub.endpoint, keys: sub.keys } } : {});
  return { ok: true, message: cfg?.real ? 'Notifications on' : 'Notifications allowed (server push keys not set — you will see updates in-page)' };
}

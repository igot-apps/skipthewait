// One-tap "Install app": uses the browser's own install prompt where it exists (Chrome, Edge, Samsung on
// Android and desktop). Where it doesn't (iPhone/iPad, in-app browsers), we show a short visual guide instead.
import { useSyncExternalStore } from 'react';

type InstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };

let deferred: InstallPromptEvent | null = null;
let justInstalled = false;
const listeners = new Set<() => void>();
const emit = () => { snapshot = compute(); listeners.forEach((l) => l()); };

export const isStandalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;

export type Guide = 'ios-safari' | 'ios-other' | 'in-app' | 'android' | 'desktop';
export function installGuide(): Guide {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  if (/FBAN|FBAV|Instagram|Line\/|Snapchat|TikTok|; wv\)/i.test(ua)) return 'in-app';
  if (ios) return /CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua) ? 'ios-other' : 'ios-safari';
  if (/Android/i.test(ua)) return 'android';
  return 'desktop';
}
export const isIPad = () => /iPad/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

function compute() {
  return { canPrompt: !!deferred, installed: isStandalone() || justInstalled, justInstalled };
}
let snapshot = { canPrompt: false, installed: false, justInstalled: false };

/** Call once at start-up, before React renders, so the early `beforeinstallprompt` event is not missed. */
export function initInstall() {
  snapshot = compute();
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // keep it for our own button instead of the browser's mini-bar
    deferred = e as InstallPromptEvent;
    emit();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    justInstalled = true;
    emit();
  });
  window.matchMedia?.('(display-mode: standalone)').addEventListener?.('change', emit);
}

export function useInstall() {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => snapshot);
}

/** Shows the browser's install dialog. Returns 'unavailable' when the browser has no such dialog. */
export async function promptInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  const e = deferred;
  if (!e) return 'unavailable';
  await e.prompt();
  const { outcome } = await e.userChoice;
  deferred = null; // a prompt event can only be used once
  if (outcome === 'accepted') justInstalled = true;
  emit();
  return outcome;
}

/**
 * iPhone/iPad keep the installed app's storage separate from Safari, so make the Home Screen icon open
 * the page the customer is on (e.g. their ticket) rather than the generic start page.
 */
export function pinStartUrl(url = location.href) {
  const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
  if (!link) return;
  const abs = (p: string) => new URL(p, location.origin).href;
  const manifest = {
    name: 'SkipTheWait', short_name: 'SkipTheWait', id: abs('/'), start_url: url, scope: abs('/'), display: 'standalone',
    background_color: '#ffffff', theme_color: '#0f766e',
    icons: [192, 512].map((s) => ({ src: abs(`/icon-${s}.png`), sizes: `${s}x${s}`, type: 'image/png', purpose: 'any' })),
  };
  link.href = 'data:application/manifest+json,' + encodeURIComponent(JSON.stringify(manifest));
}

const DISMISS_KEY = 'stw-install-dismissed';
export const installDismissed = () => { try { return Number(localStorage.getItem(DISMISS_KEY) || 0) > Date.now(); } catch { return false; } };
export const dismissInstall = (days = 7) => { try { localStorage.setItem(DISMISS_KEY, String(Date.now() + days * 86_400_000)); } catch { /* ignore */ } };

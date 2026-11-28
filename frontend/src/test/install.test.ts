import { afterEach, describe, expect, it, vi } from 'vitest';
import { dismissInstall, initInstall, installDismissed, installGuide, pinStartUrl, promptInstall } from '../lib/install';

const setUA = (ua: string, touch = 0) => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua);
  Object.defineProperty(navigator, 'maxTouchPoints', { value: touch, configurable: true });
};
afterEach(() => vi.restoreAllMocks());

describe('install guide detection', () => {
  it('picks the right guide per browser', () => {
    setUA('Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Version/17.4 Mobile/15E148 Safari/604.1');
    expect(installGuide()).toBe('ios-safari');
    setUA('Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 CriOS/124.0 Mobile/15E148 Safari/604.1');
    expect(installGuide()).toBe('ios-other');
    setUA('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.4 Safari/605.1.15', 5); // iPadOS
    expect(installGuide()).toBe('ios-safari');
    setUA('Mozilla/5.0 (Linux; Android 14; SM-A146B) AppleWebKit/537.36 Chrome/124.0 Mobile Safari/537.36');
    expect(installGuide()).toBe('android');
    setUA('Mozilla/5.0 (Linux; Android 14; SM-A146B; wv) AppleWebKit/537.36 Version/4.0 Chrome/124.0 Mobile Safari/537.36 [FBAN/EMA;FBAV/400.0]');
    expect(installGuide()).toBe('in-app');
    setUA('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36');
    expect(installGuide()).toBe('desktop');
  });
});

describe('install prompt', () => {
  it('is unavailable until the browser offers it, then shows it once', async () => {
    initInstall();
    expect(await promptInstall()).toBe('unavailable');
    const prompt = vi.fn().mockResolvedValue(undefined);
    const e = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt, userChoice: Promise.resolve({ outcome: 'accepted' as const }) });
    window.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(await promptInstall()).toBe('accepted');
    expect(prompt).toHaveBeenCalledOnce();
    expect(await promptInstall()).toBe('unavailable');
  });

  it('remembers "not now" for a while', () => {
    localStorage.clear();
    expect(installDismissed()).toBe(false);
    dismissInstall(7);
    expect(installDismissed()).toBe(true);
  });

  it('pins the Home Screen start page to the current page (iPhone)', () => {
    document.head.innerHTML = '<link rel="manifest" href="/manifest.webmanifest">';
    pinStartUrl('http://localhost:3000/t/abc');
    const href = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')!.href;
    const m = JSON.parse(decodeURIComponent(href.split(',')[1]));
    expect(m.start_url).toBe('http://localhost:3000/t/abc');
    expect(m.icons[0].src).toMatch(/\/icon-192\.png$/);
  });
});

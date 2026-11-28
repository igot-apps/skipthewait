// Draws a ticket as a PNG (code, shop, details and a QR back to the live ticket) and saves it to the device.
import QRCode from 'qrcode';

export interface TicketCard {
  shop: string; location: string; kind: string; code: string; name: string;
  lines: string[]; url: string; brand: string;
}

const W = 720, H = 1080;

export async function ticketPng(c: TicketCard): Promise<Blob> {
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d')!;
  const font = (w: number, s: number) => `${w} ${s}px system-ui, -apple-system, Segoe UI, Roboto, sans-serif`;
  const fit = (text: string, max: number) => { let t = text; while (t.length > 1 && g.measureText(t).width > max) t = t.slice(0, -2); return t === text ? t : `${t}…`; };

  g.fillStyle = '#f1f5f9'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#fff'; round(g, 40, 40, W - 80, H - 80, 32); g.fill();
  g.save(); round(g, 40, 40, W - 80, 330, 32); g.clip(); const brand = getComputedStyle(document.documentElement).getPropertyValue('--brand-600').trim();
  g.fillStyle = brand ? `rgb(${brand.split(/[\s,]+/).join(',')})` : '#2563eb'; g.fillRect(40, 40, W - 80, 330); g.restore();

  g.fillStyle = '#fff'; g.textAlign = 'center';
  g.font = font(600, 30); g.fillText(fit(c.shop, W - 140), W / 2, 110);
  g.font = font(400, 26); g.globalAlpha = 0.85; g.fillText(fit(c.location, W - 140), W / 2, 150);
  g.font = font(600, 22); g.fillText(c.kind.toUpperCase(), W / 2, 205); g.globalAlpha = 1;
  g.font = font(800, 120); g.fillText(c.code, W / 2, 330);

  g.fillStyle = '#0f172a'; g.font = font(700, 34); g.fillText(fit(c.name, W - 140), W / 2, 430);
  g.fillStyle = '#475569'; g.font = font(400, 26);
  c.lines.slice(0, 3).forEach((l, i) => g.fillText(fit(l, W - 140), W / 2, 478 + i * 38));

  const qr = await loadImg(await QRCode.toDataURL(c.url, { margin: 1, width: 320 }));
  g.drawImage(qr, (W - 300) / 2, 610, 300, 300);
  g.fillStyle = '#334155'; g.font = font(600, 24); g.fillText('Scan to open your live ticket', W / 2, 945);
  g.fillStyle = '#b45309'; g.font = font(600, 20); g.fillText('Keep private — don’t share this QR', W / 2, 980);
  g.fillStyle = '#94a3b8'; g.font = font(400, 18); g.fillText(c.brand, W / 2, 1012);

  return new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('Could not create image'))), 'image/png'));
}

/** Share sheet on phones that support files ("Save image"), otherwise a normal download. share:false (no tap, e.g. automatic) always downloads. */
export async function saveTicket(c: TicketCard, opts: { share?: boolean } = {}): Promise<'shared' | 'downloaded'> {
  const blob = await ticketPng(c);
  const name = `ticket-${c.code}.png`;
  const file = new File([blob], name, { type: 'image/png' });
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (opts.share !== false && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) && nav.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: `${c.kind} ${c.code}` }); return 'shared'; }
    catch (e) { if ((e as Error).name === 'AbortError') return 'shared'; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return 'downloaded';
}

function loadImg(src: string) {
  return new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
}
function round(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

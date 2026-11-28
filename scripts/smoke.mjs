#!/usr/bin/env node
// Read-only smoke test for a running SkipTheWait (local or deployed). Changes no data.
//   node scripts/smoke.mjs                                   → http://localhost:4100 + http://localhost:5191
//   API_URL=https://api.example.com WEB_URL=https://app.example.com SHOP=fadez node scripts/smoke.mjs
const API = (process.env.API_URL || 'http://localhost:4100').replace(/\/$/, '');
const WEB = (process.env.WEB_URL || 'http://localhost:5191').replace(/\/$/, '');
const SHOP = process.env.SHOP || 'fadez';

let failed = 0;
async function check(name, fn) {
  const t = Date.now();
  try {
    const note = await fn();
    console.log(`  ✓ ${name}${note ? ` — ${note}` : ''} (${Date.now() - t} ms)`);
  } catch (e) {
    failed++;
    console.log(`  ✗ ${name} — ${e.message}`);
  }
}
const ok = (cond, msg) => { if (!cond) throw new Error(msg); };
async function getJson(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
  const j = await r.json().catch(() => ({}));
  ok(r.ok && j.success !== false, `${r.status} ${j.message ?? ''}`.trim());
  return j.data ?? j;
}

console.log(`API ${API}\nWEB ${WEB}\n`);
let location;
await check('API health', async () => { const h = await getJson(`${API}/health`); return JSON.stringify(h).slice(0, 80); });
await check('public settings', async () => { const s = await getJson(`${API}/api/public/settings`); ok(s?.brandName, 'no brand'); return `${s.brandName}${s.maintenance?.enabled ? ' (MAINTENANCE ON)' : ''}`; });
await check('public plans', async () => { const p = await getJson(`${API}/api/public/plans`); ok(p.length > 0, 'no plans'); return `${p.length} plan(s)`; });
await check(`shop "${SHOP}"`, async () => {
  const s = await getJson(`${API}/api/public/shops/${SHOP}`);
  location = s.locations?.[0];
  ok(location, 'no locations');
  return `${s.name ?? SHOP}, ${s.locations.length} location(s)`;
});
await check('location live view', async () => {
  ok(location, 'skipped (no shop)');
  const v = await getJson(`${API}/api/queue/locations/${location.id}`);
  return `${v.waiting ?? v.queue?.length ?? '?'} waiting`;
});
await check('live stream (SSE hello)', async () => {
  ok(location, 'skipped (no shop)');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  const r = await fetch(`${API}/api/queue/locations/${location.id}/live`, { signal: ctrl.signal });
  ok(/text\/event-stream/.test(r.headers.get('content-type') || ''), `content-type ${r.headers.get('content-type')}`);
  const reader = r.body.getReader();
  let text = '';
  while (!text.includes('event: hello')) {
    const { value, done } = await reader.read();
    if (done) break;
    text += new TextDecoder().decode(value);
  }
  clearTimeout(timer);
  ctrl.abort();
  ok(text.includes('event: hello'), 'no hello event');
});
await check('push config', async () => { const c = await getJson(`${API}/api/queue/push/config`); return c.real ? 'real Web Push' : 'push simulated (no VAPID keys)'; });
await check('web app index', async () => { const r = await fetch(WEB); const h = await r.text(); ok(r.ok && /<div id="root">/.test(h), `${r.status}`); });
await check('SPA deep link /s/<shop>', async () => { const r = await fetch(`${WEB}/s/${SHOP}`); const h = await r.text(); ok(r.ok && /<div id="root">/.test(h), `${r.status} — add a rewrite to index.html`); });
await check('PWA manifest', async () => { const r = await fetch(`${WEB}/manifest.webmanifest`); const m = await r.json(); ok(m.icons?.length, 'no icons'); });
await check('service worker', async () => { const r = await fetch(`${WEB}/sw.js`); ok(r.ok && /javascript/.test(r.headers.get('content-type') || ''), `${r.status} ${r.headers.get('content-type')}`); });

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);

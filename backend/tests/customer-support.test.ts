// Customer ticket actions, devices/push config, live stream, support sessions & requests, maintenance mode and the provider sandbox.
import http from 'http';
import type { AddressInfo } from 'net';
import request from 'supertest';
import { app } from '../src/app';
import { prisma } from '../src/shared/utils/prisma';
import { setClockOffset } from '../src/shared/utils/clock';
import { stopLive } from '../src/modules/queue/live';
import { clearProviderCache } from '../src/modules/notifications/providers';

const DAYMS = 24 * 3600_000;
const tag = String(Date.now()).slice(-5);
const phone = (n: number) => `027${tag}${String(n).padStart(2, '0')}`;
const PW = 'Owner1234!';
const device = (n: number) => `testdev${tag}${n}xxxxx`;
let bizId = '';
let locId = '';
let svcId = '';
let ownerTok = '';
let adminTok = '';
let supportTok = '';
const phones: string[] = [];
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const B = (p = '') => `/api/businesses/${bizId}${p}`;

async function join(n: number) {
  phones.push(phone(n));
  const r = await request(app).post(`/api/queue/locations/${locId}/join`).set('X-Device-Id', device(n)).send({ mode: 'remote', name: `Cust ${n}`, phone: phone(n), serviceIds: [svcId] });
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  return r.body.data.accessToken as string;
}
const ticket = (tok: string) => request(app).get(`/api/queue/tickets/${tok}`).then((r) => r.body.data);

beforeAll(async () => {
  const d = new Date(Date.now() + DAYMS);
  d.setUTCHours(14, 0, 0, 0);
  setClockOffset(d.getTime() - Date.now());
  const r = await request(app).post('/api/public/signup').send({ name: `Cust Test ${tag}`, ownerName: 'Cust Owner', ownerPhone: phone(0), city: 'Accra', locationName: 'Main', password: PW });
  expect(r.status).toBe(201);
  bizId = r.body.data.businessId;
  locId = r.body.data.locationId;
  ownerTok = (await request(app).post('/api/auth/login').send({ phone: phone(0), password: PW })).body.data.accessToken;
  adminTok = (await request(app).post('/api/auth/platform/login').send({ email: 'owner@skipthewait.local', password: 'ChangeMe123!' })).body.data.accessToken;
  supportTok = (await request(app).post('/api/auth/platform/login').send({ email: 'support@skipthewait.local', password: 'Support123!' })).body.data.accessToken;
  svcId = (await prisma.service.findFirstOrThrow({ where: { businessId: bizId } })).id;
  const allDays = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '07:00', end: '21:00' }));
  await prisma.staff.create({ data: { businessId: bizId, name: 'Shift Barber', phone: phone(50), role: 'barber', status: 'active', passwordHash: 'x', locationIds: [locId], shifts: allDays } });
});

afterAll(async () => {
  setClockOffset(0);
  await prisma.business.delete({ where: { id: bizId } }).catch(() => undefined);
  await prisma.waMessage.deleteMany({ where: { phone: { in: phones } } });
  await prisma.waWindow.deleteMany({ where: { phone: { in: phones } } });
  await prisma.strike.deleteMany({ where: { phone: { in: phones } } });
  await prisma.device.deleteMany({ where: { id: { startsWith: `testdev${tag}` } } });
  await stopLive();
  await prisma.$disconnect();
});

describe('customer ticket', () => {
  it('unknown private links are refused', async () => {
    const r = await request(app).get('/api/queue/tickets/not-a-real-token-123456');
    expect(r.status).toBe(404);
    expect(r.body.success).toBe(false);
  });

  it('on my way, then cancel; a cancelled ticket cannot act again', async () => {
    const tok = await join(1);
    expect((await request(app).post(`/api/queue/tickets/${tok}/action`).send({ action: 'on_my_way', minutes: 10 })).status).toBe(200);
    expect((await ticket(tok)).ticket.onTheWayAt).toBeTruthy();
    expect((await request(app).post(`/api/queue/tickets/${tok}/action`).send({ action: 'cancel' })).status).toBe(200);
    expect((await ticket(tok)).ticket.status).toBe('cancelled');
    const again = await request(app).post(`/api/queue/tickets/${tok}/action`).send({ action: 'on_my_way', minutes: 5 });
    expect(again.status).toBeGreaterThanOrEqual(400);
  });

  it('a phone number alone never reveals someone else’s ticket; the same device gets it back', async () => {
    const tok = await join(5);
    const body = { mode: 'remote', name: 'Impostor', phone: phone(5), serviceIds: [svcId] };
    const other = await request(app).post(`/api/queue/locations/${locId}/join`).set('X-Device-Id', device(6)).send(body);
    expect(other.status).toBe(400);
    expect(JSON.stringify(other.body)).not.toContain(tok);
    expect(other.body.error ?? other.body.message ?? JSON.stringify(other.body)).toMatch(/My tickets/);
    const same = await request(app).post(`/api/queue/locations/${locId}/join`).set('X-Device-Id', device(5)).send(body);
    expect(same.status).toBe(400);
    expect(JSON.stringify(same.body)).toContain(tok);
  });

  it('staff can show an active ticket’s private link (lost ticket); not without access, not once finished', async () => {
    const tok = await join(7);
    const id = (await prisma.ticket.findUniqueOrThrow({ where: { accessToken: tok } })).id;
    const url = `${B()}/locations/${locId}/queue/tickets/${id}/link`;
    const r = await request(app).get(url).set(auth(ownerTok));
    expect(r.status).toBe(200);
    expect(r.body.data.accessToken).toBe(tok);
    expect((await request(app).get(url)).status).toBe(401);
    await request(app).post(`/api/queue/tickets/${tok}/action`).send({ action: 'cancel' }).expect(200);
    expect((await request(app).get(url).set(auth(ownerTok))).status).toBe(400);
  });

  it('rejects an unknown action with a readable message', async () => {
    const tok = await join(2);
    const r = await request(app).post(`/api/queue/tickets/${tok}/action`).send({ action: 'teleport' });
    expect(r.status).toBe(400);
    expect(typeof r.body.message).toBe('string');
  });

  it('WhatsApp chat: customer message opens the 24h window and gets a reply', async () => {
    const tok = await join(3);
    expect((await request(app).post(`/api/queue/tickets/${tok}/whatsapp`).send({ text: 'STATUS' })).status).toBe(200);
    const chat = (await request(app).get(`/api/queue/tickets/${tok}/whatsapp`)).body.data;
    expect(chat.windowUntil).toBeTruthy();
    expect(chat.messages.some((m: { dir: string }) => m.dir === 'in')).toBe(true);
    expect(chat.messages.some((m: { dir: string }) => m.dir === 'out')).toBe(true);
  });
});

describe('devices and push', () => {
  it('push config says whether real Web Push is on', async () => {
    const r = await request(app).get('/api/queue/push/config');
    expect(r.status).toBe(200);
    expect(typeof r.body.data.real).toBe('boolean');
  });

  it('registers a device and validates the id and subscription', async () => {
    const ok = await request(app).post('/api/queue/devices').send({ id: device(9), platform: 'android', push: 'granted', installed: true, pushSubscription: { endpoint: 'https://push.example.test/abc', keys: { p256dh: 'k', auth: 'a' } } });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ platform: 'android', push: 'granted', installed: true });
    expect((await request(app).post('/api/queue/devices').send({ id: 'bad id!' })).status).toBe(400);
    expect((await request(app).post('/api/queue/devices').send({ id: device(8), pushSubscription: { endpoint: 'not-a-url', keys: { p256dh: 'k', auth: 'a' } } })).status).toBe(400);
  });
});

describe('live stream', () => {
  it('sends a hello event, and 404s for an unknown location', async () => {
    expect((await request(app).get('/api/queue/locations/nope/live')).status).toBe(404);
    const server = app.listen(0);
    try {
      const port = (server.address() as AddressInfo).port;
      let timer: NodeJS.Timeout | undefined;
      const first = await new Promise<string>((resolve, reject) => {
        const req = http.get({ port, path: `/api/queue/locations/${locId}/live` }, (res) => {
          expect(res.headers['content-type']).toMatch(/text\/event-stream/);
          res.setEncoding('utf8');
          res.once('data', (chunk: string) => { resolve(chunk); req.destroy(); });
        });
        req.on('error', reject);
        timer = setTimeout(() => reject(new Error('no event')), 5000);
      }).finally(() => clearTimeout(timer));
      expect(first).toMatch(/event: hello/);
    } finally {
      server.close();
    }
  });
});

describe('support sessions', () => {
  it('read session: admin can view, cannot write; owner sees who and why but not the admin id', async () => {
    expect((await request(app).get(B()).set(auth(supportTok))).status).toBe(403);
    const s = await request(app).post('/api/platform/support-sessions').set(auth(supportTok)).send({ businessId: bizId, reason: 'Help with shifts', scope: 'read', minutes: 15 });
    expect(s.status).toBe(201);
    const hdr = { ...auth(supportTok), 'X-Support-Session': s.body.data.id };
    expect((await request(app).get(B()).set(hdr)).status).toBe(200);
    expect((await request(app).patch(B()).set(hdr).send({ tagline: 'changed by support' })).status).toBe(403);

    const seen = await request(app).get(B('/support-sessions')).set(auth(ownerTok));
    expect(seen.status).toBe(200);
    expect(seen.body.data[0]).toMatchObject({ reason: 'Help with shifts', scope: 'read' });
    expect(seen.body.data[0].adminName).toBeTruthy();
    expect(seen.body.data[0].adminId).toBeUndefined();

    expect((await request(app).post(`/api/platform/support-sessions/${s.body.data.id}/end`).set(auth(supportTok))).status).toBe(200);
    expect((await request(app).get(B()).set(hdr)).status).toBe(403);
  });

  it('only the platform owner may open a write session', async () => {
    const r = await request(app).post('/api/platform/support-sessions').set(auth(supportTok)).send({ businessId: bizId, reason: 'Fix their prices', scope: 'write' });
    expect(r.status).toBe(403);
    const ok = await request(app).post('/api/platform/support-sessions').set(auth(adminTok)).send({ businessId: bizId, reason: 'Fix their prices', scope: 'write', minutes: 5 });
    expect(ok.status).toBe(201);
    const hdr = { ...auth(adminTok), 'X-Support-Session': ok.body.data.id };
    expect((await request(app).patch(B()).set(hdr).send({ tagline: 'Fixed by support' })).status).toBe(200);
    await request(app).post(`/api/platform/support-sessions/${ok.body.data.id}/end`).set(auth(adminTok));
  });
});

describe('support requests', () => {
  it('owner opens a request, admin replies and resolves, owner is notified', async () => {
    const t = await request(app).post(B('/support')).set(auth(ownerTok)).send({ subject: 'Cannot print QR', text: 'The QR page is blank', priority: 'high' });
    expect(t.status).toBe(201);
    const list = await request(app).get('/api/platform/support-tickets?status=open').set(auth(supportTok));
    expect(list.body.data.some((x: { id: string }) => x.id === t.body.data.id)).toBe(true);
    const r = await request(app).post(`/api/platform/support-tickets/${t.body.data.id}/reply`).set(auth(supportTok)).send({ text: 'Try another browser', status: 'resolved' });
    expect(r.status).toBe(200);
    expect(r.body.data.status).toBe('resolved');
    const mine = (await request(app).get(B('/support')).set(auth(ownerTok))).body.data;
    expect(mine[0].messages.map((m: { from: string }) => m.from)).toEqual(['owner', 'admin']);
    const notes = (await request(app).get(B('/notifications')).set(auth(ownerTok))).body.data;
    expect(JSON.stringify(notes)).toMatch(/Support replied/);
  });
});

describe('maintenance mode', () => {
  afterAll(async () => {
    await prisma.platformSettings.update({ where: { id: 1 }, data: { maintenance: { enabled: false, message: '' } } });
    clearProviderCache();
  });

  it('blocks owners and customer joins, shows in public settings, and lets admins in', async () => {
    expect((await request(app).patch('/api/platform/settings').set(auth(supportTok)).send({ maintenance: { enabled: true, message: 'x' } })).status).toBe(403);
    const on = await request(app).patch('/api/platform/settings').set(auth(adminTok)).send({ maintenance: { enabled: true, message: 'Back at 3pm' } });
    expect(on.status).toBe(200);
    const pub = (await request(app).get('/api/public/settings')).body.data;
    expect(pub.maintenance).toMatchObject({ enabled: true, message: 'Back at 3pm' });

    const biz = (await request(app).get(B()).set(auth(ownerTok))).body.data;
    expect(biz.blocked?.code).toBe('MAINTENANCE');
    expect((await request(app).patch(B()).set(auth(ownerTok)).send({ tagline: 'during maintenance' })).status).toBeGreaterThanOrEqual(400);
    phones.push(phone(20));
    const j = await request(app).post(`/api/queue/locations/${locId}/join`).set('X-Device-Id', device(20)).send({ mode: 'remote', name: 'Late', phone: phone(20), serviceIds: [svcId] });
    expect(j.status).toBeGreaterThanOrEqual(400);
    expect((await request(app).get('/api/platform/overview').set(auth(adminTok))).status).toBe(200);

    await request(app).patch('/api/platform/settings').set(auth(adminTok)).send({ maintenance: { enabled: false, message: '' } });
    expect((await request(app).get(B()).set(auth(ownerTok))).body.data.blocked).toBeNull();
  });
});

describe('provider sandbox and refunds', () => {
  it('platform owner answers a pending MoMo prompt, then refunds it', async () => {
    const plan = (await request(app).get('/api/public/plans')).body.data[0];
    const pay = await request(app).post(B('/billing/payments')).set(auth(ownerTok)).send({ planId: plan.id, network: 'MTN', phone: phone(0) });
    expect(pay.status).toBeLessThan(300);
    const sb = (await request(app).get('/api/platform/sandbox').set(auth(supportTok))).body.data;
    const p = sb.pendingPayments.find((x: { businessId: string }) => x.businessId === bizId);
    expect(p).toBeTruthy();
    expect(p.phone).toMatch(/\*/);
    expect((await request(app).post(`/api/platform/sandbox/payments/${p.id}/resolve`).set(auth(supportTok)).send({ outcome: 'success' })).status).toBe(403);
    const ok = await request(app).post(`/api/platform/sandbox/payments/${p.id}/resolve`).set(auth(adminTok)).send({ outcome: 'success' });
    expect(ok.body.data.status).toBe('success');
    expect((await request(app).post(`/api/platform/sandbox/payments/${p.id}/resolve`).set(auth(adminTok)).send({ outcome: 'declined' })).status).toBeGreaterThanOrEqual(400);
    expect((await request(app).get(B()).set(auth(ownerTok))).body.data.subscription.status).toBe('active');

    expect((await request(app).post(`/api/platform/payments/${p.id}/refund`).set(auth(adminTok)).send({ reason: 'Paid twice' })).status).toBe(200);
    const pays = (await request(app).get(`/api/platform/payments?status=refunded`).set(auth(adminTok))).body.data;
    expect(pays.some((x: { id: string }) => x.id === p.id)).toBe(true);
  });
});

describe('permanent business deletion (runs last: removes the test business)', () => {
  it('owner-only, needs suspension and the typed slug; removes all data but keeps the audit record', async () => {
    const slug = (await prisma.business.findUniqueOrThrow({ where: { id: bizId } })).slug;
    const del = (tok: string, body: object) => request(app).delete(`/api/platform/businesses/${bizId}`).set(auth(tok)).send(body);
    expect((await del(supportTok, { confirm: slug, reason: 'Closing account' })).status).toBe(403);
    expect((await del(adminTok, { confirm: slug, reason: 'Closing account' })).status).toBe(400); // not suspended yet
    expect((await request(app).post(`/api/platform/businesses/${bizId}/suspend`).set(auth(adminTok)).send({ reason: 'Owner asked to close' })).status).toBe(200);
    expect((await del(adminTok, { confirm: 'wrong-slug', reason: 'Closing account' })).status).toBe(400);
    expect((await del(adminTok, { confirm: slug, reason: 'Closing account' })).status).toBe(200);

    expect((await request(app).get(`/api/platform/businesses/${bizId}`).set(auth(adminTok))).status).toBe(404);
    expect(await prisma.location.count({ where: { businessId: bizId } })).toBe(0);
    expect(await prisma.ticket.count({ where: { businessId: bizId } })).toBe(0);
    expect(await prisma.payment.count({ where: { businessId: bizId } })).toBe(0);
    expect(await prisma.notification.count({ where: { businessId: bizId } })).toBe(0);
    expect(await prisma.eventLog.count({ where: { businessId: bizId } })).toBe(0);
    expect((await request(app).post('/api/auth/login').send({ phone: phone(0), password: PW })).status).toBe(401);
    expect((await request(app).get(B()).set(auth(ownerTok))).status).toBeGreaterThanOrEqual(401);
    expect(await prisma.auditEntry.count({ where: { businessId: bizId, action: 'business.delete' } })).toBe(1);
    await prisma.auditEntry.deleteMany({ where: { businessId: bizId } });
  });
});

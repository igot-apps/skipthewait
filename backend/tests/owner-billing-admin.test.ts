// Owner settings, simulated MoMo billing, subscription lifecycle and platform admin — on a temporary business.
import request from 'supertest';
import { app } from '../src/app';
import { prisma } from '../src/shared/utils/prisma';
import { nowMs, setClockOffset } from '../src/shared/utils/clock';
import { processSubscriptions } from '../src/modules/billing/billing.service';
import { stopLive } from '../src/modules/queue/live';
import { clearProviderCache } from '../src/modules/notifications/providers';

const DAYMS = 24 * 3600_000;
const tag = String(Date.now()).slice(-5);
const phone = (n: number) => `020${tag}${String(n).padStart(2, '0')}`;
const PW = 'Owner1234!';
let bizId = '';
let locId = '';
let ownerTok = '';
let adminTok = '';
let supportTok = '';
let svcId = '';
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const B = (p = '') => `/api/businesses/${bizId}${p}`;
const advanceDays = (d: number) => setClockOffset(nowMs() - Date.now() + d * DAYMS);

beforeAll(async () => {
  const d = new Date(Date.now() + DAYMS);
  d.setUTCHours(14, 0, 0, 0);
  setClockOffset(d.getTime() - Date.now());
  const r = await request(app).post('/api/public/signup').send({ name: `Billing Test ${tag}`, ownerName: 'Bill Owner', ownerPhone: phone(0), city: 'Accra', locationName: 'Main', password: PW });
  expect(r.status).toBe(201);
  bizId = r.body.data.businessId;
  locId = r.body.data.locationId;
  ownerTok = (await request(app).post('/api/auth/login').send({ phone: phone(0), password: PW })).body.data.accessToken;
  adminTok = (await request(app).post('/api/auth/platform/login').send({ email: 'owner@skipthewait.local', password: 'ChangeMe123!' })).body.data.accessToken;
  supportTok = (await request(app).post('/api/auth/platform/login').send({ email: 'support@skipthewait.local', password: 'Support123!' })).body.data.accessToken;
  svcId = (await prisma.service.findFirstOrThrow({ where: { businessId: bizId } })).id;
});

afterAll(async () => {
  setClockOffset(0);
  await prisma.business.delete({ where: { id: bizId } }).catch(() => undefined);
  await prisma.plan.deleteMany({ where: { name: `Test Plan ${tag}` } });
  await prisma.coupon.deleteMany({ where: { code: `T${tag}` } });
  await stopLive();
  await prisma.$disconnect();
});

describe('owner settings', () => {
  it('plan limits: Starter allows one location', async () => {
    const r = await request(app).post(B('/locations')).set(auth(ownerTok)).send({ name: 'Second shop' });
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/allows 1 location/);
  });

  it('rejects invalid queue rules and saves valid ones', async () => {
    expect((await request(app).patch(B(`/locations/${locId}`)).set(auth(ownerTok)).send({ policy: { graceMinutes: 0 } })).status).toBe(400);
    const ok = await request(app).patch(B(`/locations/${locId}`)).set(auth(ownerTok)).send({ policy: { graceMinutes: 10 } });
    expect(ok.status).toBe(200);
    expect(ok.body.data.policy.graceMinutes).toBe(10);
    expect(ok.body.data.policy.maxRequeues).toBe(1); // other rules kept
  });

  it('invites a barber who joins with the code; barbers cannot change settings', async () => {
    const inv = await request(app).post(B('/staff/invite')).set(auth(ownerTok)).send({ name: 'New Barber', phone: phone(1), locationIds: [locId] });
    expect(inv.status).toBe(201);
    const code = inv.body.data.inviteCode;
    expect(code).toMatch(/^\d{6}$/);
    const acc = await request(app).post('/api/auth/invite/accept').send({ phone: phone(1), code, password: 'Barber123!' });
    expect(acc.status).toBe(200);
    const barberTok = acc.body.data.accessToken;
    expect((await request(app).patch(B(`/locations/${locId}`)).set(auth(barberTok)).send({ name: 'Hacked' })).status).toBe(403);
  });

  it('closing for today cancels the queue and blocks joining until reopened', async () => {
    const j = await request(app).post(`/api/queue/locations/${locId}/join`).send({ mode: 'onsite', name: 'Walk In', serviceIds: [svcId] });
    expect(j.status).toBe(201);
    await request(app).post(B(`/locations/${locId}/close-today`)).set(auth(ownerTok)).send({ reason: 'Power outage' }).expect(200);
    const t = await prisma.ticket.findUniqueOrThrow({ where: { accessToken: j.body.data.accessToken } });
    expect(t.status).toBe('cancelled');
    const again = await request(app).post(`/api/queue/locations/${locId}/join`).send({ mode: 'onsite', name: 'Walk In 2', serviceIds: [svcId] });
    expect(again.status).toBe(400);
    expect(again.body.message).toMatch(/closed today/);
    await request(app).post(B(`/locations/${locId}/reopen`)).set(auth(ownerTok)).send({}).expect(200);
    expect((await request(app).post(`/api/queue/locations/${locId}/join`).send({ mode: 'onsite', name: 'Walk In 3', serviceIds: [svcId] })).status).toBe(201);
  });

  it('marking a clocked-in barber absent today returns their called customer to the queue', async () => {
    const barber = await prisma.staff.findFirstOrThrow({ where: { businessId: bizId, phone: phone(1) } });
    const tok = (await request(app).post('/api/auth/login').send({ phone: phone(1), password: 'Barber123!' })).body.data.accessToken;
    const q = `/api/businesses/${bizId}/locations/${locId}/queue`;
    await request(app).post(`${q}/barber/clock-in`).set(auth(tok)).send({}).expect(200);
    const call = await request(app).post(`${q}/barber/call-next`).set(auth(tok)).send({});
    expect(call.body.data.called).toBeTruthy();
    const today = new Date(nowMs()).toISOString().slice(0, 10);
    await request(app).post(B(`/staff/${barber.id}/absences`)).set(auth(ownerTok)).send({ date: today, reason: 'Sick' }).expect(200);
    const live = await prisma.barberLive.findUniqueOrThrow({ where: { staffId: barber.id } });
    expect(live.status).toBe('offline');
    const t = await prisma.ticket.findFirstOrThrow({ where: { locationId: locId, code: call.body.data.called } });
    expect(t.status).toBe('waiting');
  });
});

describe('billing (simulated MoMo)', () => {
  it('coupon quote, one pending prompt at a time, exactly-once approval', async () => {
    const q = await request(app).post(B('/billing/quote')).set(auth(ownerTok)).send({ planId: 'plan_pro', coupon: 'LAUNCH50' });
    expect(q.body.data.total).toBe(124.5);
    const pay = await request(app).post(B('/billing/payments')).set(auth(ownerTok)).send({ planId: 'plan_pro', network: 'MTN', phone: phone(0), coupon: 'LAUNCH50' });
    expect(pay.status).toBe(201);
    expect((await request(app).post(B('/billing/payments')).set(auth(ownerTok)).send({ planId: 'plan_pro', network: 'MTN', phone: phone(0) })).status).toBe(409);
    const [a, b] = await Promise.all([
      request(app).post(B(`/billing/payments/${pay.body.data.id}/respond`)).set(auth(ownerTok)).send({ outcome: 'success' }),
      request(app).post(B(`/billing/payments/${pay.body.data.id}/respond`)).set(auth(ownerTok)).send({ outcome: 'success' }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const sub = await prisma.subscription.findUniqueOrThrow({ where: { businessId: bizId } });
    expect(sub.status).toBe('active');
    expect(sub.planId).toBe('plan_pro');
    expect(Math.round((sub.periodEnd.getTime() - nowMs()) / DAYMS)).toBe(30);
    expect((sub.coupon as { cyclesLeft: number }).cyclesLeft).toBe(1);
    await request(app).post(B('/billing/auto-renew')).set(auth(ownerTok)).send({ on: true }).expect(200);
  });

  it('failed auto-renewal → past due with grace → expired; writes locked, billing still works', async () => {
    const settings = await prisma.platformSettings.findUniqueOrThrow({ where: { id: 1 } });
    const sim = settings.providerSim as { renewalSuccessRate: number };
    await prisma.platformSettings.update({ where: { id: 1 }, data: { providerSim: { ...(settings.providerSim as object), renewalSuccessRate: 0 } } });
    clearProviderCache();
    try {
      advanceDays(31);
      await processSubscriptions(nowMs(), [bizId]);
      let sub = await prisma.subscription.findUniqueOrThrow({ where: { businessId: bizId } });
      expect(sub.status).toBe('past_due');
      expect(await prisma.payment.count({ where: { businessId: bizId, auto: true, status: 'failed' } })).toBe(1);

      advanceDays(4);
      await processSubscriptions(nowMs(), [bizId]);
      sub = await prisma.subscription.findUniqueOrThrow({ where: { businessId: bizId } });
      expect(sub.status).toBe('expired');

      const blocked = await request(app).patch(B()).set(auth(ownerTok)).send({ tagline: 'x' });
      expect(blocked.status).toBe(403);
      expect(blocked.body.code).toBe('EXPIRED');
      const pay = await request(app).post(B('/billing/payments')).set(auth(ownerTok)).send({ planId: 'plan_pro', network: 'Telecel', phone: phone(0) });
      expect(pay.status).toBe(201);
      expect(pay.body.data.kind).toBe('reactivation');
      await request(app).post(B(`/billing/payments/${pay.body.data.id}/respond`)).set(auth(ownerTok)).send({ outcome: 'success' }).expect(200);
      expect((await prisma.subscription.findUniqueOrThrow({ where: { businessId: bizId } })).status).toBe('active');
    } finally {
      await prisma.platformSettings.update({ where: { id: 1 }, data: { providerSim: { ...(settings.providerSim as object), renewalSuccessRate: sim.renewalSuccessRate } } });
      clearProviderCache();
    }
  });
});

describe('platform admin', () => {
  it('support agents cannot suspend; the platform owner can, which closes the queue and locks writes', async () => {
    expect((await request(app).post(`/api/platform/businesses/${bizId}/suspend`).set(auth(supportTok)).send({ reason: 'Testing role separation' })).status).toBe(403);
    await request(app).post(`/api/platform/businesses/${bizId}/suspend`).set(auth(adminTok)).send({ reason: 'Fake bookings reported' }).expect(200);
    expect(await prisma.ticket.count({ where: { locationId: locId, status: 'waiting' } })).toBe(0);
    const w = await request(app).patch(B()).set(auth(ownerTok)).send({ tagline: 'x' });
    expect(w.body.code).toBe('SUSPENDED');
    const join = await request(app).post(`/api/queue/locations/${locId}/join`).send({ mode: 'onsite', name: 'Late', serviceIds: [svcId] });
    expect(join.status).toBe(400);
    await request(app).post(`/api/platform/businesses/${bizId}/reactivate`).set(auth(adminTok)).send({}).expect(200);
    expect((await request(app).patch(B()).set(auth(ownerTok)).send({ tagline: 'Back' })).status).toBe(200);
  });

  it('business detail masks phones; revealing is audited', async () => {
    const d = await request(app).get(`/api/platform/businesses/${bizId}`).set(auth(supportTok));
    expect(d.body.data.ownerPhone).toMatch(/\*\*\*\*/);
    const r = await request(app).post(`/api/platform/businesses/${bizId}/reveal`).set(auth(supportTok)).send({ reason: 'Owner asked for a call back' });
    expect(r.body.data.ownerPhone).toBe(phone(0));
    expect(await prisma.auditEntry.count({ where: { businessId: bizId, action: 'data.view' } })).toBe(1);
  });

  it('plans, coupons, subscription adjustments and the overview', async () => {
    const plan = await request(app).post('/api/platform/plans').set(auth(adminTok)).send({
      name: `Test Plan ${tag}`, price: 150, billingDays: 30, trialDays: 7, public: false,
      limits: { locations: 2, barbers: 6, monthlyTickets: 3000, bookingDaysAhead: 14, smsPerMonth: 100 },
      features: { whatsapp: true, push: true, sms: true, tv: true, bookings: true, analytics: false },
    });
    expect(plan.status).toBe(201);
    expect((await request(app).post('/api/platform/coupons').set(auth(adminTok)).send({ code: `t${tag}`, pct: 0, cycles: 1, maxUses: 5, expiresAt: new Date(nowMs() + DAYMS) })).status).toBe(400);
    expect((await request(app).post('/api/platform/coupons').set(auth(adminTok)).send({ code: `t${tag}`, pct: 30, cycles: 1, maxUses: 5, expiresAt: new Date(nowMs() + DAYMS) })).body.data.code).toBe(`T${tag}`);
    const adj = await request(app).post(`/api/platform/businesses/${bizId}/adjust`).set(auth(adminTok)).send({ kind: 'custom_price', price: 79 });
    expect(adj.body.data.detail).toMatch(/79/);
    const ov = await request(app).get('/api/platform/overview').set(auth(supportTok));
    expect(ov.status).toBe(200);
    expect(typeof ov.body.data.mrr).toBe('number');
  });

  it('cannot remove the last platform owner', async () => {
    const owners = await prisma.platformAdmin.findMany({ where: { role: 'platform_owner', active: true } });
    if (owners.length === 1) {
      const support = await prisma.platformAdmin.findUniqueOrThrow({ where: { email: 'support@skipthewait.local' } });
      // Can't change yourself; changing another admin works.
      expect((await request(app).patch(`/api/platform/admins/${owners[0].id}`).set(auth(adminTok)).send({ active: false })).status).toBe(400);
      expect((await request(app).patch(`/api/platform/admins/${support.id}`).set(auth(adminTok)).send({ active: true })).status).toBe(200);
    }
  });
});

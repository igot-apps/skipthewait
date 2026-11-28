// Runs against the local seeded database (npm run prisma:seed first).
import request from 'supertest';
import { app } from '../src/app';
import { prisma } from '../src/shared/utils/prisma';

const PW = 'Demo1234!';
let fadez: string;
let kings: string;
let blessed: string;
const login = async (phone: string) => (await request(app).post('/api/auth/login').send({ phone, password: PW })).body.data;

beforeAll(async () => {
  const bySlug = async (slug: string) => (await prisma.business.findUniqueOrThrow({ where: { slug } })).id;
  [fadez, kings, blessed] = await Promise.all([bySlug('fadez'), bySlug('kings-cut'), bySlug('blessed-hands')]);
});
afterAll(() => prisma.$disconnect());

describe('auth', () => {
  it('rejects a wrong password with a readable message', async () => {
    const r = await request(app).post('/api/auth/login').send({ phone: '0244000001', password: 'nope' });
    expect(r.status).toBe(401);
    expect(r.body.message).toMatch(/wrong phone number or password/i);
  });

  it('accepts +233 phone format and returns tokens', async () => {
    const r = await request(app).post('/api/auth/login').send({ phone: '+233 24 400 0001', password: PW });
    expect(r.status).toBe(200);
    expect(r.body.data.user.role).toBe('owner');
    expect(r.body.data.accessToken).toBeTruthy();
  });

  it('requires a token for business routes', async () => {
    expect((await request(app).get(`/api/businesses/${fadez}`)).status).toBe(401);
  });
});

describe('tenant isolation', () => {
  it('owner reads own business but not another one (denial is audited)', async () => {
    const { accessToken } = await login('0244000001');
    const own = await request(app).get(`/api/businesses/${fadez}`).set('Authorization', `Bearer ${accessToken}`);
    expect(own.status).toBe(200);
    expect(own.body.data.locations).toHaveLength(2);

    const before = await prisma.auditEntry.count({ where: { businessId: kings, denied: true } });
    const other = await request(app).get(`/api/businesses/${kings}`).set('Authorization', `Bearer ${accessToken}`);
    expect(other.status).toBe(403);
    expect(await prisma.auditEntry.count({ where: { businessId: kings, denied: true } })).toBe(before + 1);
  });

  it('barbers get a reduced view without owner phone or billing', async () => {
    const { accessToken } = await login('0244000011');
    const r = await request(app).get(`/api/businesses/${fadez}`).set('Authorization', `Bearer ${accessToken}`);
    expect(r.status).toBe(200);
    expect(r.body.data.ownerPhone).toBeUndefined();
    expect(r.body.data.subscription).toBeUndefined();
  });

  it('platform admins need a support session to open a business', async () => {
    const admin = (await request(app).post('/api/auth/platform/login').send({ email: 'support@skipthewait.local', password: 'Support123!' })).body.data;
    const auth = { Authorization: `Bearer ${admin.accessToken}` };
    expect((await request(app).get(`/api/businesses/${fadez}`).set(auth)).status).toBe(403);

    const s = await request(app).post('/api/platform/support-sessions').set(auth).send({ businessId: fadez, reason: 'Owner asked for help with setup', minutes: 15 });
    expect(s.status).toBe(201);
    const ok = await request(app).get(`/api/businesses/${fadez}`).set(auth).set('X-Support-Session', s.body.data.id);
    expect(ok.status).toBe(200);
    // Session is bound to one business.
    expect((await request(app).get(`/api/businesses/${kings}`).set(auth).set('X-Support-Session', s.body.data.id)).status).toBe(403);
    // Support agents cannot open write sessions.
    expect((await request(app).post('/api/platform/support-sessions').set(auth).send({ businessId: fadez, reason: 'Fix settings for owner', scope: 'write' })).status).toBe(403);

    await request(app).post(`/api/platform/support-sessions/${s.body.data.id}/end`).set(auth);
    expect((await request(app).get(`/api/businesses/${fadez}`).set(auth).set('X-Support-Session', s.body.data.id)).status).toBe(403);
  });

  it('staff tokens cannot reach platform routes', async () => {
    const { accessToken } = await login('0244000001');
    expect((await request(app).get('/api/platform/businesses').set('Authorization', `Bearer ${accessToken}`)).status).toBe(403);
  });

  it('suspended business owner can sign in and read, and the account shows as blocked', async () => {
    const { accessToken } = await login('0244000004');
    const r = await request(app).get(`/api/businesses/${blessed}`).set('Authorization', `Bearer ${accessToken}`);
    expect(r.status).toBe(200);
    expect(r.body.data.blocked.code).toBe('SUSPENDED');
  });
});

describe('invites and sign-up', () => {
  it('invited barber sets a password with the code', async () => {
    const staff = await prisma.staff.findFirstOrThrow({ where: { phone: '0244000016' } });
    if (staff.status === 'invited') {
      const bad = await request(app).post('/api/auth/invite/accept').send({ phone: '0244000016', code: '000000', password: 'NewPass123' });
      expect(bad.status).toBe(400);
      const ok = await request(app).post('/api/auth/invite/accept').send({ phone: '0244000016', code: '482913', password: PW });
      expect(ok.status).toBe(200);
      expect(ok.body.data.user.businessId).toBe(fadez);
    }
    expect((await login('0244000016')).accessToken).toBeTruthy();
  });

  it('public sign-up creates a trial business that the new owner can open', async () => {
    const phone = '020' + String(Date.now()).slice(-7);
    const r = await request(app).post('/api/public/signup').send({ name: 'Test Cuts ' + phone, ownerName: 'Test Owner', ownerPhone: phone, city: 'Accra', password: 'Secret123' });
    expect(r.status).toBe(201);
    const me = await request(app).post('/api/auth/login').send({ phone, password: 'Secret123' });
    expect(me.status).toBe(200);
    const b = await request(app).get(`/api/businesses/${r.body.data.businessId}`).set('Authorization', `Bearer ${me.body.data.accessToken}`);
    expect(b.status).toBe(200);
    expect(b.body.data.subscription.status).toBe('trial');
    expect(b.body.data.services.length).toBe(4);
    await prisma.business.delete({ where: { id: r.body.data.businessId } });
  });
});

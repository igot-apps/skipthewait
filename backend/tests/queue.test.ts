// Queue engine end-to-end against the local database, on a temporary business that is removed afterwards.
// The server clock is set to 14:00 tomorrow (every weekday is open then) so results never depend on the real time.
import request from 'supertest';
import { app } from '../src/app';
import { prisma } from '../src/shared/utils/prisma';
import { setClockOffset, nowMs } from '../src/shared/utils/clock';
import { hashPassword } from '../src/shared/utils/common';
import { DEFAULT_POLICY, defaultHours } from '../src/shared/defaults';
import { withLocation } from '../src/modules/queue/state';
import { processLocation } from '../src/modules/queue/engine/commands';
import { stopLive } from '../src/modules/queue/live';

const MIN = 60_000;
const PW = 'Barber123!';
const tag = String(Date.now()).slice(-6);
const phone = (n: number) => `05${tag.slice(-5)}${String(n).padStart(3, '0')}`;
let bizId = '';
let locId = '';
let svcId = '';
let ownerTok = '';
let b1Tok = '';
let b2Tok = '';
const phones: string[] = [];

const at = (date: Date) => setClockOffset(date.getTime() - Date.now());
const advance = (mins: number) => setClockOffset(nowMs() - Date.now() + mins * MIN);
const q = (p = '') => `/api/businesses/${bizId}/locations/${locId}/queue${p}`;
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const tick = () => withLocation(locId, processLocation);
const ticket = (token: string) => request(app).get(`/api/queue/tickets/${token}`).then((r) => r.body.data);

async function join(n: number, mode: 'remote' | 'onsite' = 'remote') {
  const p = phone(n);
  phones.push(p);
  const r = await request(app).post(`/api/queue/locations/${locId}/join`).set('X-Device-Id', `testdevice${tag}${n}xx`).send({ mode, name: `Customer ${n}`, phone: p, serviceIds: [svcId] });
  expect(r.status).toBe(201);
  return r.body.data.accessToken as string;
}

beforeAll(async () => {
  const d = new Date(Date.now() + 24 * 3600_000);
  d.setUTCHours(14, 0, 0, 0);
  at(d);
  const hash = await hashPassword(PW);
  const allDays = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '07:00', end: '21:00' }));
  const b = await prisma.business.create({
    data: {
      name: `Queue Test ${tag}`, slug: `queue-test-${tag}`, ownerName: 'Test Owner', ownerPhone: phone(0), email: '', city: 'Accra', source: 'seed',
      subscription: { create: { planId: 'plan_pro', status: 'active', periodEnd: new Date(nowMs() + 30 * 24 * 3600_000) } },
    },
  });
  bizId = b.id;
  const l = await prisma.location.create({ data: { businessId: b.id, name: 'Main', slug: 'main', hours: defaultHours(), policy: { ...DEFAULT_POLICY, maxRequeues: 1 }, counterDate: '' } });
  locId = l.id;
  svcId = (await prisma.service.create({ data: { businessId: b.id, name: 'Haircut', durationMin: 30, price: 40 } })).id;
  const mk = (name: string, ph: string, role: 'owner' | 'barber') =>
    prisma.staff.create({ data: { businessId: b.id, name, phone: ph, role, status: 'active', passwordHash: hash, locationIds: [l.id], shifts: role === 'barber' ? allDays : [] } });
  await mk('Test Owner', phone(0), 'owner');
  await mk('Ama Barber', phone(1), 'barber');
  await mk('Kofi Barber', phone(2), 'barber');
  const login = async (ph: string) => (await request(app).post('/api/auth/login').send({ phone: ph, password: PW })).body.data.accessToken;
  [ownerTok, b1Tok, b2Tok] = await Promise.all([login(phone(0)), login(phone(1)), login(phone(2))]);
});

afterAll(async () => {
  setClockOffset(0);
  await prisma.business.delete({ where: { id: bizId } }).catch(() => undefined);
  await prisma.strike.deleteMany({ where: { phone: { in: phones } } });
  await prisma.waMessage.deleteMany({ where: { phone: { in: phones } } });
  await prisma.waWindow.deleteMany({ where: { phone: { in: phones } } });
  await prisma.device.deleteMany({ where: { id: { startsWith: `testdevice${tag}` } } });
  await stopLive();
  await prisma.$disconnect();
});

describe('customer join', () => {
  it('remote join gives a ticket with position and ETA; duplicate join is refused', async () => {
    const tok = await join(10);
    const v = await ticket(tok);
    expect(v.ticket.code).toBe('A-001');
    expect(v.ticket.status).toBe('waiting');
    expect(v.projection.position).toBe(1);
    expect(v.updates[0].title).toMatch(/You're in/);

    const dup = await request(app).post(`/api/queue/locations/${locId}/join`).send({ mode: 'remote', name: 'Again', phone: phone(10), serviceIds: [svcId] });
    expect(dup.status).toBe(400);
    expect(dup.body.data?.accessToken).toBeUndefined(); // another device must not get this ticket's private link
    const mine = await request(app).post(`/api/queue/locations/${locId}/join`).set('X-Device-Id', `testdevice${tag}10xx`).send({ mode: 'remote', name: 'Again', phone: phone(10), serviceIds: [svcId] });
    expect(mine.body.data.accessToken).toBe(tok);
    await request(app).post(`/api/queue/tickets/${tok}/action`).send({ action: 'cancel' }).expect(200);
  });
});

describe('barber flow', () => {
  it('summons a remote customer who is not here, then serves them after check-in', async () => {
    await request(app).post(q('/barber/clock-in')).set(auth(b1Tok)).send({}).expect(200);
    const tok = await join(11);
    const first = await request(app).post(q('/barber/call-next')).set(auth(b1Tok)).send({});
    expect(first.body.data.note).toMatch(/summoned/);
    let v = await ticket(tok);
    expect(v.ticket.summonedAt).toBeTruthy();

    await request(app).post(`/api/queue/tickets/${tok}/action`).send({ action: 'arrived' }).expect(200);
    const call = await request(app).post(q('/barber/call-next')).set(auth(b1Tok)).send({});
    expect(call.body.data.called).toBe(v.ticket.code);
    await request(app).post(q('/barber/start')).set(auth(b1Tok)).send({}).expect(200);
    advance(40);
    await request(app).post(q('/barber/complete')).set(auth(b1Tok)).send({}).expect(200);
    v = await ticket(tok);
    expect(v.ticket.status).toBe('done');
    const st = await prisma.staff.findFirstOrThrow({ where: { businessId: bizId, name: 'Ama Barber' } });
    expect(st.served).toBe(1);
    expect(st.learned).toBeGreaterThan(1); // 40 min for a 30 min cut → slower than expected
  });

  it('undo restores the previous step within 30 seconds', async () => {
    const tok = await join(12, 'onsite');
    await request(app).post(q('/barber/call-next')).set(auth(b1Tok)).send({}).expect(200);
    await request(app).post(q('/barber/start')).set(auth(b1Tok)).send({}).expect(200);
    expect((await ticket(tok)).ticket.status).toBe('serving');
    await request(app).post(q('/barber/undo')).set(auth(b1Tok)).send({}).expect(200);
    expect((await ticket(tok)).ticket.status).toBe('called');
    await request(app).post(q('/barber/start')).set(auth(b1Tok)).send({}).expect(200);
    await request(app).post(q('/barber/complete')).set(auth(b1Tok)).send({}).expect(200);
  });

  it('two barbers tapping "Call next" at the same moment never get the same customer', async () => {
    await request(app).post(q('/barber/clock-in')).set(auth(b2Tok)).send({}).expect(200);
    const tok = await join(13, 'onsite');
    const [a, b] = await Promise.all([
      request(app).post(q('/barber/call-next')).set(auth(b1Tok)).send({}),
      request(app).post(q('/barber/call-next')).set(auth(b2Tok)).send({}),
    ]);
    const called = [a.body.data?.called, b.body.data?.called].filter(Boolean);
    expect(called).toHaveLength(1);
    const t = await prisma.ticket.findFirstOrThrow({ where: { accessToken: tok } });
    expect(t.status).toBe('called');
    const lives = await prisma.barberLive.findMany({ where: { ticketId: t.id } });
    expect(lives).toHaveLength(1);
    // finish up
    const who = a.body.data?.called ? b1Tok : b2Tok;
    await request(app).post(q('/barber/start')).set(auth(who)).send({}).expect(200);
    await request(app).post(q('/barber/complete')).set(auth(who)).send({}).expect(200);
  });

  it('barbers cannot act for someone else, and staff of another business are refused', async () => {
    const other = await prisma.staff.findFirstOrThrow({ where: { businessId: bizId, name: 'Kofi Barber' } });
    const r = await request(app).post(q('/barber/clock-out')).set(auth(b1Tok)).send({ staffId: other.id });
    expect(r.status).toBe(403);
    const fadezBarber = (await request(app).post('/api/auth/login').send({ phone: '0244000011', password: 'Demo1234!' })).body.data.accessToken;
    expect((await request(app).get(q()).set(auth(fadezBarber))).status).toBe(403);
  });
});

describe('timed rules', () => {
  it('missed turn: first miss moves back, second miss is a no-show with a strike', async () => {
    const tok = await join(14);
    await request(app).post(q('/barber/call-next')).set(auth(b1Tok)).send({}).expect(200); // summons A
    advance(DEFAULT_POLICY.graceMinutes + 1);
    await tick();
    let v = await ticket(tok);
    expect(v.ticket.requeues).toBe(1);
    expect(v.ticket.status).toBe('waiting');

    await request(app).post(q('/barber/call-next')).set(auth(b1Tok)).send({}).expect(200); // summons again
    advance(DEFAULT_POLICY.graceMinutes + 1);
    await tick();
    v = await ticket(tok);
    expect(v.ticket.status).toBe('no_show');
    expect(await prisma.strike.count({ where: { phone: phone(14) } })).toBe(1);
  });
});

describe('reservations', () => {
  it('books a slot, rejects a wrong code, confirms over WhatsApp YES', async () => {
    const tomorrow = new Date(nowMs() + 24 * 3600_000).toISOString().slice(0, 10);
    const slots = await request(app).get(`/api/queue/locations/${locId}/slots`).query({ date: tomorrow, serviceIds: svcId });
    const slot = slots.body.data.slots.find((x: { available: boolean }) => x.available);
    expect(slot).toBeTruthy();
    phones.push(phone(15));
    const book = await request(app).post(`/api/queue/locations/${locId}/book`).send({ name: 'Booker', phone: phone(15), serviceIds: [svcId], date: tomorrow, start: slot.start });
    expect(book.status).toBe(201);
    const tok = book.body.data.accessToken;
    expect((await ticket(tok)).ticket.status).toBe('pending_confirmation');

    expect((await request(app).post(`/api/queue/tickets/${tok}/confirm`).send({ code: '0000' })).status).toBe(400);

    await request(app).post(`/api/queue/tickets/${tok}/whatsapp`).send({ text: 'JOIN' }).expect(200);
    await request(app).post(`/api/queue/tickets/${tok}/whatsapp`).send({ text: 'YES' }).expect(200);
    const v = await ticket(tok);
    expect(v.ticket.status).toBe('scheduled');
    expect(v.ticket.channels.whatsapp).toBe(true);
    const chat = (await request(app).get(`/api/queue/tickets/${tok}/whatsapp`)).body.data;
    expect(chat.windowUntil).toBeTruthy();
    expect(chat.messages.some((m: { text: string }) => /confirmed/i.test(m.text))).toBe(true);
  });

  it('unconfirmed bookings are released after the confirmation window', async () => {
    const tomorrow = new Date(nowMs() + 24 * 3600_000).toISOString().slice(0, 10);
    const slots = await request(app).get(`/api/queue/locations/${locId}/slots`).query({ date: tomorrow, serviceIds: svcId });
    const slot = slots.body.data.slots.filter((x: { available: boolean }) => x.available)[1];
    phones.push(phone(16));
    const tok = (await request(app).post(`/api/queue/locations/${locId}/book`).send({ name: 'Ghost', phone: phone(16), serviceIds: [svcId], date: tomorrow, start: slot.start })).body.data.accessToken;
    advance(DEFAULT_POLICY.bookingConfirmMinutes + 1);
    await tick();
    const v = await ticket(tok);
    expect(v.ticket.status).toBe('cancelled');
    expect(v.ticket.cancelReason).toMatch(/not confirmed/i);
  });
});

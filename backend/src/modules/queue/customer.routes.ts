// Customer-facing queue API. No account: a ticket is opened with its private access token (the /t/:token link).
import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma } from '../../shared/utils/prisma';
import { badRequest, notFound } from '../../shared/utils/errors';
import { parse, phoneSchema } from '../../shared/utils/common';
import { rateLimit } from '../../shared/middleware/rate-limit';
import { receiveWhatsApp, sendWhatsApp, pushIsReal } from '../notifications/providers';
import { nowMs } from '../../shared/utils/clock';
import { loadState, toTicket, withLocation } from './state';
import { publicLocationView, ticketView } from './views';
import { streamLocation } from './live';
import { reservationSlots } from './engine/queue';
import { bookReservation, confirmReservation, customerAction, joinQueue, reschedule, waInbound } from './engine/commands';
import { dayKey } from './engine/time';

const router = Router();
const writeLimit = rateLimit(30, 10 * 60_000);

const deviceIdOf = (req: Request) => {
  const id = String(req.headers['x-device-id'] || '');
  return /^[A-Za-z0-9_-]{12,64}$/.test(id) ? id : undefined;
};

async function ticketByToken(token: string) {
  const t = await prisma.ticket.findUnique({ where: { accessToken: token }, select: { id: true, locationId: true, phone: true, date: true } });
  if (!t) throw notFound('Ticket');
  return t;
}

// â”€â”€ Shop pages â”€â”€
router.get('/shops/:slug/:locSlug', async (req, res) => {
  const b = await prisma.business.findUnique({ where: { slug: String(req.params.slug) }, select: { id: true } });
  const l = b && (await prisma.location.findFirst({ where: { businessId: b.id, slug: String(req.params.locSlug), status: 'active' }, select: { id: true } }));
  if (!l) throw notFound('Shop location');
  res.json({ success: true, data: publicLocationView(await loadState(prisma, l.id)) });
});

router.get('/locations/:locationId', async (req, res) => {
  res.json({ success: true, data: publicLocationView(await loadState(prisma, String(req.params.locationId))) });
});

router.get('/locations/:locationId/live', async (req, res) => {
  const exists = await prisma.location.findUnique({ where: { id: String(req.params.locationId) }, select: { id: true } });
  if (!exists) throw notFound('Location');
  await streamLocation(req, res, String(req.params.locationId));
});

router.get('/locations/:locationId/slots', async (req, res) => {
  const q = parse(z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date'),
    serviceIds: z.string().min(1, 'Choose a service').transform((v) => v.split(',').filter(Boolean)),
    party: z.coerce.number().int().min(1).max(6).default(1),
  }), req.query);
  const s = await loadState(prisma, String(req.params.locationId), { dates: [q.date] });
  const svc = s.services.filter((x) => q.serviceIds.includes(x.id) && x.active);
  if (!svc.length) throw badRequest('Choose a service');
  const minutes = svc.reduce((a, b) => a + b.durationMin, 0) * q.party;
  res.json({ success: true, data: { date: q.date, expectedMin: minutes, slots: reservationSlots(s, q.date, minutes, s.now) } });
});

const joinSchema = z.object({
  mode: z.enum(['remote', 'onsite']),
  name: z.string().trim().min(1, 'Please enter a name').max(60),
  phone: phoneSchema.optional().or(z.literal('').transform(() => undefined)),
  partySize: z.number().int().min(1).max(6).default(1),
  serviceIds: z.array(z.string()).min(1, 'Choose at least one service').max(5),
  leadMinutes: z.number().int().min(5).max(120).optional(),
  wantPush: z.boolean().optional(),
  wantSms: z.boolean().optional(),
});

router.post('/locations/:locationId/join', writeLimit, async (req, res) => {
  const b = parse(joinSchema, req.body);
  const deviceId = deviceIdOf(req);
  const { result } = await withLocation(String(req.params.locationId), (s) => joinQueue(s, { ...b, deviceId }), { phone: b.phone, deviceId });
  res.status(201).json({ success: true, data: { accessToken: result.accessToken, code: result.code } });
});

router.post('/locations/:locationId/book', writeLimit, async (req, res) => {
  const b = parse(joinSchema.omit({ mode: true }).extend({
    phone: phoneSchema,
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    start: z.number().int().positive(),
  }), req.body);
  if (dayKey(b.start) !== b.date) throw badRequest('That time does not match the chosen date');
  const deviceId = deviceIdOf(req);
  const { result } = await withLocation(String(req.params.locationId), (s) => bookReservation(s, { ...b, deviceId }), { phone: b.phone, deviceId, dates: [b.date] });
  res.status(201).json({ success: true, data: { accessToken: result.accessToken, code: result.code, confirmBy: result.confirmBy } });
});

// â”€â”€ My ticket â”€â”€
router.get('/tickets/:token', async (req, res) => {
  const t = await ticketByToken(String(req.params.token));
  const s = await loadState(prisma, t.locationId, { dates: [t.date] });
  const full = s.tickets.find((x) => x.id === t.id) ?? toTicket(await prisma.ticket.findUniqueOrThrow({ where: { id: t.id } }));
  res.json({ success: true, data: await ticketView(s, full) });
});

router.post('/tickets/:token/action', writeLimit, async (req, res) => {
  const b = parse(z.object({ action: z.enum(['on_my_way', 'arrived', 'late', 'cancel', 'move_back']), minutes: z.number().int().min(1).max(120).optional() }), req.body);
  const t = await ticketByToken(String(req.params.token));
  await withLocation(t.locationId, (s) => customerAction(s, t.id, b.action, b.minutes), { dates: [t.date] });
  res.json({ success: true });
});

router.post('/tickets/:token/confirm', rateLimit(10, 10 * 60_000), async (req, res) => {
  const b = parse(z.object({ code: z.string().regex(/^\d{4}$/, 'Enter the 4-digit code') }), req.body);
  const t = await ticketByToken(String(req.params.token));
  await withLocation(t.locationId, (s) => confirmReservation(s, t.id, b.code), { dates: [t.date] });
  res.json({ success: true });
});

router.post('/tickets/:token/reschedule', writeLimit, async (req, res) => {
  const b = parse(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), start: z.number().int().positive() }), req.body);
  if (dayKey(b.start) !== b.date) throw badRequest('That time does not match the chosen date');
  const t = await ticketByToken(String(req.params.token));
  await withLocation(t.locationId, (s) => reschedule(s, t.id, b.date, b.start), { dates: [t.date, b.date] });
  res.json({ success: true });
});

// â”€â”€ Simulated WhatsApp chat for this ticket (the customer "messages" the platform number) â”€â”€
router.get('/tickets/:token/whatsapp', async (req, res) => {
  const t = await ticketByToken(String(req.params.token));
  if (!t.phone) return res.json({ success: true, data: { messages: [], windowUntil: null } });
  const [messages, w] = await Promise.all([
    prisma.waMessage.findMany({ where: { phone: t.phone }, orderBy: { at: 'desc' }, take: 40 }),
    prisma.waWindow.findUnique({ where: { phone: t.phone } }),
  ]);
  return res.json({ success: true, data: { messages: messages.reverse(), windowUntil: w && w.until.getTime() > nowMs() ? w.until : null } });
});

router.post('/tickets/:token/whatsapp', rateLimit(20, 10 * 60_000), async (req, res) => {
  const b = parse(z.object({ text: z.string().trim().min(1).max(300) }), req.body);
  const t = await ticketByToken(String(req.params.token));
  if (!t.phone) throw badRequest('Add a phone number to your ticket to use WhatsApp updates.');
  await receiveWhatsApp(t.phone, b.text);
  const { result: reply } = await withLocation(t.locationId, (s) => {
    s.ctx.waOpen.add(t.phone!);
    return waInbound(s, t.id, b.text);
  }, { dates: [t.date] });
  await sendWhatsApp(t.phone, reply);
  res.json({ success: true });
});

// â”€â”€ Customer device (for push + duplicate-ticket checks) â”€â”€
router.post('/devices', rateLimit(30, 10 * 60_000), async (req, res) => {
  const b = parse(z.object({
    id: z.string().regex(/^[A-Za-z0-9_-]{12,64}$/, 'Invalid device id'),
    platform: z.enum(['android', 'iphone', 'other']).optional(),
    push: z.enum(['default', 'granted', 'denied']).optional(),
    installed: z.boolean().optional(),
    pushSubscription: z.object({ endpoint: z.string().url(), keys: z.object({ p256dh: z.string(), auth: z.string() }) }).nullable().optional(),
  }), req.body);
  const { id, ...data } = b;
  const d = await prisma.device.upsert({ where: { id }, create: { id, ...data, pushSubscription: data.pushSubscription ?? undefined }, update: { ...data, pushSubscription: data.pushSubscription === null ? undefined : data.pushSubscription, lastSeenAt: new Date() } });
  res.json({ success: true, data: { id: d.id, platform: d.platform, push: d.push, installed: d.installed } });
});

router.get('/push/config', (_req, res) => {
  res.json({ success: true, data: { real: pushIsReal, publicKey: process.env.VAPID_PUBLIC_KEY || null } });
});

export default router;

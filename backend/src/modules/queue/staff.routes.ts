// Staff queue API: /api/businesses/:businessId/locations/:locationId/queue/...
// Barbers act as themselves; the owner (or a write support session) may act for any barber with `staffId`.
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { prisma } from '../../shared/utils/prisma';
import { badRequest, forbidden, notFound } from '../../shared/utils/errors';
import { parse, phoneSchema } from '../../shared/utils/common';
import { authenticate } from '../../shared/middleware/auth.middleware';
import { businessAccess } from '../../shared/middleware/business-access';
import { audit } from '../../shared/audit';
import { loadState, withLocation } from './state';
import { staffQueueView } from './views';
import { QueueError } from './engine/types';
import * as cmd from './engine/commands';

const router = Router({ mergeParams: true });
router.use(authenticate);

/** The location must belong to the business in the URL (tenant isolation one level down). */
async function locationOfBusiness(req: Request, _res: Response, next: NextFunction) {
  const l = await prisma.location.findUnique({ where: { id: String(req.params.locationId) }, select: { businessId: true, status: true } });
  if (!l || l.businessId !== String(req.params.businessId) || l.status !== 'active') throw notFound('Location');
  next();
}
const read = [businessAccess({ barbers: true, write: false }), locationOfBusiness];
const write = [businessAccess({ barbers: true, write: true }), locationOfBusiness];

const actorName = (req: Request) => req.actor!.name + (req.access?.via === 'support' ? ' (support)' : '');

/** Which barber an action is for: barbers are always themselves. */
function targetStaff(req: Request, bodyStaffId?: string) {
  const a = req.actor!;
  if (a.kind === 'staff' && a.role === 'barber') {
    if (bodyStaffId && bodyStaffId !== a.id) throw forbidden('You can only act for yourself.');
    return a.id;
  }
  if (bodyStaffId) return bodyStaffId;
  if (a.kind === 'staff') return a.id;
  throw forbidden('Choose which barber this is for.');
}

router.get('/', ...read, async (req, res) => {
  const s = await loadState(prisma, String(req.params.locationId));
  res.json({ success: true, data: await staffQueueView(s, req.actor!.kind === 'staff' ? req.actor!.id : undefined) });
});

// Live updates for staff screens use the public stream GET /api/queue/locations/:locationId/live
// (it only carries "changed" pings, no data; browsers' EventSource cannot send auth headers).

// â”€â”€ Barber chair actions â”€â”€
const barberSchema = z.object({
  staffId: z.string().optional(),
  minutes: z.number().int().min(5).max(120).nullable().optional(),
  override: z.boolean().optional(),
  ticketId: z.string().optional(),
});
const BARBER_ACTIONS = ['clock-in', 'clock-out', 'break', 'call-next', 'start', 'complete', 'absent', 'undo'] as const;

router.post('/barber/:action', ...write, async (req, res) => {
  const action = String(req.params.action) as (typeof BARBER_ACTIONS)[number];
  if (!BARBER_ACTIONS.includes(action)) throw notFound('Action');
  const b = parse(barberSchema, req.body);
  const staffId = targetStaff(req, b.staffId);
  const by = actorName(req);
  const { result } = await withLocation(String(req.params.locationId), (s) => {
    if (!s.staff.some((x) => x.id === staffId)) throw new QueueError('Staff member not found');
    switch (action) {
      case 'clock-in': return cmd.clockIn(s, staffId);
      case 'clock-out': return cmd.clockOut(s, staffId);
      case 'break': return cmd.setBreak(s, staffId, b.minutes ?? null);
      case 'call-next': return cmd.callNext(s, staffId, { override: b.override, ticketId: b.ticketId });
      case 'start': return cmd.startService(s, staffId);
      case 'complete': return cmd.completeService(s, staffId);
      case 'absent': return cmd.markAbsent(s, staffId);
      case 'undo': return cmd.undo(s, staffId, by);
    }
  });
  if (req.access?.via === 'support') await audit(req.actor!, `queue.${action}`, { businessId: String(req.params.businessId), target: staffId, ip: req.ip });
  res.json({ success: true, data: result ?? null });
});

// â”€â”€ Counter: add a walk-in â”€â”€
router.post('/walkin', ...write, async (req, res) => {
  const b = parse(z.object({
    name: z.string().trim().min(1, 'Enter a name').max(60),
    phone: phoneSchema.optional().or(z.literal('').transform(() => undefined)),
    partySize: z.number().int().min(1).max(6).default(1),
    serviceIds: z.array(z.string()).min(1, 'Choose at least one service').max(5),
  }), req.body);
  const { result } = await withLocation(String(req.params.locationId), (s) => cmd.joinQueue(s, { ...b, mode: 'onsite' }, { name: actorName(req) }), { phone: b.phone });
  res.status(201).json({ success: true, data: { id: result.id, code: result.code, accessToken: result.accessToken } });
});

// ── Give a customer their ticket back (new phone, cleared data): staff show its private link as a QR to scan ──
router.get('/tickets/:ticketId/link', ...write, async (req, res) => {
  const t = await prisma.ticket.findUnique({ where: { id: String(req.params.ticketId) }, select: { locationId: true, code: true, name: true, status: true, accessToken: true } });
  if (!t || t.locationId !== String(req.params.locationId)) throw notFound('Ticket');
  if (!['waiting', 'called', 'serving', 'pending_confirmation', 'scheduled'].includes(t.status)) throw badRequest('This ticket is no longer active');
  await audit(req.actor!, 'queue.ticket_link', { businessId: String(req.params.businessId), target: t.code, ip: req.ip });
  res.json({ success: true, data: { code: t.code, name: t.name, accessToken: t.accessToken } });
});

// â”€â”€ Ticket actions by staff â”€â”€
router.post('/tickets/:ticketId/:action', ...write, async (req, res) => {
  const action = String(req.params.action);
  const b = parse(z.object({ reason: z.string().trim().max(200).optional() }), req.body);
  const by = actorName(req);
  const ticketId = String(req.params.ticketId);
  const t = await prisma.ticket.findUnique({ where: { id: ticketId }, select: { locationId: true, date: true } });
  if (!t || t.locationId !== String(req.params.locationId)) throw notFound('Ticket');
  await withLocation(String(req.params.locationId), (s) => {
    if (action === 'arrived') return cmd.confirmArrival(s, ticketId, by);
    if (action === 'requeue') return cmd.requeueTicket(s, ticketId, by);
    if (action === 'cancel') return cmd.staffCancel(s, ticketId, b.reason || 'Cancelled by the shop', by);
    throw notFound('Action');
  }, { dates: [t.date] });
  res.json({ success: true });
});

export default router;

// Loads one location's live state under a per-location lock, runs an engine command, saves only what changed,
// then (after commit) sends notifications and pings live screens. This is what makes simultaneous barber actions safe.
import { Prisma } from '../../generated/prisma';
import { prisma, type Tx } from '../../shared/utils/prisma';
import { AppError, notFound } from '../../shared/utils/errors';
import { nowMs } from '../../shared/utils/clock';
import type { PlanFeatures, PlanLimits, QueuePolicy, DayHours } from '../../shared/defaults';
import type { BarberLive, LocState, NotifyIntent, Staff, Ticket, UndoEntry } from './engine/types';
import { QueueError } from './engine/types';
import { ACTIVE } from './engine/queue';
import { DAY, addDays, dayKey } from './engine/time';
import { dispatchAll } from './dispatch';
import { publishLocation } from './live';

const ms = (d?: Date | null) => (d ? d.getTime() : undefined);
const dt = (n?: number | null) => (n == null ? null : new Date(n));

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ row â†” engine conversion â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

type TicketRow = Prisma.TicketGetPayload<object>;

export function toTicket(r: TicketRow): Ticket {
  return {
    id: r.id, accessToken: r.accessToken, code: r.code, businessId: r.businessId, locationId: r.locationId, date: r.date, type: r.type, status: r.status,
    name: r.name, phone: r.phone ?? undefined, deviceId: r.deviceId ?? undefined, partySize: r.partySize, serviceIds: r.serviceIds, expectedMin: r.expectedMin,
    price: Number(r.price), createdAt: r.createdAt.getTime(), sortKey: r.sortKey, rev: r.rev, arrived: r.arrived, arrivedAt: ms(r.arrivedAt),
    onTheWayAt: ms(r.onTheWayAt), expectedArrival: ms(r.expectedArrival), leadMinutes: r.leadMinutes, channels: r.channels as Ticket['channels'],
    scheduledStart: ms(r.scheduledStart), protected: r.protected, confirmBy: ms(r.confirmBy), confirmCode: r.confirmCode ?? undefined,
    summonedAt: ms(r.summonedAt), graceUntil: ms(r.graceUntil), requeues: r.requeues, voluntaryMoves: r.voluntaryMoves, calledAt: ms(r.calledAt),
    startedAt: ms(r.startedAt), completedAt: ms(r.completedAt), barberId: r.barberId ?? undefined, actualMin: r.actualMin ?? undefined,
    cancelReason: r.cancelReason ?? undefined, cancelledBy: (r.cancelledBy as Ticket['cancelledBy']) ?? undefined,
    notified: r.notified as Ticket['notified'], flags: r.flags, history: r.history as Ticket['history'],
  };
}

function ticketData(t: Ticket) {
  return {
    accessToken: t.accessToken, code: t.code, businessId: t.businessId, locationId: t.locationId, date: t.date, type: t.type, status: t.status, name: t.name,
    phone: t.phone ?? null, deviceId: t.deviceId ?? null, partySize: t.partySize, serviceIds: t.serviceIds, expectedMin: t.expectedMin, price: t.price,
    sortKey: t.sortKey, rev: t.rev, arrived: t.arrived, arrivedAt: dt(t.arrivedAt), onTheWayAt: dt(t.onTheWayAt), expectedArrival: dt(t.expectedArrival),
    leadMinutes: t.leadMinutes, channels: t.channels, scheduledStart: dt(t.scheduledStart), protected: !!t.protected, confirmBy: dt(t.confirmBy),
    confirmCode: t.confirmCode ?? null, summonedAt: dt(t.summonedAt), graceUntil: dt(t.graceUntil), requeues: t.requeues, voluntaryMoves: t.voluntaryMoves,
    calledAt: dt(t.calledAt), startedAt: dt(t.startedAt), completedAt: dt(t.completedAt), barberId: t.barberId ?? null, actualMin: t.actualMin ?? null,
    cancelReason: t.cancelReason ?? null, cancelledBy: t.cancelledBy ?? null, notified: t.notified, flags: t.flags, history: t.history,
  };
}

const json = (v: unknown) => JSON.stringify(v);

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ load â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export interface LoadOpts {
  /** Extra dates whose tickets are needed (booking / reschedule). */
  dates?: string[];
  phone?: string;
  deviceId?: string;
  now?: number;
}

export async function loadState(db: Tx | typeof prisma, locationId: string, opts: LoadOpts = {}): Promise<LocState> {
  const now = opts.now ?? nowMs();
  const today = dayKey(now);
  const loc = await db.location.findUnique({ where: { id: locationId } });
  if (!loc || loc.status !== 'active') throw notFound('Location');
  const [biz, settings, services, staffRows, lives] = await Promise.all([
    db.business.findUniqueOrThrow({ where: { id: loc.businessId }, include: { subscription: { include: { plan: true } } } }),
    db.platformSettings.findUnique({ where: { id: 1 }, select: { maintenance: true } }),
    db.service.findMany({ where: { businessId: loc.businessId }, orderBy: { sortOrder: 'asc' } }),
    db.staff.findMany({ where: { businessId: loc.businessId, status: { not: 'disabled' } } }),
    db.barberLive.findMany({ where: { staff: { businessId: loc.businessId } } }),
  ]);
  const undos = await db.undoEntry.findMany({ where: { staffId: { in: staffRows.map((x) => x.id) } } });
  const dates = Array.from(new Set([today, addDays(today, 1), ...(opts.dates ?? [])]));
  const ticketRows = await db.ticket.findMany({
    where: { locationId, OR: [{ date: { in: dates } }, { status: { in: ACTIVE } }] },
    orderBy: { sortKey: 'asc' },
  });
  const tickets = ticketRows.map(toTicket);

  const sub = biz.subscription;
  const m = settings?.maintenance as { enabled?: boolean; message?: string } | undefined;
  const expired = !sub || sub.status === 'expired' || sub.status === 'cancelled'
    || (sub.status === 'trial' && (sub.trialEndsAt ?? sub.periodEnd).getTime() < now)
    || (sub.status === 'past_due' && (sub.graceUntil?.getTime() ?? 0) < now);
  const blocked = m?.enabled ? m.message || 'Scheduled maintenance in progress.'
    : biz.status === 'suspended' ? 'This business is temporarily unavailable online.'
    : expired ? 'Online queueing is currently unavailable for this business.' : null;

  const phones = new Set(tickets.map((t) => t.phone).filter(Boolean) as string[]);
  if (opts.phone) phones.add(opts.phone);
  const [windows, strikeRows, device, monthTickets] = await Promise.all([
    phones.size ? db.waWindow.findMany({ where: { phone: { in: [...phones] }, until: { gt: new Date(now) } } }) : [],
    opts.phone ? db.strike.count({ where: { phone: opts.phone, at: { gt: new Date(now - 30 * DAY) } } }) : 0,
    opts.deviceId ? db.device.findUnique({ where: { id: opts.deviceId } }) : null,
    db.ticket.count({ where: { businessId: biz.id, date: { gte: today.slice(0, 7) + '-01', lte: today.slice(0, 7) + '-31' } } }),
  ]);

  const barbers: Record<string, BarberLive> = {};
  for (const b of lives) {
    barbers[b.staffId] = { staffId: b.staffId, locationId: b.locationId, status: b.status, ticketId: b.ticketId, breakUntil: ms(b.breakUntil) ?? null, since: b.since.getTime() };
  }
  const undo: Record<string, UndoEntry> = {};
  for (const u of undos) undo[u.staffId] = { staffId: u.staffId, at: u.at.getTime(), label: u.label, ticket: u.ticket as unknown as Ticket, barber: u.barber as unknown as BarberLive, afterRev: u.afterRev };

  return {
    now,
    business: {
      id: biz.id, name: biz.name, smsUsed: biz.smsUsed, blocked,
      features: (sub?.plan.features ?? {}) as PlanFeatures, limits: (sub?.plan.limits ?? {}) as PlanLimits,
    },
    location: {
      id: loc.id, businessId: loc.businessId, name: loc.name, slug: loc.slug, hours: loc.hours as DayHours[], policy: loc.policy as QueuePolicy,
      status: loc.status, paused: loc.paused, closure: (loc.closure as LocState['location']['closure']) ?? null,
      counter: { date: loc.counterDate, n: loc.counterN, r: loc.counterR },
    },
    services: services.map((x) => ({ id: x.id, name: x.name, durationMin: x.durationMin, price: Number(x.price), active: x.active })),
    staff: staffRows.map((x): Staff => ({
      id: x.id, businessId: x.businessId, name: x.name, role: x.role, status: x.status, locationIds: x.locationIds,
      shifts: x.shifts as unknown as Staff['shifts'], extraShifts: x.extraShifts as unknown as Staff['extraShifts'], absences: x.absences as unknown as Staff['absences'], learned: x.learned, served: x.served,
    })),
    barbers,
    tickets,
    undo,
    ctx: {
      waOpen: new Set(windows.map((w) => w.phone)),
      strikes: opts.phone ? { [opts.phone]: strikeRows } : {},
      devices: device ? { [device.id]: { id: device.id, platform: device.platform, push: device.push, installed: device.installed, phone: device.phone } } : {},
      monthTickets,
    },
    out: { notify: [], events: [], strikes: [], deviceUpdates: {} },
  };
}

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ save â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

function snapshot(s: LocState) {
  return {
    tickets: new Map(s.tickets.map((t) => [t.id, json(t)])),
    barbers: new Map(Object.values(s.barbers).map((b) => [b.staffId, json(b)])),
    staff: new Map(s.staff.map((x) => [x.id, json([x.learned, x.served])])),
    counter: json(s.location.counter),
    flags: json([s.location.closure, s.location.paused]),
    undo: new Map(Object.values(s.undo).map((u) => [u.staffId, json(u)])),
  };
}

async function persist(tx: Tx, s: LocState, snap: ReturnType<typeof snapshot>) {
  for (const t of s.tickets) {
    const before = snap.tickets.get(t.id);
    if (before === undefined) await tx.ticket.create({ data: { id: t.id, ...ticketData(t), createdAt: new Date(t.createdAt) } });
    else if (before !== json(t)) await tx.ticket.update({ where: { id: t.id }, data: ticketData(t) });
  }
  for (const b of Object.values(s.barbers)) {
    if (snap.barbers.get(b.staffId) === json(b)) continue;
    const data = { locationId: b.locationId, status: b.status, ticketId: b.ticketId, breakUntil: dt(b.breakUntil), since: new Date(b.since) };
    await tx.barberLive.upsert({ where: { staffId: b.staffId }, create: { staffId: b.staffId, ...data }, update: data });
  }
  for (const x of s.staff) {
    if (snap.staff.get(x.id) !== json([x.learned, x.served])) await tx.staff.update({ where: { id: x.id }, data: { learned: x.learned, served: x.served } });
  }
  const c = s.location.counter;
  if (snap.counter !== json(c)) await tx.location.update({ where: { id: s.location.id }, data: { counterDate: c.date, counterN: c.n, counterR: c.r } });
  if (snap.flags !== json([s.location.closure, s.location.paused])) {
    await tx.location.update({ where: { id: s.location.id }, data: { closure: s.location.closure ?? Prisma.DbNull, paused: s.location.paused } });
  }
  for (const [staffId, before] of snap.undo) if (!s.undo[staffId] && before) await tx.undoEntry.delete({ where: { staffId } });
  for (const u of Object.values(s.undo)) {
    if (snap.undo.get(u.staffId) === json(u)) continue;
    const data = { at: new Date(u.at), label: u.label, ticket: u.ticket as object, barber: u.barber as object, afterRev: u.afterRev };
    await tx.undoEntry.upsert({ where: { staffId: u.staffId }, create: { staffId: u.staffId, ...data }, update: data });
  }
  if (s.out.events.length) await tx.eventLog.createMany({ data: s.out.events.map((e) => ({ ...e, at: new Date(s.now) })) });
  if (s.out.strikes.length) await tx.strike.createMany({ data: s.out.strikes.map((phone) => ({ phone, at: new Date(s.now) })) });
  for (const [id, d] of Object.entries(s.out.deviceUpdates)) await tx.device.update({ where: { id }, data: { phone: d.phone } });
}

/** Has anything observable changed? (used to skip live pings for no-op ticks) */
function changed(s: LocState, snap: ReturnType<typeof snapshot>) {
  return s.out.events.length > 0 || s.out.notify.length > 0 || snap.flags !== json([s.location.closure, s.location.paused])
    || s.tickets.some((t) => snap.tickets.get(t.id) !== json(t))
    || Object.values(s.barbers).some((b) => snap.barbers.get(b.staffId) !== json(b));
}

/**
 * Run `fn` against a location's state with an exclusive per-location lock.
 * Engine errors (QueueError) become readable 400/409 responses and nothing is saved.
 */
export async function withLocation<R>(locationId: string, fn: (s: LocState) => R, opts: LoadOpts = {}): Promise<{ result: R; state: LocState }> {
  let intents: NotifyIntent[] = [];
  let didChange = false;
  let out: { result: R; state: LocState };
  try {
    out = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'loc:' + locationId}))`;
      const s = await loadState(tx, locationId, opts);
      const snap = snapshot(s);
      const result = fn(s);
      didChange = changed(s, snap);
      if (didChange) await persist(tx, s, snap);
      intents = s.out.notify;
      return { result, state: s };
    }, { timeout: 20_000, maxWait: 15_000 });
  } catch (e) {
    if (e instanceof QueueError) {
      const taken = /already (taken|cancelled)|changed since|moved on/i.test(e.message);
      throw new AppError(taken ? 409 : 400, e.message, taken ? 'QUEUE_CONFLICT' : 'QUEUE_RULE', e.data);
    }
    throw e;
  }
  if (didChange) {
    // Notifications go out after commit; failures are recorded, never undo the queue change.
    await dispatchAll(intents, out.state).catch((e) => console.error('[dispatch] failed', e));
    await publishLocation(locationId).catch((e) => console.error('[live] publish failed', e));
  }
  return out;
}

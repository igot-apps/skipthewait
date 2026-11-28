// Shapes the queue state for customers (public, minimal) and for staff (full live view).
import { prisma } from '../../shared/utils/prisma';
import { maskPhone } from '../../shared/utils/common';
import type { LocState, Ticket } from './engine/types';
import { estimateNewJoin, isClosedToday, isOpenNow, project, todayHours, waitingToday, type Projection } from './engine/queue';
import { MIN, dayKey } from './engine/time';

const projObj = (m: Map<string, Projection>) => Object.fromEntries([...m].map(([k, v]) => [k, { ...v, start: v.start, end: v.end }]));

/** What a customer sees on a shop's join page. */
export function publicLocationView(s: LocState) {
  const l = s.location;
  const n = s.now;
  const open = isOpenNow(l, n);
  const est = open ? estimateNewJoin(s, n, 30) : null;
  const h = todayHours(l, n);
  const serving = Object.values(s.barbers).filter((b) => b.locationId === l.id && b.ticketId).map((b) => {
    const t = s.tickets.find((x) => x.id === b.ticketId);
    return t ? { code: t.code, calling: b.status === 'calling', barber: s.staff.find((x) => x.id === b.staffId)?.name.split(' ')[0] ?? '' } : null;
  }).filter(Boolean);
  const proj = project(s, n);
  const next = waitingToday(s, n).sort((a, b) => (proj.get(a.id)?.position ?? 999) - (proj.get(b.id)?.position ?? 999)).slice(0, 8)
    .map((t) => ({ code: t.code, arrived: t.arrived, summoned: !!t.summonedAt }));
  return {
    now: n,
    business: { id: s.business.id, name: s.business.name, features: s.business.features, bookingDaysAhead: s.business.limits.bookingDaysAhead },
    location: { id: l.id, name: l.name, slug: l.slug, hours: l.hours, paused: l.paused, closure: isClosedToday(l, n) ? l.closure : null },
    policy: { graceMinutes: l.policy.graceMinutes, reservationsEnabled: l.policy.reservationsEnabled, reservationLateToleranceMin: l.policy.reservationLateToleranceMin, defaultLeadMinutes: l.policy.defaultLeadMinutes, remoteJoinCutoffMin: l.policy.remoteJoinCutoffMin, requeueOffset: l.policy.requeueOffset },
    services: s.services.filter((x) => x.active).map(({ id, name, durationMin, price }) => ({ id, name, durationMin, price })),
    open,
    unavailable: s.business.blocked,
    hoursToday: h,
    waiting: waitingToday(s, n).length,
    barbersOn: Object.values(s.barbers).filter((b) => b.locationId === l.id && b.status !== 'offline').length,
    estimate: est && { start: est.start, ahead: est.ahead, minutes: est.start ? Math.max(0, Math.round((est.start - n) / MIN)) : null, remoteFull: est.start === null || (h ? est.start > h.close - l.policy.remoteJoinCutoffMin * MIN : true) },
    serving,
    next,
  };
}

/** A customer's own ticket (opened with its private link). */
export async function ticketView(s: LocState, t: Ticket) {
  const p = t.date === dayKey(s.now) ? project(s, s.now).get(t.id) ?? null : null;
  const barberName = t.barberId ? s.staff.find((x) => x.id === t.barberId)?.name ?? null : null;
  const updates = await prisma.notification.findMany({ where: { ticketId: t.id, channel: 'in_app', audience: 'customer' }, orderBy: { at: 'desc' }, take: 30, select: { at: true, kind: true, title: true, body: true } });
  const channels = await prisma.notification.findMany({
    where: { ticketId: t.id, channel: { not: 'in_app' } }, orderBy: { at: 'desc' }, take: 10, select: { at: true, channel: true, status: true, error: true, kind: true },
  });
  return {
    now: s.now,
    ticket: {
      id: t.id, code: t.code, type: t.type, status: t.status, name: t.name, phone: maskPhone(t.phone), hasPhone: !!t.phone, partySize: t.partySize,
      serviceIds: t.serviceIds, expectedMin: t.expectedMin, price: t.price, date: t.date, createdAt: t.createdAt, arrived: t.arrived, arrivedAt: t.arrivedAt,
      onTheWayAt: t.onTheWayAt, actualMin: t.actualMin, expectedArrival: t.expectedArrival, leadMinutes: t.leadMinutes, channels: t.channels, scheduledStart: t.scheduledStart, protected: !!t.protected,
      confirmBy: t.confirmBy, summonedAt: t.summonedAt, graceUntil: t.graceUntil, requeues: t.requeues, voluntaryMoves: t.voluntaryMoves,
      calledAt: t.calledAt, startedAt: t.startedAt, completedAt: t.completedAt, barber: barberName?.split(' ')[0] ?? null,
      cancelReason: t.cancelReason, cancelledBy: t.cancelledBy, flags: t.flags, history: t.history,
      waJoinText: `JOIN ${t.code} #${t.id.slice(-6)}`,
    },
    projection: p,
    location: publicLocationView(s),
    updates,
    deliveries: channels,
  };
}

/** Everything the barber screen and owner live page need. */
export async function staffQueueView(s: LocState, viewerStaffId?: string) {
  const n = s.now;
  const today = dayKey(n);
  const proj = project(s, n);
  const tickets = s.tickets
    .filter((t) => t.date === today || ['pending_confirmation', 'scheduled'].includes(t.status))
    .map((t) => ({ ...t, accessToken: undefined, confirmCode: undefined }));
  const events = await prisma.eventLog.findMany({ where: { locationId: s.location.id }, orderBy: { at: 'desc' }, take: 60 });
  const staff = s.staff
    .filter((x) => x.status === 'active' && (x.locationIds.includes(s.location.id) || x.extraShifts.some((e) => e.locationId === s.location.id && e.date === today)))
    .map((x) => ({ id: x.id, name: x.name, role: x.role, learned: x.learned, served: x.served, live: s.barbers[x.id] ?? null }));
  const u = viewerStaffId ? s.undo[viewerStaffId] : undefined;
  return {
    now: n,
    location: { ...s.location },
    business: { id: s.business.id, name: s.business.name, blocked: s.business.blocked, features: s.business.features },
    open: isOpenNow(s.location, n),
    hoursToday: todayHours(s.location, n),
    estimate: isOpenNow(s.location, n) ? estimateNewJoin(s, n, 30) : null,
    staff,
    tickets,
    projection: projObj(proj),
    services: s.services,
    events,
    undo: u && Date.now() - u.at < 30_000 && u.afterRev >= 0 ? { label: u.label, expiresAt: u.at + 30_000 } : null,
  };
}

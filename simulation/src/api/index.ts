// API layer: the only way the UI changes data. In production these become HTTP calls to the Node API;
// here each one is an atomic commit against the shared simulation engine.
import { commit } from '../engine/store';
import { currentActor } from '../store/session';
import type { Actor, BarberAction, DayHours, Network, Plan, PlatformSettings, QueuePolicy, Staff, Announcement, Coupon } from '../engine/types';
import { SimError } from '../engine/types';
import * as Q from '../engine/cmdQueue';
import * as O from '../engine/cmdOwner';
import * as A from '../engine/cmdAdmin';
import * as S from '../engine/cmdSim';
import type { PayOutcome } from '../engine/billing';
import { assertScope, loc } from '../engine/ctx';
import { uid } from '../engine/util';

const run = <T>(fn: (s: Parameters<Parameters<typeof commit>[0]>[0], actor: Actor) => T) => {
  const actor = currentActor();
  return commit((s) => fn(s, actor));
};

export const customerApi = {
  join: (input: Q.JoinInput) => run((s, a) => Q.joinQueue(s, a, input)),
  book: (input: Q.BookInput) => run((s, a) => Q.bookReservation(s, a, input)),
  confirm: (ticketId: string, code: string) => run((s) => Q.confirmReservation(s, ticketId, code)),
  action: (ticketId: string, action: Q.CustomerAction, minutes?: number) => run((s, a) => Q.customerAction(s, a, ticketId, action, minutes)),
  reschedule: (ticketId: string, date: string, start: number) => run((s, a) => Q.reschedule(s, a, ticketId, date, start)),
  whatsapp: (phone: string, text: string) => run((s) => Q.waInbound(s, phone, text)),
  createDevice: (label: string, platform: 'android' | 'iphone') =>
    run((s) => {
      const id = uid('dev');
      s.devices.push({ id, label, platform, push: 'default', installed: false, createdAt: s.clock.processedTo });
      return id;
    }),
  updateDevice: (id: string, patch: Partial<{ push: 'default' | 'granted' | 'denied'; installed: boolean; platform: 'android' | 'iphone'; label: string }>) =>
    run((s) => {
      const d = s.devices.find((x) => x.id === id);
      if (!d) throw new SimError('Device not found');
      Object.assign(d, patch);
      if (patch.push === 'granted' || patch.installed) for (const t of s.tickets) if (t.deviceId === id && Q.ACTIVE.includes(t.status)) t.channels.push = d.push === 'granted' && (d.platform === 'android' || d.installed);
    }),
  markRead: (deviceId: string) => run((s) => s.notifications.forEach((n) => n.deviceId === deviceId && (n.read = true))),
};

/** Barber actions respect shop connectivity: when the shop is offline, actions are queued locally. */
function barberRun<T>(staffId: string, action: BarberAction, label: string, fn: (s: Parameters<Parameters<typeof commit>[0]>[0], a: Actor) => T, ticketId?: string) {
  return run((s, a) => {
    const st = s.staff.find((x) => x.id === staffId);
    const live = s.barbers[staffId];
    const locId = live?.locationId ?? st?.locationIds[0];
    const l = locId ? loc(s, locId) : null;
    if (l?.outage) {
      S.queueOffline(s, l, { staffId, action, ticketId, label });
      return { offline: true } as unknown as T;
    }
    return fn(s, a);
  });
}

export const barberApi = {
  clockIn: (staffId: string, locationId: string) => barberRun(staffId, 'clock_in', 'Clock in', (s, a) => Q.clockIn(s, a, staffId, locationId)),
  clockOut: (staffId: string) => barberRun(staffId, 'clock_out', 'Clock out', (s, a) => Q.clockOut(s, a, staffId)),
  breakStart: (staffId: string, minutes: number) => barberRun(staffId, 'break', `Break ${minutes}m`, (s, a) => Q.setBreak(s, a, staffId, minutes)),
  breakEnd: (staffId: string) => barberRun(staffId, 'resume', 'End break', (s, a) => Q.setBreak(s, a, staffId, null)),
  callNext: (staffId: string, opts?: { override?: boolean; ticketId?: string }) => barberRun(staffId, 'call', 'Call next', (s, a) => Q.callNext(s, a, staffId, opts)),
  start: (staffId: string) => barberRun(staffId, 'start', 'Start service', (s, a) => Q.startService(s, a, staffId)),
  complete: (staffId: string) => barberRun(staffId, 'complete', 'Complete service', (s, a) => Q.completeService(s, a, staffId)),
  absent: (staffId: string) => barberRun(staffId, 'absent', 'Mark absent', (s, a) => Q.markAbsent(s, a, staffId)),
  arrived: (staffId: string, ticketId: string) => barberRun(staffId, 'arrived', 'Confirm arrival', (s, a) => Q.confirmArrival(s, a, ticketId), ticketId),
  undo: (staffId: string) => run((s, a) => Q.undo(s, a, staffId)),
  walkIn: (input: Q.JoinInput) => run((s, a) => Q.joinQueue(s, a, { ...input, mode: 'onsite' })),
  cancel: (ticketId: string, reason: string) => run((s, a) => Q.staffCancel(s, a, ticketId, reason)),
  requeue: (ticketId: string) => run((s, a) => Q.requeueTicket(s, a, ticketId)),
  confirmArrival: (ticketId: string) => run((s, a) => Q.confirmArrival(s, a, ticketId)),
  acceptInvite: (code: string) => run((s) => O.acceptInvite(s, code)),
};

export const ownerApi = {
  updateBusiness: (bizId: string, patch: Parameters<typeof O.updateBusiness>[3]) => run((s, a) => O.updateBusiness(s, a, bizId, patch)),
  addLocation: (bizId: string, input: { name: string; address: string; city: string }) => run((s, a) => O.addLocation(s, a, bizId, input)),
  updateLocation: (locId: string, patch: Partial<{ name: string; address: string; city: string; hours: DayHours[]; policy: QueuePolicy; paused: boolean }>) => run((s, a) => O.updateLocation(s, a, locId, patch)),
  archiveLocation: (locId: string) => run((s, a) => O.archiveLocation(s, a, locId)),
  closeToday: (locId: string, reason: string) => run((s, a) => O.closeToday(s, a, locId, reason)),
  reopenToday: (locId: string) => run((s, a) => O.reopenToday(s, a, locId)),
  upsertService: (bizId: string, svc: Parameters<typeof O.upsertService>[3]) => run((s, a) => O.upsertService(s, a, bizId, svc)),
  inviteStaff: (bizId: string, input: { name: string; phone: string; locationIds: string[] }) => run((s, a) => O.inviteStaff(s, a, bizId, input)),
  updateStaff: (staffId: string, patch: Partial<Pick<Staff, 'name' | 'phone' | 'locationIds' | 'shifts' | 'status'>>) => run((s, a) => O.updateStaff(s, a, staffId, patch)),
  addExtraShift: (staffId: string, shift: { date: string; locationId: string; start: string; end: string }) => run((s, a) => O.addExtraShift(s, a, staffId, shift)),
  removeExtraShift: (staffId: string, shiftId: string) => run((s, a) => O.removeExtraShift(s, a, staffId, shiftId)),
  markAbsent: (staffId: string, date: string, reason: string) => run((s, a) => O.markStaffAbsent(s, a, staffId, date, reason)),
  removeAbsence: (staffId: string, date: string) => run((s, a) => O.removeAbsence(s, a, staffId, date)),
  pay: (bizId: string, input: { planId: string; network: Network; phone: string; coupon?: string }) => run((s, a) => O.startSubscriptionPayment(s, a, bizId, input)),
  answerPrompt: (paymentId: string, outcome: PayOutcome) => run((s, a) => O.answerMomoPrompt(s, a, paymentId, outcome)),
  setAutoRenew: (bizId: string, on: boolean) => run((s, a) => O.setAutoRenew(s, a, bizId, on)),
  cancelSubscription: (bizId: string) => run((s, a) => O.cancelSubscription(s, a, bizId)),
  createSupport: (bizId: string, input: Parameters<typeof O.createSupportTicket>[3]) => run((s, a) => O.createSupportTicket(s, a, bizId, input)),
  replySupport: (ticketId: string, text: string) => run((s, a) => O.ownerReplySupport(s, a, ticketId, text)),
  cancelTicket: (ticketId: string, reason: string) => run((s, a) => Q.staffCancel(s, a, ticketId, reason)),
};

export const adminApi = {
  register: (input: A.RegisterInput) => run((s, a) => A.registerBusiness(s, a, input)),
  publicSignup: (input: A.RegisterInput) => commit((s) => A.registerBusiness(s, { role: 'public', name: input.ownerName }, input)),
  suspend: (bizId: string, reason: string) => run((s, a) => A.suspendBusiness(s, a, bizId, reason)),
  reactivate: (bizId: string) => run((s, a) => A.reactivateBusiness(s, a, bizId)),
  adjust: (bizId: string, op: Parameters<typeof A.adjustSubscription>[3]) => run((s, a) => A.adjustSubscription(s, a, bizId, op)),
  upsertPlan: (plan: Partial<Plan> & { name: string }) => run((s, a) => A.upsertPlan(s, a, plan)),
  upsertCoupon: (c: Omit<Coupon, 'uses'>) => run((s, a) => A.upsertCoupon(s, a, c)),
  refund: (paymentId: string, reason: string) => run((s, a) => A.refundPayment(s, a, paymentId, reason)),
  startSupport: (bizId: string, reason: string, scope: 'read' | 'write', minutes: number) => run((s, a) => A.startSupportSession(s, a, bizId, reason, scope, minutes)),
  endSupport: (sessionId: string) => run((s, a) => A.endSupportSession(s, a, sessionId)),
  replySupport: (ticketId: string, text: string, status: 'open' | 'pending' | 'resolved') => run((s, a) => A.adminReplySupport(s, a, ticketId, text, status)),
  announcement: (a: Partial<Announcement> & { title: string; body: string }) => run((s, actor) => A.upsertAnnouncement(s, actor, a)),
  settings: (patch: Partial<PlatformSettings>) => run((s, a) => A.updateSettings(s, a, patch)),
  note: (bizId: string, text: string) => run((s, a) => A.addNote(s, a, bizId, text)),
  resolveIncident: (id: string) => run((s, a) => A.resolveIncident(s, a, id)),
  viewSensitive: (bizId: string, what: string) => run((s, a) => A.viewSensitive(s, a, bizId, what)),
};

export const simApi = {
  customers: (locId: string, n: number, mode: 'remote' | 'onsite' | 'mixed') => commit((s) => S.generateCustomers(s, locId, n, mode)),
  bookings: (locId: string, n: number, days: number) => commit((s) => S.generateBookings(s, locId, n, days)),
  late: (locId: string) => commit((s) => S.lateArrivals(s, locId)),
  absent: (locId: string) => commit((s) => S.absentCustomers(s, locId)),
  sick: (locId: string) => commit((s) => S.staffSick(s, locId)),
  extraBarber: (locId: string, date: string) => commit((s) => S.extraBarber(s, locId, date)),
  outage: (locId: string, on: boolean) => commit((s) => S.setOutage(s, locId, on)),
  gateway: (ch: 'push' | 'whatsapp' | 'sms', on: boolean) => commit((s) => S.setGatewayOutage(s, ch, on)),
  subscription: (bizId: string, ev: Parameters<typeof S.subscriptionEvent>[2]) => commit((s) => S.subscriptionEvent(s, bizId, ev)),
  simultaneous: (locId: string) => commit((s) => S.simultaneousCall(s, locId)),
  fakeBookings: (locId: string) => commit((s) => S.fakeBookingAttack(s, locId)),
  busyDay: (locId: string) => commit((s) => S.busyDay(s, locId)),
  scenario: (id: string) => commit((s) => S.runScenario(s, id)),
  autopilot: (locId: string, patch: Partial<{ customers: boolean; barbers: boolean; intensity: number }>) =>
    commit((s) => {
      const l = loc(s, locId);
      l.autopilot = { ...l.autopilot, ...patch };
    }),
  config: (patch: Partial<{ failureRates: { push: number; whatsapp: number; sms: number }; renewalSuccessRate: number; noShowRate: number; lateRate: number; waOptInRate: number }>) =>
    commit((s) => {
      Object.assign(s.sim, patch);
    }),
  crossTenantProbe: (targetBizId: string) => run((s, a) => {
    assertScope(s, a, targetBizId, false);
    return 'allowed';
  }),
};

export function errMsg(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}

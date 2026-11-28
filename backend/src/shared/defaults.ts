// Same defaults as the simulation (simulation/src/engine/defaults.ts).
export const DEFAULT_POLICY = {
  graceMinutes: 7,
  maxRequeues: 1,
  requeueOffset: 3,
  remoteJoinCutoffMin: 45,
  maxQueueLength: 40,
  notifyAtPeopleAhead: 2,
  defaultLeadMinutes: 20,
  reservationsEnabled: true,
  slotMinutes: 30,
  reservationSharePct: 40,
  reservationLateToleranceMin: 10,
  reservationNoShowMin: 30,
  maxActivePerPhone: 1,
  maxTicketsPerDevicePerDay: 3,
  noShowStrikeLimit: 2,
  bookingConfirmMinutes: 15,
};
export type QueuePolicy = typeof DEFAULT_POLICY;

export type DayHours = { open: string; close: string; closed: boolean };
export const defaultHours = (open = '08:00', close = '20:00'): DayHours[] => [
  { open: '13:00', close: '19:00', closed: false },
  ...Array.from({ length: 5 }, () => ({ open, close, closed: false })),
  { open: '07:30', close: '21:00', closed: false },
];

export const DEFAULT_SERVICES = [
  { name: 'Haircut', durationMin: 30, price: 40 },
  { name: 'Haircut + Beard', durationMin: 45, price: 60 },
  { name: 'Beard trim', durationMin: 15, price: 20 },
  { name: 'Kids cut', durationMin: 25, price: 30 },
  { name: 'Hot towel shave', durationMin: 25, price: 35 },
  { name: 'Hair dye / colour', durationMin: 50, price: 90 },
];

const ALL = { whatsapp: true, push: true, sms: true, tv: true, bookings: true, analytics: true };
export const DEFAULT_PLANS = [
  { id: 'plan_starter', name: 'Starter', description: 'Single shop getting started', price: 99, billingDays: 30, trialDays: 14,
    limits: { locations: 1, barbers: 4, monthlyTickets: 1500, bookingDaysAhead: 7, smsPerMonth: 0 },
    features: { ...ALL, sms: false, analytics: false } },
  { id: 'plan_pro', name: 'Pro', description: 'Busy shops & small chains', price: 249, billingDays: 30, trialDays: 14,
    limits: { locations: 3, barbers: 12, monthlyTickets: 6000, bookingDaysAhead: 30, smsPerMonth: 300 }, features: ALL },
  { id: 'plan_business', name: 'Business', description: 'Multi-branch brands', price: 599, billingDays: 30, trialDays: 14,
    limits: { locations: 10, barbers: 50, monthlyTickets: 30000, bookingDaysAhead: 60, smsPerMonth: 1500 }, features: ALL },
  { id: 'plan_pro_annual', name: 'Pro Annual', description: 'Pro billed yearly — 2 months free', price: 2490, billingDays: 365, trialDays: 14,
    limits: { locations: 3, barbers: 12, monthlyTickets: 6000, bookingDaysAhead: 30, smsPerMonth: 300 }, features: ALL },
];
export type PlanLimits = (typeof DEFAULT_PLANS)[number]['limits'];
export type PlanFeatures = typeof ALL;

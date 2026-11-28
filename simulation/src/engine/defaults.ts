import type { DayHours, Plan, QueuePolicy, Shift } from './types';

export const DEFAULT_POLICY: QueuePolicy = {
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

export const hours = (open = '08:00', close = '20:00', sunday: DayHours = { open: '13:00', close: '19:00', closed: false }): DayHours[] => [
  sunday,
  ...Array.from({ length: 5 }, () => ({ open, close, closed: false })),
  { open: '07:30', close: '21:00', closed: false },
];

export const shifts = (days: number[], start = '08:00', end = '18:00'): Shift[] => days.map((day) => ({ day, start, end }));

export const DEFAULT_SERVICES = [
  { name: 'Haircut', durationMin: 30, price: 40 },
  { name: 'Haircut + Beard', durationMin: 45, price: 60 },
  { name: 'Beard trim', durationMin: 15, price: 20 },
  { name: 'Kids cut', durationMin: 25, price: 30 },
  { name: 'Hot towel shave', durationMin: 25, price: 35 },
  { name: 'Hair dye / colour', durationMin: 50, price: 90 },
];

export const PLANS = (t: number): Plan[] => [
  {
    id: 'plan_starter', name: 'Starter', description: 'Single shop getting started', price: 99, billingDays: 30, trialDays: 14,
    limits: { locations: 1, barbers: 4, monthlyTickets: 1500, bookingDaysAhead: 7, smsPerMonth: 0 },
    features: { whatsapp: true, push: true, sms: false, tv: true, bookings: true, analytics: false }, active: true, public: true, createdAt: t,
  },
  {
    id: 'plan_pro', name: 'Pro', description: 'Busy shops & small chains', price: 249, billingDays: 30, trialDays: 14,
    limits: { locations: 3, barbers: 12, monthlyTickets: 6000, bookingDaysAhead: 30, smsPerMonth: 300 },
    features: { whatsapp: true, push: true, sms: true, tv: true, bookings: true, analytics: true }, active: true, public: true, createdAt: t,
  },
  {
    id: 'plan_business', name: 'Business', description: 'Multi-branch brands', price: 599, billingDays: 30, trialDays: 14,
    limits: { locations: 10, barbers: 50, monthlyTickets: 30000, bookingDaysAhead: 60, smsPerMonth: 1500 },
    features: { whatsapp: true, push: true, sms: true, tv: true, bookings: true, analytics: true }, active: true, public: true, createdAt: t,
  },
  {
    id: 'plan_pro_annual', name: 'Pro Annual', description: 'Pro billed yearly â€” 2 months free', price: 2490, billingDays: 365, trialDays: 14,
    limits: { locations: 3, barbers: 12, monthlyTickets: 6000, bookingDaysAhead: 30, smsPerMonth: 300 },
    features: { whatsapp: true, push: true, sms: true, tv: true, bookings: true, analytics: true }, active: true, public: true, createdAt: t,
  },
];

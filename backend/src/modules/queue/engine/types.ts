// In-memory shapes the queue engine works on (times are epoch milliseconds).
// Ported from simulation/src/engine/types.ts; state.ts converts to and from database rows.
import type { DayHours, PlanFeatures, PlanLimits, QueuePolicy } from '../../../shared/defaults';

export type TicketType = 'remote' | 'walkin' | 'reservation';
export type TicketStatus = 'pending_confirmation' | 'scheduled' | 'waiting' | 'called' | 'serving' | 'done' | 'cancelled' | 'no_show';
export type BarberStatus = 'offline' | 'available' | 'calling' | 'serving' | 'break';

export interface Shift { day: number; start: string; end: string }

export interface Location {
  id: string;
  businessId: string;
  name: string;
  slug: string;
  hours: DayHours[];
  policy: QueuePolicy;
  status: string;
  paused: boolean;
  closure: { date: string; reason: string; at: number } | null;
  counter: { date: string; n: number; r: number };
}

export interface Staff {
  id: string;
  businessId: string;
  name: string;
  role: 'owner' | 'barber';
  status: 'invited' | 'active' | 'disabled';
  locationIds: string[];
  shifts: Shift[];
  extraShifts: { id: string; date: string; locationId: string; start: string; end: string }[];
  absences: { date: string; reason: string }[];
  learned: number;
  served: number;
}

export interface BarberLive {
  staffId: string;
  locationId: string;
  status: BarberStatus;
  ticketId: string | null;
  breakUntil: number | null;
  since: number;
}

export interface Ticket {
  id: string;
  accessToken: string;
  code: string;
  businessId: string;
  locationId: string;
  date: string;
  type: TicketType;
  status: TicketStatus;
  name: string;
  phone?: string;
  deviceId?: string;
  partySize: number;
  serviceIds: string[];
  expectedMin: number;
  price: number;
  createdAt: number;
  sortKey: number;
  rev: number;
  arrived: boolean;
  arrivedAt?: number;
  onTheWayAt?: number;
  expectedArrival?: number;
  leadMinutes: number;
  channels: { push: boolean; whatsapp: boolean; sms: boolean };
  scheduledStart?: number;
  protected?: boolean;
  confirmBy?: number;
  confirmCode?: string;
  summonedAt?: number;
  graceUntil?: number;
  requeues: number;
  voluntaryMoves: number;
  calledAt?: number;
  startedAt?: number;
  completedAt?: number;
  barberId?: string;
  actualMin?: number;
  cancelReason?: string;
  cancelledBy?: 'customer' | 'shop' | 'system';
  notified: { almost?: boolean; leaveNow?: boolean; lastEta?: number; dayBefore?: boolean; hourBefore?: boolean; atRisk?: boolean };
  flags: string[];
  history: { at: number; text: string }[];
}

export interface Service { id: string; name: string; durationMin: number; price: number; active: boolean }

export interface UndoEntry { staffId: string; at: number; label: string; ticket: Ticket; barber: BarberLive; afterRev: number }

/** A notification the engine wants sent; delivered after the transaction commits. */
export interface NotifyIntent {
  audience: 'customer' | 'owner' | 'barber';
  kind: string;
  title: string;
  body: string;
  ticketId?: string;
  locationId: string;
  businessId: string;
}

export interface EventEntry { businessId: string; locationId: string; kind: string; level: 'info' | 'success' | 'warn' | 'error'; text: string }

export interface Business {
  id: string;
  name: string;
  features: PlanFeatures;
  limits: PlanLimits;
  smsUsed: number;
  /** Non-null when the business cannot take customers (suspended, expired, maintenance). */
  blocked: string | null;
}

/** Everything one command needs about a single location, loaded under that location's lock. */
export interface LocState {
  now: number;
  business: Business;
  location: Location;
  services: Service[];
  staff: Staff[];
  /** Live state of every staff member of the business (keyed by staffId). */
  barbers: Record<string, BarberLive>;
  tickets: Ticket[];
  undo: Record<string, UndoEntry>;
  /** Lookups prepared by the loader. */
  ctx: {
    waOpen: Set<string>;
    strikes: Record<string, number>;
    devices: Record<string, { id: string; platform: string; push: string; installed: boolean; phone?: string | null }>;
    monthTickets: number;
  };
  /** Outputs collected during the command. */
  out: { notify: NotifyIntent[]; events: EventEntry[]; strikes: string[]; deviceUpdates: Record<string, { phone: string }> };
}

export class QueueError extends Error {
  data?: Record<string, unknown>;
  constructor(message: string, data?: Record<string, unknown>) {
    super(message);
    this.data = data;
  }
}

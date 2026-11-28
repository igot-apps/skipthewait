// Domain model for the SkipTheWait simulation. Mirrors the intended production schema.

export type Role = 'platform_owner' | 'support_agent' | 'business_owner' | 'barber' | 'customer' | 'public';

export interface Actor {
  role: Role;
  name: string;
  adminId?: string;
  businessId?: string;
  staffId?: string;
  deviceId?: string;
  supportSessionId?: string;
}

export interface DayHours { open: string; close: string; closed: boolean }
export interface Shift { day: number; start: string; end: string }

export interface QueuePolicy {
  graceMinutes: number;
  maxRequeues: number;
  requeueOffset: number;
  remoteJoinCutoffMin: number;
  maxQueueLength: number;
  notifyAtPeopleAhead: number;
  defaultLeadMinutes: number;
  reservationsEnabled: boolean;
  slotMinutes: number;
  reservationSharePct: number;
  reservationLateToleranceMin: number;
  reservationNoShowMin: number;
  maxActivePerPhone: number;
  maxTicketsPerDevicePerDay: number;
  noShowStrikeLimit: number;
  bookingConfirmMinutes: number;
}

export interface OutboxItem {
  id: string;
  at: number;
  staffId: string;
  action: BarberAction;
  ticketId?: string;
  label: string;
}

export type BarberAction = 'call' | 'start' | 'complete' | 'absent' | 'arrived' | 'break' | 'resume' | 'clock_in' | 'clock_out';

export interface Location {
  id: string;
  businessId: string;
  name: string;
  slug: string;
  address: string;
  city: string;
  hours: DayHours[]; // index 0 = Sunday
  policy: QueuePolicy;
  status: 'active' | 'archived';
  paused: boolean;
  closure: { date: string; reason: string; at: number } | null;
  outage: boolean;
  outbox: OutboxItem[];
  counter: { date: string; n: number; r: number };
  autopilot: { customers: boolean; barbers: boolean; intensity: number };
  createdAt: number;
}

export interface Service {
  id: string;
  businessId: string;
  name: string;
  durationMin: number;
  price: number;
  active: boolean;
}

export interface Staff {
  id: string;
  businessId: string;
  name: string;
  phone: string;
  role: 'owner' | 'barber';
  status: 'invited' | 'active' | 'disabled';
  locationIds: string[];
  shifts: Shift[];
  extraShifts: { id: string; date: string; locationId: string; start: string; end: string }[];
  absences: { date: string; reason: string }[];
  speed: number; // simulation-only: how fast this barber really is
  learned: number; // learned actual/expected ratio used by ETA engine
  served: number;
  inviteCode?: string;
  createdAt: number;
}

export type BarberStatus = 'offline' | 'available' | 'calling' | 'serving' | 'break';

export interface BarberLive {
  staffId: string;
  locationId: string;
  status: BarberStatus;
  ticketId: string | null;
  breakUntil: number | null;
  since: number;
  plannedEnd?: number | null; // simulation: autopilot actual completion time
}

export type TicketType = 'remote' | 'walkin' | 'reservation';
export type TicketStatus = 'pending_confirmation' | 'scheduled' | 'waiting' | 'called' | 'serving' | 'done' | 'cancelled' | 'no_show';

export interface Ticket {
  id: string;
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
  sim?: { travelMin: number; noShow: boolean; lateBy: number; leaveAt?: number; arriveAt?: number; respondsToWa?: boolean };
  history: { at: number; text: string }[];
}

export interface Device {
  id: string;
  label: string;
  platform: 'android' | 'iphone';
  push: 'default' | 'granted' | 'denied';
  installed: boolean;
  phone?: string;
  name?: string;
  createdAt: number;
}

export type Channel = 'push' | 'whatsapp' | 'sms' | 'in_app';

export interface Notification {
  id: string;
  at: number;
  businessId?: string;
  ticketId?: string;
  deviceId?: string;
  phone?: string;
  audience: 'customer' | 'owner' | 'barber';
  channel: Channel;
  kind: string;
  title: string;
  body: string;
  status: 'delivered' | 'failed';
  error?: string;
  fallback?: boolean;
  read: boolean;
}

export interface WaMessage { id: string; phone: string; at: number; dir: 'in' | 'out'; text: string; status?: 'delivered' | 'failed' }

export interface Plan {
  id: string;
  name: string;
  description: string;
  price: number;
  billingDays: number;
  trialDays: number;
  limits: { locations: number; barbers: number; monthlyTickets: number; bookingDaysAhead: number; smsPerMonth: number };
  features: { whatsapp: boolean; push: boolean; sms: boolean; tv: boolean; bookings: boolean; analytics: boolean };
  active: boolean;
  public: boolean;
  createdAt: number;
}

export interface Coupon { code: string; pct: number; cycles: number; maxUses: number; uses: number; expiresAt: number; active: boolean; note?: string }

export type SubStatus = 'trial' | 'active' | 'past_due' | 'expired' | 'cancelled';

export interface Subscription {
  planId: string;
  status: SubStatus;
  startedAt: number;
  trialEndsAt?: number;
  periodEnd: number;
  autoRenew: boolean;
  graceUntil?: number;
  coupon?: { code: string; pct: number; cyclesLeft: number };
  customPrice?: number;
  momo?: { network: Network; phone: string };
  renewAttempts: number;
  reminders: string[];
  forceNextRenewalFail?: boolean;
}

export type Network = 'MTN' | 'Telecel' | 'AT';

export interface Business {
  id: string;
  name: string;
  slug: string;
  ownerName: string;
  ownerPhone: string;
  email: string;
  city: string;
  createdAt: number;
  status: 'active' | 'suspended';
  suspension?: { at: number; reason: string; by: string };
  subscription: Subscription;
  smsUsed: number;
  brandColor: string;
  tagline: string;
  notes: { at: number; by: string; text: string }[];
  source: 'seed' | 'signup' | 'admin';
}

export interface Payment {
  id: string;
  businessId: string;
  planId: string;
  amount: number;
  discount: number;
  network: Network;
  phone: string;
  status: 'pending' | 'success' | 'failed' | 'refunded';
  failureReason?: string;
  kind: 'new' | 'renewal' | 'reactivation' | 'upgrade';
  createdAt: number;
  resolvedAt?: number;
  reference: string;
  auto: boolean;
}

export interface SupportTicket {
  id: string;
  businessId: string;
  subject: string;
  category: string;
  status: 'open' | 'pending' | 'resolved';
  priority: 'low' | 'normal' | 'high';
  createdAt: number;
  updatedAt: number;
  messages: { at: number; from: 'owner' | 'admin'; name: string; text: string }[];
}

export interface SupportSession {
  id: string;
  adminId: string;
  adminName: string;
  businessId: string;
  reason: string;
  scope: 'read' | 'write';
  startedAt: number;
  expiresAt: number;
  endedAt?: number;
}

export interface AuditEntry {
  id: string;
  at: number;
  actor: string;
  role: Role;
  action: string;
  businessId?: string;
  target?: string;
  detail?: string;
  denied?: boolean;
}

export interface EventLog {
  id: string;
  at: number;
  businessId?: string;
  locationId?: string;
  kind: 'queue' | 'billing' | 'platform' | 'system' | 'notify' | 'sim' | 'booking';
  level: 'info' | 'success' | 'warn' | 'error';
  text: string;
}

export interface Announcement {
  id: string;
  title: string;
  body: string;
  audience: 'all' | 'owners' | 'barbers' | 'customers';
  severity: 'info' | 'warning' | 'critical';
  active: boolean;
  createdAt: number;
  by: string;
}

export interface AdminUser { id: string; name: string; email: string; role: 'platform_owner' | 'support_agent' }

export interface PlatformSettings {
  brandName: string;
  tagline: string;
  primaryColor: string;
  supportPhone: string;
  supportWhatsapp: string;
  currency: string;
  defaultTrialDays: number;
  graceDays: number;
  reminderDays: number;
  signupsOpen: boolean;
  maintenance: { enabled: boolean; message: string };
}

export interface SimConfig {
  failureRates: { push: number; whatsapp: number; sms: number };
  outages: { push: boolean; whatsapp: boolean; sms: boolean };
  renewalSuccessRate: number;
  noShowRate: number;
  lateRate: number;
  waOptInRate: number;
}

export interface Incident { id: string; at: number; service: string; text: string; resolvedAt?: number; severity: 'minor' | 'major' }

export interface DailyStat {
  date: string;
  businessId: string;
  locationId: string;
  served: number;
  noShows: number;
  cancelled: number;
  waitTotal: number;
  revenue: number;
  remote: number;
  walkin: number;
  reservations: number;
  notifications: number;
}

export interface UndoEntry {
  staffId: string;
  realAt: number;
  label: string;
  ticket: Ticket;
  barber: BarberLive;
  afterRev: number;
}

export interface Clock { simTime: number; anchorReal: number; speed: number; running: boolean; processedTo: number }

export interface SimState {
  version: number;
  schema: number;
  clock: Clock;
  settings: PlatformSettings;
  sim: SimConfig;
  admins: AdminUser[];
  plans: Plan[];
  coupons: Coupon[];
  businesses: Business[];
  locations: Location[];
  services: Service[];
  staff: Staff[];
  barbers: Record<string, BarberLive>;
  tickets: Ticket[];
  devices: Device[];
  notifications: Notification[];
  wa: WaMessage[];
  waWindows: Record<string, number>;
  payments: Payment[];
  supportTickets: SupportTicket[];
  supportSessions: SupportSession[];
  audit: AuditEntry[];
  events: EventLog[];
  announcements: Announcement[];
  incidents: Incident[];
  dailyStats: DailyStat[];
  undo: Record<string, UndoEntry>;
  strikes: Record<string, number[]>; // phone -> no-show timestamps
  scenario: string;
}

export class SimError extends Error {
  data?: Record<string, unknown>;
  constructor(message: string, data?: Record<string, unknown>) {
    super(message);
    this.data = data;
  }
}

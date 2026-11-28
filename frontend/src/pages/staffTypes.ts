// Shapes returned to signed-in staff (barbers, owners) and support sessions.
import type { DayHours, Projection } from './customer/types';

export interface QueuePolicy {
  graceMinutes: number; maxRequeues: number; requeueOffset: number; remoteJoinCutoffMin: number; maxQueueLength: number; notifyAtPeopleAhead: number;
  defaultLeadMinutes: number; reservationsEnabled: boolean; slotMinutes: number; reservationSharePct: number; reservationLateToleranceMin: number;
  reservationNoShowMin: number; maxActivePerPhone: number; maxTicketsPerDevicePerDay: number; noShowStrikeLimit: number; bookingConfirmMinutes: number;
}
export interface Shift { day: number; start: string; end: string }
export interface ExtraShift { id: string; date: string; locationId: string; start: string; end: string }
export interface TeamMember {
  id: string; name: string; phone: string; email: string | null; role: 'owner' | 'barber'; status: 'active' | 'invited' | 'disabled'; locationIds: string[];
  shifts: Shift[]; extraShifts: ExtraShift[]; absences: { date: string; reason: string }[]; learned: number; served: number; lastLoginAt: string | null;
  inviteCode: string | null; inviteExpiresAt: string | null; live: Live | null;
}
export interface Location {
  id: string; businessId: string; name: string; slug: string; address: string; city: string; status: string; hours: DayHours[]; policy: QueuePolicy;
  paused: boolean; closure: { date: string; reason: string; by?: string } | null; createdAt?: string;
}
export interface Service { id: string; businessId: string; name: string; durationMin: number; price: number; active: boolean; sortOrder: number }
export interface Live { staffId: string; locationId: string; status: 'offline' | 'available' | 'calling' | 'serving' | 'break'; ticketId: string | null; breakUntil: number | null; since: number }
export interface StaffTicket {
  id: string; code: string; businessId: string; locationId: string; date: string; type: 'remote' | 'walkin' | 'reservation'; status: string; name: string; phone?: string;
  partySize: number; serviceIds: string[]; expectedMin: number; price: number; createdAt: number; arrived: boolean; arrivedAt?: number; onTheWayAt?: number; expectedArrival?: number;
  scheduledStart?: number; protected?: boolean; confirmBy?: number; summonedAt?: number; graceUntil?: number; requeues: number; calledAt?: number; startedAt?: number;
  completedAt?: number; barberId?: string; actualMin?: number; cancelReason?: string; flags: string[];
}
export interface EventRow { id: string; at: string; kind: string; level: string; text: string }
export interface StaffView {
  now: number;
  location: Location;
  business: { id: string; name: string; blocked: string | null; features: Record<string, boolean> };
  open: boolean;
  hoursToday: { open: number; close: number } | null;
  estimate: { start: number | null; ahead: number } | null;
  staff: { id: string; name: string; role: 'owner' | 'barber'; learned: number; served: number; live: Live | null }[];
  tickets: StaffTicket[];
  projection: Record<string, Projection>;
  services: Service[];
  events: EventRow[];
  undo: { label: string; expiresAt: number } | null;
}
export interface BusinessOverview {
  id: string; name: string; slug: string; city: string; brandColor: string; tagline: string | null; status: string; ownerName: string; ownerPhone?: string; email?: string;
  smsUsed?: number; blocked: { code: string; message: string } | null; locations: Location[]; services: Service[];
  staff: { id: string; name: string; phone?: string; role: 'owner' | 'barber'; status?: string; locationIds: string[]; shifts?: unknown; served?: number }[];
  subscription?: {
    status: string; planId: string; periodEnd: string; trialEndsAt: string | null; autoRenew: boolean; graceUntil: string | null; customPrice: number | null;
    momo: { network: string; phone: string } | null; coupon: { code: string; pct: number; cyclesLeft: number } | null;
    plan: { id: string; name: string; price: number; limits: Record<string, number>; features: Record<string, boolean> };
  };
}

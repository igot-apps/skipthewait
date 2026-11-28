// Shapes returned by the customer queue API.
export interface DayHours { closed: boolean; open: string; close: string }
export interface PublicService { id: string; name: string; durationMin: number; price: number }
export interface Projection { position: number; ahead: number; start: number | null; end?: number | null; atRisk?: boolean }

export interface PublicLocation {
  now: number;
  business: { id: string; name: string; features: Record<string, boolean>; bookingDaysAhead: number };
  location: { id: string; name: string; slug: string; hours: DayHours[]; paused: boolean; closure: { date: string; reason: string } | null };
  policy: { graceMinutes: number; reservationsEnabled: boolean; reservationLateToleranceMin: number; defaultLeadMinutes: number; remoteJoinCutoffMin: number; requeueOffset: number };
  services: PublicService[];
  open: boolean;
  unavailable: string | null;
  hoursToday: { open: number; close: number } | null;
  waiting: number;
  barbersOn: number;
  estimate: { start: number | null; ahead: number; minutes: number | null; remoteFull: boolean } | null;
  serving: { code: string; calling: boolean; barber: string }[];
  next: { code: string; arrived: boolean; summoned: boolean }[];
}

export interface Shop {
  id: string; name: string; slug: string; tagline: string | null; brandColor: string; city: string;
  locations: { id: string; name: string; slug: string; address: string; city: string; paused: boolean }[];
  services: PublicService[];
  unavailable: string | null;
}

export interface TicketData {
  now: number;
  ticket: {
    id: string; code: string; type: 'remote' | 'walkin' | 'reservation'; status: string; name: string; phone: string; hasPhone: boolean; partySize: number;
    serviceIds: string[]; expectedMin: number; price: number; date: string; createdAt: number; arrived: boolean; arrivedAt?: number;
    onTheWayAt?: number; actualMin?: number; expectedArrival?: number; leadMinutes?: number; channels: { whatsapp: boolean; push: boolean; sms: boolean }; scheduledStart?: number; protected: boolean;
    confirmBy?: number; summonedAt?: number; graceUntil?: number; requeues: number; voluntaryMoves: number; calledAt?: number; startedAt?: number; completedAt?: number;
    barber: string | null; cancelReason?: string; cancelledBy?: string; flags: string[]; waJoinText: string;
  };
  projection: Projection | null;
  location: PublicLocation;
  updates: { at: string; kind: string; title: string; body: string }[];
  deliveries: { at: string; channel: string; status: string; error: string | null; kind: string }[];
}

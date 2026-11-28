// Realistic starting world: Saturday 28 Nov 2026, 10:30 in Accra.
import type { Business, Location, Network, Payment, SimState, Staff, Subscription, Ticket } from './types';
import { DEFAULT_POLICY, DEFAULT_SERVICES, PLANS, hours, shifts } from './defaults';
import { generateReservation } from './tick';
import { DAY, HOUR, MIN, addDays, dayKey, pick, randInt, randomName, randomPhone, uid } from './util';

export const SIM_START = Date.UTC(2026, 10, 28, 10, 30);
export const SCHEMA = 3;

interface BizSpec {
  name: string; slug: string; owner: string; phone: string; city: string; planId: string; ageDays: number; tagline: string; color: string;
  sub: Partial<Subscription> & { status: Subscription['status'] };
  locs: { name: string; slug: string; address: string; barbers: string[]; autopilot?: boolean }[];
  suspended?: string;
  priceFactor?: number;
}

const T = SIM_START;
const SPECS: BizSpec[] = [
  {
    name: 'Fadez Barbering Lounge', slug: 'fadez', owner: 'Kwame Asante', phone: '0244100200', city: 'Accra', planId: 'plan_pro', ageDays: 160, tagline: 'Sharp fades, zero waiting', color: '#0f766e',
    sub: { status: 'active', periodEnd: T + 12 * DAY, autoRenew: true, momo: { network: 'MTN', phone: '0244100200' } },
    locs: [
      { name: 'Osu', slug: 'osu', address: 'Oxford Street, opposite Koala', barbers: ['Kojo Mensah', 'Yaw Boateng', 'Ebo Quaye', 'Selorm Agbeko'], autopilot: true },
      { name: 'East Legon', slug: 'east-legon', address: 'Lagos Avenue, near A&C Mall', barbers: ['Nii Lartey', 'Fiifi Annan', 'Ibrahim Issah'], autopilot: true },
    ],
    priceFactor: 1.25,
  },
  {
    name: 'Kings Cut Studio', slug: 'kings-cut', owner: 'Kofi Owusu', phone: '0559300400', city: 'Kumasi', planId: 'plan_starter', ageDays: 9, tagline: 'Kumasi’s finest', color: '#7c3aed',
    sub: { status: 'trial', trialEndsAt: T + 5 * DAY, periodEnd: T + 5 * DAY },
    locs: [{ name: 'Adum', slug: 'adum', address: 'Prempeh II Street', barbers: ['Kwabena Osei', 'Prince Appiah'], autopilot: true }],
  },
  {
    name: 'Sharp Edges Grooming', slug: 'sharp-edges', owner: 'Emmanuel Tetteh', phone: '0209876543', city: 'Tema', planId: 'plan_starter', ageDays: 95, tagline: 'Clean lines, every time', color: '#b45309',
    sub: { status: 'past_due', periodEnd: T - DAY, graceUntil: T + 2 * DAY, autoRenew: true, momo: { network: 'Telecel', phone: '0209876543' }, renewAttempts: 1 },
    locs: [{ name: 'Community 11', slug: 'comm-11', address: 'Community 11, near Lebanon House', barbers: ['Samuel Addo', 'Derrick Amoah'] }],
  },
  {
    name: 'Royal Touch Barbers', slug: 'royal-touch', owner: 'Abdul Alhassan', phone: '0241234987', city: 'Accra', planId: 'plan_starter', ageDays: 70, tagline: 'Fit for royalty', color: '#be123c',
    sub: { status: 'expired', periodEnd: T - 6 * DAY, autoRenew: false, momo: { network: 'MTN', phone: '0241234987' } },
    locs: [{ name: 'Madina', slug: 'madina', address: 'Madina Zongo Junction', barbers: ['Fuseini Issah', 'Joel Danso'] }],
  },
  {
    name: "Gentlemen's Den", slug: 'gents-den', owner: 'Richmond Sarpong', phone: '0277555123', city: 'Takoradi', planId: 'plan_business', ageDays: 130, tagline: 'Western Region’s premium grooming', color: '#1d4ed8',
    sub: { status: 'active', periodEnd: T + 20 * DAY, autoRenew: true, momo: { network: 'AT', phone: '0277555123' } },
    locs: [
      { name: 'Market Circle', slug: 'market-circle', address: 'Market Circle, Takoradi', barbers: ['Isaac Yeboah', 'Bernard Ansah', 'Godwin Frimpong'], autopilot: true },
      { name: 'Anaji', slug: 'anaji', address: 'Anaji Estate', barbers: ['Felix Bonsu', 'Michael Adjei'] },
      { name: 'Sekondi', slug: 'sekondi', address: 'Sekondi Main Street', barbers: ['Daniel Nkrumah'] },
    ],
  },
  {
    name: 'Blessed Hands Barbershop', slug: 'blessed-hands', owner: 'Joseph Antwi', phone: '0548765432', city: 'Kasoa', planId: 'plan_starter', ageDays: 45, tagline: '', color: '#475569',
    sub: { status: 'active', periodEnd: T + 9 * DAY, autoRenew: false, momo: { network: 'MTN', phone: '0548765432' } },
    suspended: 'Multiple customer complaints of fake queue entries; payment chargeback under review',
    locs: [{ name: 'Kasoa Old Market', slug: 'kasoa', address: 'Old Market Road', barbers: ['Edem Mawuli'] }],
  },
  {
    name: 'Fresh Fade Hub', slug: 'fresh-fade', owner: 'Elikem Darko', phone: '0501239876', city: 'Cape Coast', planId: 'plan_starter', ageDays: 1, tagline: '', color: '#0f766e',
    sub: { status: 'trial', trialEndsAt: T + 13 * DAY, periodEnd: T + 13 * DAY },
    locs: [{ name: 'Kotokuraba', slug: 'kotokuraba', address: 'Kotokuraba Market', barbers: [] }],
  },
  {
    name: 'Classic Kutz', slug: 'classic-kutz', owner: 'Mohammed Fuseini', phone: '0262223344', city: 'Tamale', planId: 'plan_starter', ageDays: 75, tagline: 'Northern classic', color: '#15803d',
    sub: { status: 'active', periodEnd: T + 2 * DAY, autoRenew: true, momo: { network: 'AT', phone: '0262223344' }, customPrice: 79 },
    locs: [{ name: 'Central', slug: 'central', address: 'Central Market, Tamale', barbers: ['Abdul Yakubu', 'Issah Mahama'], autopilot: true }],
    priceFactor: 0.7,
  },
  {
    name: 'Bliss Unisex Salon', slug: 'bliss-salon', owner: 'Akosua Agyeman', phone: '0245566778', city: 'Accra', planId: 'plan_pro_annual', ageDays: 110, tagline: 'Hair, nails & grooming', color: '#c026d3',
    sub: { status: 'active', periodEnd: T + 285 * DAY, autoRenew: false, momo: { network: 'MTN', phone: '0245566778' } },
    locs: [{ name: 'Spintex', slug: 'spintex', address: 'Spintex Road, Coca-Cola roundabout', barbers: ['Efua Mensah', 'Abena Ofori', 'Sena Amponsah'] }],
  },
];

function baseState(): SimState {
  return {
    version: 1, schema: SCHEMA,
    clock: { simTime: T, anchorReal: Date.now(), speed: 5, running: true, processedTo: T },
    settings: {
      brandName: 'SkipTheWait', tagline: 'Join the queue from anywhere', primaryColor: '#0f766e', supportPhone: '0302000111', supportWhatsapp: '0558000111',
      currency: 'GHS', defaultTrialDays: 14, graceDays: 3, reminderDays: 3, signupsOpen: true, maintenance: { enabled: false, message: 'We are upgrading SkipTheWait. Back in about 30 minutes.' },
    },
    sim: { failureRates: { push: 0.04, whatsapp: 0.01, sms: 0.02 }, outages: { push: false, whatsapp: false, sms: false }, renewalSuccessRate: 0.85, noShowRate: 0.07, lateRate: 0.15, waOptInRate: 0.55 },
    admins: [
      { id: 'adm_owner', name: 'Platform Owner', email: 'owner@skipthewait.app', role: 'platform_owner' },
      { id: 'adm_support', name: 'Esi (Support)', email: 'esi@skipthewait.app', role: 'support_agent' },
    ],
    plans: PLANS(T - 200 * DAY),
    coupons: [
      { code: 'LAUNCH50', pct: 50, cycles: 3, maxUses: 100, uses: 14, expiresAt: T + 60 * DAY, active: true, note: 'Launch promo' },
      { code: 'BARBERFEST', pct: 20, cycles: 1, maxUses: 50, uses: 3, expiresAt: T + 20 * DAY, active: true, note: 'Barber Fest booth' },
      { code: 'PARTNER100', pct: 100, cycles: 1, maxUses: 5, uses: 1, expiresAt: T + 120 * DAY, active: true, note: 'Partner / ambassador shops' },
    ],
    businesses: [], locations: [], services: [], staff: [], barbers: {}, tickets: [], devices: [], notifications: [], wa: [], waWindows: {}, payments: [],
    supportTickets: [], supportSessions: [], audit: [], events: [], announcements: [], incidents: [], dailyStats: [], undo: {}, strikes: {}, scenario: 'default',
  };
}

function mkPayment(b: Business, planId: string, amount: number, at: number, network: Network, phone: string, kind: Payment['kind'], status: Payment['status'] = 'success', reason?: string): Payment {
  return { id: uid('pay'), businessId: b.id, planId, amount, discount: 0, network, phone, status, failureReason: reason, kind, createdAt: at, resolvedAt: at + 2 * MIN, reference: 'STW-' + Math.random().toString(36).slice(2, 8).toUpperCase(), auto: kind === 'renewal' };
}

export function createSeed(): SimState {
  const s = baseState();
  const n = T;
  const key = dayKey(n);

  for (const sp of SPECS) {
    const plan = s.plans.find((p) => p.id === sp.planId)!;
    const created = n - sp.ageDays * DAY - randInt(1, 10) * HOUR;
    const b: Business = {
      id: 'biz_' + sp.slug, name: sp.name, slug: sp.slug, ownerName: sp.owner, ownerPhone: sp.phone, email: sp.slug.replace(/-/g, '') + '@gmail.com', city: sp.city,
      createdAt: created, status: sp.suspended ? 'suspended' : 'active', suspension: sp.suspended ? { at: n - 2 * DAY, reason: sp.suspended, by: 'Platform Owner' } : undefined,
      subscription: { planId: sp.planId, startedAt: created, autoRenew: false, renewAttempts: 0, reminders: [], periodEnd: n, ...sp.sub, trialEndsAt: sp.sub.trialEndsAt ?? created + 14 * DAY },
      smsUsed: randInt(0, 60), brandColor: sp.color, tagline: sp.tagline, notes: [], source: 'seed',
    };
    s.businesses.push(b);

    // Payment history
    const sub = b.subscription;
    if (sub.momo && sub.status !== 'trial') {
      const price = sub.customPrice ?? plan.price;
      let at = sub.periodEnd - plan.billingDays * DAY;
      const hist: Payment[] = [];
      while (at > created + 13 * DAY) {
        hist.push(mkPayment(b, plan.id, price, at, sub.momo.network, sub.momo.phone, 'renewal'));
        at -= plan.billingDays * DAY;
      }
      if (hist.length) hist[hist.length - 1].kind = 'new';
      else hist.push(mkPayment(b, plan.id, price, created + 14 * DAY, sub.momo.network, sub.momo.phone, 'new'));
      if (sp.slug === 'sharp-edges') hist.unshift(mkPayment(b, plan.id, price, n - DAY + 5 * MIN, sub.momo.network, sub.momo.phone, 'renewal', 'failed', 'Insufficient wallet balance'));
      if (sp.slug === 'royal-touch') hist.unshift(mkPayment(b, plan.id, price, n - 6 * DAY, sub.momo.network, sub.momo.phone, 'renewal', 'failed', 'Prompt timed out (no PIN entered)'));
      if (sp.slug === 'gents-den') hist.push(mkPayment(b, plan.id, price, created + 13 * DAY, 'MTN', '0244999888', 'new', 'failed', 'Wrong PIN entered 3 times'));
      s.payments.push(...hist);
    }

    // Services with business-specific pricing
    const pf = sp.priceFactor ?? 1;
    const svcList = sp.slug === 'bliss-salon'
      ? [{ name: 'Wash & set', durationMin: 45, price: 80 }, { name: 'Braids (short)', durationMin: 120, price: 250 }, { name: 'Manicure', durationMin: 35, price: 60 }, { name: 'Gents haircut', durationMin: 30, price: 50 }]
      : DEFAULT_SERVICES;
    for (const sv of svcList) s.services.push({ id: uid('svc'), businessId: b.id, name: sv.name, durationMin: sv.durationMin, price: Math.round((sv.price * pf) / 5) * 5, active: true });

    // Owner staff record
    s.staff.push({ id: 'st_owner_' + sp.slug, businessId: b.id, name: sp.owner, phone: sp.phone, role: 'owner', status: 'active', locationIds: [], shifts: [], extraShifts: [], absences: [], speed: 1, learned: 1, served: 0, createdAt: created });

    sp.locs.forEach((ls, li) => {
      const l: Location = {
        id: 'loc_' + sp.slug + '_' + ls.slug, businessId: b.id, name: ls.name, slug: ls.slug, address: ls.address, city: sp.city, hours: hours(),
        policy: { ...DEFAULT_POLICY, reservationsEnabled: plan.features.bookings }, status: 'active', paused: false, closure: null, outage: false, outbox: [],
        counter: { date: key, n: 0, r: randInt(20, 80) }, autopilot: { customers: !!ls.autopilot && !sp.suspended, barbers: !!ls.autopilot && !sp.suspended, intensity: 1 }, createdAt: created + li * 20 * DAY,
      };
      s.locations.push(l);
      if (li === 0) s.staff[s.staff.length - 1 - 0].locationIds = [l.id];
      ls.barbers.forEach((name, bi) => {
        const days = bi % 3 === 2 ? [0, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6];
        const early = bi % 2 === 0;
        const st: Staff = {
          id: `st_${sp.slug}_${ls.slug}_${bi}`, businessId: b.id, name, phone: randomPhone(), role: 'barber', status: 'active', locationIds: [l.id],
          shifts: shifts(days, early ? '08:00' : '11:00', early ? '17:00' : '20:00').map((x) => (x.day === 0 ? { ...x, start: '13:00', end: '19:00' } : x.day === 6 ? { ...x, start: early ? '07:30' : '10:00', end: early ? '17:00' : '21:00' } : x)),
          extraShifts: [], absences: [], speed: [0.95, 1.1, 0.9, 1.2, 1.0][bi % 5], learned: [0.97, 1.08, 0.92, 1.15, 1][bi % 5], served: randInt(150, 900), createdAt: created + bi * 3 * DAY,
        };
        s.staff.push(st);
      });
      if (sp.slug === 'fadez' && li === 0) {
        s.staff.push({ id: 'st_fadez_invite', businessId: b.id, name: 'Kwasi Darko', phone: '0247778899', role: 'barber', status: 'invited', locationIds: [l.id], shifts: shifts([1, 2, 3, 4, 5, 6], '10:00', '19:00'), extraShifts: [], absences: [], speed: 1, learned: 1, served: 0, inviteCode: '482913', createdAt: n - DAY });
      }

      // Historical daily stats (35 days)
      const barbersN = Math.max(1, ls.barbers.length);
      const endDay = sp.sub.status === 'expired' ? Math.round((sp.sub.periodEnd! - n) / DAY) : sp.suspended ? -2 : 0;
      for (let d = -35; d < endDay; d++) {
        const ms = n + d * DAY;
        if (ms < l.createdAt) continue;
        const wd = new Date(ms).getUTCDay();
        const factor = [0.7, 0.8, 0.8, 0.85, 0.95, 1.15, 1.4][wd] * (sp.slug === 'fadez' ? 1.15 : 1);
        const served = Math.round(barbersN * 9 * factor * (0.85 + Math.random() * 0.3));
        const avgPrice = 45 * pf;
        s.dailyStats.push({
          date: dayKey(ms), businessId: b.id, locationId: l.id, served, noShows: Math.round(served * (0.04 + Math.random() * 0.05)), cancelled: Math.round(served * 0.06),
          waitTotal: served * (8 + Math.random() * 14), revenue: Math.round(served * avgPrice), remote: Math.round(served * 0.52), walkin: Math.round(served * 0.38), reservations: Math.round(served * 0.1),
          notifications: Math.round(served * 2.6),
        });
      }
    });
  }

  // Today's live operations at Fadez Osu & East Legon
  const osu = s.locations.find((l) => l.id === 'loc_fadez_osu')!;
  const legon = s.locations.find((l) => l.id === 'loc_fadez_east-legon')!;
  seedToday(s, osu, 9, 7);
  seedToday(s, legon, 5, 6);

  // Clock in barbers whose shift has started (Saturday)
  for (const st of s.staff) {
    if (st.role !== 'barber' || st.status !== 'active') continue;
    const l = s.locations.find((x) => x.id === st.locationIds[0]);
    const b = s.businesses.find((x) => x.id === st.businessId)!;
    if (!l || b.status === 'suspended' || !['active', 'trial', 'past_due'].includes(b.subscription.status)) continue;
    const sh = st.shifts.find((x) => x.day === 6);
    if (!sh) continue;
    const [h, m] = sh.start.split(':').map(Number);
    if (Date.UTC(2026, 10, 28, h, m) <= n) s.barbers[st.id] = { staffId: st.id, locationId: l.id, status: 'available', ticketId: null, breakUntil: null, since: n - 60 * MIN };
  }
  assignLive(s, osu);
  assignLive(s, legon);

  // Demo devices for the person exploring the customer view
  s.devices.push({ id: 'dev_android', label: 'My Android (Chrome)', platform: 'android', push: 'default', installed: false, createdAt: n });
  s.devices.push({ id: 'dev_iphone', label: 'My iPhone (Safari)', platform: 'iphone', push: 'default', installed: false, createdAt: n });
  s.strikes['0241112222'] = [n - 5 * DAY, n - 2 * DAY];

  // Future bookings
  for (const l of [osu, legon]) {
    for (let i = 0; i < 14; i++) {
      try {
        generateReservation(s, l, addDays(key, randInt(1, 7)));
      } catch { /* full */ }
    }
  }
  const den = s.locations.find((l) => l.id === 'loc_gents-den_market-circle')!;
  for (let i = 0; i < 6; i++) try { generateReservation(s, den, addDays(key, randInt(1, 5))); } catch { /* full */ }

  // Support, announcements, incidents, audit
  s.supportTickets.push(
    { id: uid('sup'), businessId: 'biz_sharp-edges', subject: 'MoMo renewal failed but I have money', category: 'Billing', status: 'open', priority: 'high', createdAt: n - 20 * HOUR, updatedAt: n - 20 * HOUR, messages: [{ at: n - 20 * HOUR, from: 'owner', name: 'Emmanuel Tetteh', text: 'My Telecel wallet had money but renewal failed. Please check, customers are complaining.' }] },
    { id: uid('sup'), businessId: 'biz_kings-cut', subject: 'How do I add my new barber?', category: 'How-to', status: 'pending', priority: 'normal', createdAt: n - 2 * DAY, updatedAt: n - 1 * DAY, messages: [{ at: n - 2 * DAY, from: 'owner', name: 'Kofi Owusu', text: 'I hired someone new, where do I add him?' }, { at: n - DAY, from: 'admin', name: 'Esi (Support)', text: 'Go to Staff → Invite barber. He will get a 6-digit code by SMS.' }] },
    { id: uid('sup'), businessId: 'biz_gents-den', subject: 'TV display froze', category: 'Technical', status: 'resolved', priority: 'normal', createdAt: n - 6 * DAY, updatedAt: n - 5 * DAY, messages: [{ at: n - 6 * DAY, from: 'owner', name: 'Richmond Sarpong', text: 'TV display stopped updating at Anaji.' }, { at: n - 5 * DAY, from: 'admin', name: 'Platform Owner', text: 'The smart TV browser had slept. We added auto-reconnect. Please refresh.' }] },
  );
  s.announcements.push(
    { id: uid('an'), title: 'New: TV queue display', body: 'Pro and Business plans can now show a live "Now serving" screen on any smart TV. Find it under Links & QR.', audience: 'owners', severity: 'info', active: true, createdAt: n - 3 * DAY, by: 'Platform Owner' },
    { id: uid('an'), title: 'December promo', body: 'Use code BARBERFEST for 20% off your next month.', audience: 'owners', severity: 'info', active: false, createdAt: n - 10 * DAY, by: 'Platform Owner' },
  );
  s.incidents.push({ id: uid('inc'), at: n - 4 * DAY, service: 'WhatsApp Cloud API', text: 'Elevated delivery latency (Meta status page)', severity: 'minor', resolvedAt: n - 4 * DAY + 50 * MIN });
  s.audit.push(
    { id: uid('au'), at: n - 2 * DAY, actor: 'Platform Owner', role: 'platform_owner', action: 'business.suspend', businessId: 'biz_blessed-hands', target: 'Blessed Hands Barbershop', detail: SPECS[5].suspended },
    { id: uid('au'), at: n - DAY, actor: 'Esi (Support)', role: 'support_agent', action: 'support.reply', businessId: 'biz_kings-cut', target: 'How do I add my new barber?', detail: 'pending' },
  );
  s.events.unshift({ id: uid('ev'), at: n, kind: 'system', level: 'info', text: 'Simulation started — Saturday morning in Accra.' });
  s.audit.sort((a, b) => b.at - a.at);
  return s;
}

function mkTicket(s: SimState, l: Location, p: Partial<Ticket> & { type: Ticket['type']; status: Ticket['status'] }): Ticket {
  const svc = s.services.filter((x) => x.businessId === l.businessId);
  const chosen = p.serviceIds ? svc.filter((x) => p.serviceIds!.includes(x.id)) : [pick(svc.slice(0, 4))];
  const party = p.partySize ?? 1;
  l.counter.n++;
  const code = p.type === 'reservation' ? 'R-' + String(++l.counter.r).padStart(3, '0') : (p.type === 'walkin' ? 'W-' : 'A-') + String(l.counter.n).padStart(3, '0');
  const created = p.createdAt ?? T - 30 * MIN;
  return {
    id: uid('t'), code, businessId: l.businessId, locationId: l.id, date: dayKey(T), name: randomName(), phone: randomPhone(), partySize: party,
    serviceIds: chosen.map((x) => x.id), expectedMin: chosen.reduce((a, b) => a + b.durationMin, 0) * party, price: chosen.reduce((a, b) => a + b.price, 0) * party,
    createdAt: created, sortKey: created, rev: 1, arrived: false, leadMinutes: 20, channels: { push: Math.random() < 0.5, whatsapp: true, sms: false },
    requeues: 0, voluntaryMoves: 0, notified: {}, flags: [], history: [{ at: created, text: p.type === 'walkin' ? 'Joined at the shop' : 'Joined remotely' }], ...p,
  } as Ticket;
}

function seedToday(s: SimState, l: Location, waiting: number, done: number) {
  const open = Date.UTC(2026, 10, 28, 7, 30);
  for (let i = 0; i < done; i++) {
    const created = open + i * 18 * MIN;
    const t = mkTicket(s, l, { type: i % 3 === 0 ? 'walkin' : 'remote', status: 'done', createdAt: created });
    t.arrived = true;
    t.arrivedAt = created + (t.type === 'walkin' ? 0 : 15 * MIN);
    t.startedAt = t.arrivedAt + randInt(5, 20) * MIN;
    t.completedAt = t.startedAt + t.expectedMin * MIN;
    t.actualMin = t.expectedMin;
    s.tickets.push(t);
  }
  for (let i = 0; i < waiting; i++) {
    const created = T - (waiting - i) * 6 * MIN;
    const type = i % 3 === 1 ? 'walkin' : 'remote';
    const t = mkTicket(s, l, { type, status: 'waiting', createdAt: created });
    if (type === 'walkin' || i < 2) {
      t.arrived = true;
      t.arrivedAt = created + (type === 'walkin' ? 0 : 10 * MIN);
    } else {
      t.sim = { travelMin: randInt(8, 25), noShow: i === waiting - 2, lateBy: i === 3 ? 15 : 0 };
      t.channels.whatsapp = Math.random() < 0.6;
      if (t.channels.whatsapp) s.waWindows[t.phone!] = T + 20 * HOUR;
    }
    if (i === 4) t.partySize = 2;
    s.tickets.push(t);
  }
  // Two same-day reservations: one early arrival (11:00), one not yet here (11:30)
  const svc = s.services.find((x) => x.businessId === l.businessId)!;
  const r1 = mkTicket(s, l, { type: 'reservation', status: 'waiting', serviceIds: [svc.id], scheduledStart: Date.UTC(2026, 10, 28, 11, 0), protected: true, createdAt: T - 2 * DAY });
  r1.sortKey = r1.scheduledStart!;
  r1.arrived = true;
  r1.arrivedAt = T - 5 * MIN;
  const r2 = mkTicket(s, l, { type: 'reservation', status: 'waiting', serviceIds: [svc.id], scheduledStart: Date.UTC(2026, 10, 28, 11, 30), protected: true, createdAt: T - DAY });
  r2.sortKey = r2.scheduledStart!;
  r2.sim = { travelMin: 15, noShow: false, lateBy: 4 };
  s.waWindows[r2.phone!] = T + 10 * HOUR;
  s.tickets.push(r1, r2);
}

function assignLive(s: SimState, l: Location) {
  const live = Object.values(s.barbers).filter((b) => b.locationId === l.id);
  const queue = s.tickets.filter((t) => t.locationId === l.id && t.status === 'waiting' && t.arrived && t.type !== 'reservation').sort((a, b) => a.sortKey - b.sortKey);
  live.forEach((b, i) => {
    if (i === live.length - 1 && live.length > 2) {
      b.status = 'break';
      b.breakUntil = T + 15 * MIN;
      return;
    }
    const t = queue.shift();
    if (!t) return;
    const st = s.staff.find((x) => x.id === b.staffId)!;
    t.status = 'serving';
    t.barberId = st.id;
    t.calledAt = T - (10 + i * 7) * MIN;
    t.startedAt = t.calledAt + MIN;
    t.history.push({ at: t.startedAt, text: `Service started by ${st.name}` });
    b.status = 'serving';
    b.ticketId = t.id;
    b.since = t.startedAt;
    b.plannedEnd = t.startedAt + Math.round(t.expectedMin * st.speed) * MIN;
  });
}

import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { CalendarDays, Clock, MapPin, Minus, Plus, Users } from 'lucide-react';
import toast from 'react-hot-toast';
import { customerApi } from '../../api';
import { useNow, useSim } from '../../engine/store';
import { SimError } from '../../engine/types';
import type { Location, SimState } from '../../engine/types';
import { blockedReason, planOf } from '../../engine/ctx';
import { estimateNewJoin, hoursFor, isClosedToday, isOpenNow, reservationSlots, todayHours, waitingToday } from '../../engine/queue';
import { MIN, addDays, dayKey, fmtDate, fmtTime, inMins, keyToMs, money } from '../../engine/util';
import { useSession } from '../../store/session';
import { Announcements } from '../../components/layout/Banners';
import { DeviceBar, PhoneNotifier, PushPrompt, useCustomerRole } from '../../components/customer/Phone';
import { Badge, Field, Tabs, cx } from '../../components/ui/ui';

export function CustomerFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-[calc(100vh-3rem)] bg-slate-100">
      <div className="mx-auto min-h-[calc(100vh-3rem)] max-w-md bg-slate-50 shadow-sm">
        <DeviceBar />
        <Announcements audience="customers" />
        <PhoneNotifier />
        {children}
      </div>
    </div>
  );
}

export function locStatus(s: SimState, l: Location, now: number) {
  const open = isOpenNow(l, now);
  const waiting = waitingToday(s, l.id, now).length;
  const est = open ? estimateNewJoin(s, l, now, 30) : null;
  const h = todayHours(l, now);
  return { open, waiting, est, h, closedToday: isClosedToday(l, now) };
}

export function ShopPage() {
  const { slug } = useParams();
  useCustomerRole();
  const s = useSim();
  const now = useNow();
  const b = s.businesses.find((x) => x.slug === slug);
  if (!b) return <CustomerFrame><div className="p-6 text-center text-sm text-slate-500">Shop not found.</div></CustomerFrame>;
  const blocked = blockedReason(s, b);
  const locs = s.locations.filter((l) => l.businessId === b.id && l.status === 'active');
  return (
    <CustomerFrame>
      <div className="px-4 py-5 text-white" style={{ background: b.brandColor }}>
        <div className="text-xl font-semibold">{b.name}</div>
        {b.tagline && <div className="text-sm opacity-90">{b.tagline}</div>}
        <div className="mt-1 text-xs opacity-80">Powered by {s.settings.brandName}</div>
      </div>
      {blocked ? (
        <div className="m-4 rounded-lg bg-amber-50 p-4 text-sm text-amber-900">{blocked}<div className="mt-1 text-xs">You can still walk in to the shop.</div></div>
      ) : (
        <div className="space-y-3 p-4">
          <div className="text-sm font-medium text-slate-600">Choose a location</div>
          {locs.map((l) => {
            const st = locStatus(s, l, now);
            return (
              <Link key={l.id} to={`/s/${b.slug}/${l.slug}`} className="card block p-4 hover:ring-2 hover:ring-brand-500">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold">{l.name}</div>
                    <div className="flex items-center gap-1 text-xs text-slate-500"><MapPin size={12} />{l.address}</div>
                  </div>
                  <Badge tone={st.closedToday ? 'red' : st.open ? 'green' : 'slate'}>{st.closedToday ? 'Closed today' : st.open ? 'Open' : 'Closed'}</Badge>
                </div>
                {st.open && (
                  <div className="mt-3 flex gap-4 text-sm">
                    <span className="flex items-center gap-1"><Users size={14} className="text-slate-400" />{st.waiting} waiting</span>
                    <span className="flex items-center gap-1"><Clock size={14} className="text-slate-400" />{st.est?.start ? `~${inMins(st.est.start, now)} min wait` : 'Full today'}</span>
                  </div>
                )}
                {!st.open && st.h && now < st.h.open && <div className="mt-2 text-xs text-slate-500">Opens {fmtTime(st.h.open)}</div>}
              </Link>
            );
          })}
        </div>
      )}
    </CustomerFrame>
  );
}

export function LocationPage() {
  const { slug, locSlug } = useParams();
  const device = useCustomerRole();
  const s = useSim();
  const now = useNow();
  const nav = useNavigate();
  const session = useSession();
  const b = s.businesses.find((x) => x.slug === slug);
  const l = s.locations.find((x) => x.businessId === b?.id && x.slug === locSlug);
  const [tab, setTab] = useState<'join' | 'book'>('join');
  const [mode, setMode] = useState<'remote' | 'onsite'>('remote');
  const [svc, setSvc] = useState<string[]>([]);
  const [party, setParty] = useState(1);
  const [name, setName] = useState(device?.name ?? '');
  const [phone, setPhone] = useState(device?.phone ?? '');
  const [lead, setLead] = useState(20);
  const [pushOpen, setPushOpen] = useState(false);
  const [date, setDate] = useState(addDays(dayKey(now), 1));
  const [slot, setSlot] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const services = s.services.filter((x) => x.businessId === b?.id && x.active);
  const expected = services.filter((x) => svc.includes(x.id)).reduce((a, x) => a + x.durationMin, 0) * party || 30;
  const price = services.filter((x) => svc.includes(x.id)).reduce((a, x) => a + x.price, 0) * party;
  const slots = useMemo(() => (l && tab === 'book' ? reservationSlots(s, l, date, expected, now) : []), [s, l, date, expected, tab, Math.floor(now / (5 * MIN))]);

  if (!b || !l) return <CustomerFrame><div className="p-6 text-center text-sm text-slate-500">Location not found.</div></CustomerFrame>;
  const plan = planOf(s, b);
  const blocked = blockedReason(s, b);
  const st = locStatus(s, l, now);
  const days = Array.from({ length: Math.min(plan.limits.bookingDaysAhead, 14) }, (_, i) => addDays(dayKey(now), i + 1));
  const myActive = s.tickets.find((t) => t.locationId === l.id && t.deviceId === session.deviceId && ['waiting', 'called', 'serving', 'pending_confirmation', 'scheduled'].includes(t.status));

  const submit = async () => {
    if (!device) return;
    setBusy(true);
    try {
      const t = tab === 'join'
        ? await customerApi.join({ locationId: l.id, mode, name, phone: phone || undefined, partySize: party, serviceIds: svc, leadMinutes: lead, deviceId: device.id, wantPush: true })
        : await customerApi.book({ locationId: l.id, name, phone, partySize: party, serviceIds: svc, date, start: slot ?? 0, deviceId: device.id, wantPush: true });
      if (!device.name || !device.phone) void customerApi.updateDevice(device.id, { label: device.label });
      toast.success(tab === 'join' ? `You're in! Ticket ${t.code}` : `Booking ${t.code} held — please confirm`);
      nav(`/t/${t.id}`);
    } catch (e) {
      const data = (e as SimError).data;
      toast.error((e as Error).message);
      if (data?.ticketId) nav(`/t/${data.ticketId}`);
    } finally {
      setBusy(false);
    }
  };

  const canPush = device && device.push === 'granted' && (device.platform === 'android' || device.installed);

  return (
    <CustomerFrame>
      <div className="px-4 py-4 text-white" style={{ background: b.brandColor }}>
        <Link to={`/s/${b.slug}`} className="text-xs opacity-80">← {b.name}</Link>
        <div className="text-lg font-semibold">{l.name}</div>
        <div className="text-xs opacity-80">{l.address}</div>
      </div>
      {blocked ? (
        <div className="m-4 rounded-lg bg-amber-50 p-4 text-sm text-amber-900">{blocked}</div>
      ) : (
        <div className="space-y-4 p-4">
          {myActive && (
            <Link to={`/t/${myActive.id}`} className="block rounded-lg bg-brand-600 p-3 text-sm text-white">You have ticket <b>{myActive.code}</b> here → view live status</Link>
          )}
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="card p-2"><div className="text-lg font-semibold">{st.waiting}</div><div className="text-[11px] text-slate-500">waiting</div></div>
            <div className="card p-2"><div className="text-lg font-semibold">{st.est?.start ? `${inMins(st.est.start, now)}m` : '—'}</div><div className="text-[11px] text-slate-500">est. wait</div></div>
            <div className="card p-2"><div className="text-lg font-semibold">{st.closedToday ? 'Closed' : st.open ? 'Open' : 'Closed'}</div><div className="text-[11px] text-slate-500">{st.h ? `${fmtTime(st.h.open)}–${fmtTime(st.h.close)}` : 'today'}</div></div>
          </div>
          {st.closedToday && <div className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">Closed today: {l.closure?.reason}. You can still book another day.</div>}
          {l.paused && st.open && <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Remote joining is paused right now — you can still join at the shop.</div>}

          <Tabs tabs={[{ id: 'join', label: 'Join today’s queue' }, ...(plan.features.bookings && l.policy.reservationsEnabled ? [{ id: 'book' as const, label: 'Book a later time' }] : [])]} value={tab} onChange={setTab} />

          {tab === 'join' && (
            <div className="grid grid-cols-2 gap-2">
              {(['remote', 'onsite'] as const).map((m) => (
                <button key={m} onClick={() => setMode(m)} className={cx('rounded-lg border p-2 text-left text-sm', mode === m ? 'border-brand-600 bg-brand-50' : 'border-slate-200 bg-white')}>
                  <div className="font-medium">{m === 'remote' ? 'From home / on the way' : "I'm at the shop"}</div>
                  <div className="text-[11px] text-slate-500">{m === 'remote' ? "We'll tell you when to leave" : 'Scanned the QR at the counter'}</div>
                </button>
              ))}
            </div>
          )}

          <div className="card p-3">
            <div className="mb-2 text-sm font-medium">Services <span className="text-xs font-normal text-slate-400">(any available barber)</span></div>
            <div className="space-y-1.5">
              {services.map((x) => (
                <label key={x.id} className={cx('flex cursor-pointer items-center gap-2 rounded-lg border p-2 text-sm', svc.includes(x.id) ? 'border-brand-500 bg-brand-50' : 'border-slate-200')}>
                  <input type="checkbox" checked={svc.includes(x.id)} onChange={(e) => setSvc(e.target.checked ? [...svc, x.id] : svc.filter((y) => y !== x.id))} />
                  <span className="flex-1">{x.name}</span>
                  <span className="text-xs text-slate-500">{x.durationMin} min · {money(x.price)}</span>
                </label>
              ))}
            </div>
            <div className="mt-3 flex items-center justify-between text-sm">
              <span>People in your group</span>
              <span className="flex items-center gap-2">
                <button className="btn-secondary btn-sm" onClick={() => setParty(Math.max(1, party - 1))}><Minus size={12} /></button>
                <b className="w-4 text-center">{party}</b>
                <button className="btn-secondary btn-sm" onClick={() => setParty(Math.min(6, party + 1))}><Plus size={12} /></button>
              </span>
            </div>
            {svc.length > 0 && <div className="mt-2 text-xs text-slate-500">Total ≈ {expected} min · {money(price)} (pay at the shop)</div>}
          </div>

          {tab === 'book' && (
            <div className="card p-3">
              <div className="mb-2 flex items-center gap-1 text-sm font-medium"><CalendarDays size={14} />Date</div>
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                {days.map((d) => {
                  const avail = reservationSlots(s, l, d, expected, now).some((x) => x.available);
                  const closed = !hoursFor(l, d);
                  return (
                    <button key={d} onClick={() => { setDate(d); setSlot(null); }} className={cx('shrink-0 rounded-lg border px-2.5 py-1.5 text-center text-xs', date === d ? 'border-brand-600 bg-brand-50' : 'border-slate-200 bg-white', (!avail || closed) && 'opacity-50')}>
                      <div className="font-medium">{fmtDate(keyToMs(d)).split(',')[0]}</div>
                      <div className="text-[10px] text-slate-500">{closed ? 'Closed' : avail ? 'Available' : 'Full'}</div>
                    </button>
                  );
                })}
              </div>
              <div className="mb-1 mt-3 text-sm font-medium">Time window</div>
              {slots.length === 0 ? <div className="text-xs text-slate-500">No bookable times this day.</div> : (
                <div className="grid grid-cols-4 gap-1.5">
                  {slots.map((x) => (
                    <button key={x.start} disabled={!x.available} onClick={() => setSlot(x.start)} className={cx('rounded-lg border py-1.5 text-xs', slot === x.start ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-200 bg-white', !x.available && 'cursor-not-allowed line-through opacity-40')}>
                      {x.label}
                    </button>
                  ))}
                </div>
              )}
              <p className="mt-2 text-[11px] text-slate-500">Only part of each barber's time can be booked, so walk-ins are never shut out. Arrive on time — {l.policy.reservationLateToleranceMin}+ min late releases your priority.</p>
            </div>
          )}

          <div className="card space-y-3 p-3">
            <Field label="Your name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
            <Field label={`Phone ${tab === 'join' && mode === 'onsite' ? '(optional)' : ''}`} hint="For WhatsApp updates. No account needed."><input className="input" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0241234567" /></Field>
            {tab === 'join' && mode === 'remote' && (
              <Field label="Alert me when my turn is about…">
                <select className="input" value={lead} onChange={(e) => setLead(Number(e.target.value))}>
                  {[10, 15, 20, 30, 45].map((m) => <option key={m} value={m}>{m} minutes away (my travel time)</option>)}
                </select>
              </Field>
            )}
            <div className="flex items-center justify-between rounded-lg bg-slate-50 p-2 text-xs">
              <span>Push notifications: <b>{canPush ? 'on' : device?.push === 'denied' ? 'blocked' : device?.platform === 'iphone' && !device.installed ? 'needs Home Screen on iPhone' : 'off'}</b></span>
              {!canPush && device?.push !== 'denied' && <button className="btn-secondary btn-sm" onClick={() => setPushOpen(true)}>Enable</button>}
            </div>
            <button className="btn-primary btn-lg w-full" disabled={busy || !svc.length || (tab === 'book' && !slot) || (tab === 'join' && !st.open)} onClick={submit}>
              {tab === 'join' ? (st.open ? (mode === 'remote' ? 'Join queue remotely' : 'Get my ticket') : 'Shop is closed') : 'Hold this booking'}
            </button>
            {tab === 'join' && st.est?.start && <p className="text-center text-xs text-slate-500">About {st.est.ahead} ahead · estimated start {fmtTime(st.est.start)}</p>}
          </div>
        </div>
      )}
      {device && <PushPrompt open={pushOpen} onClose={() => setPushOpen(false)} deviceId={device.id} site={`${b.slug}.skipthewait.app`} />}
    </CustomerFrame>
  );
}

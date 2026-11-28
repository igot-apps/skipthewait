import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { CalendarDays, Clock, MapPin, Minus, Plus, Users } from 'lucide-react';
import toast from 'react-hot-toast';
import { ApiError, api } from '../../api/client';
import { useApi, useLive, useNow } from '../../lib/hooks';
import { addDays, dayKey, fmtDate, fmtTime, inMins, keyToMs, money } from '../../lib/util';
import { myTickets, rememberTicket, rememberedContact, saveContact } from '../../lib/tickets';
import { enablePush, needsInstallForPush, pushState } from '../../lib/push';
import { usePlatform } from '../../store/platform';
import { Announcements } from '../../components/layout/Banners';
import { Badge, Field, Tabs, cx } from '../../components/ui/ui';
import type { PublicLocation, Shop } from './types';

export function CustomerFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-slate-100">
      <div className="mx-auto min-h-dvh max-w-md bg-slate-50 shadow-sm">
        <Announcements audience="customers" />
        {children}
        <div className="px-4 py-6 text-center text-[11px] text-slate-400">
          <Link to="/me" className="text-brand-700">My tickets</Link> · Powered by {usePlatform.getState().settings.brandName}
        </div>
      </div>
    </div>
  );
}

const Msg = ({ children }: { children: React.ReactNode }) => <CustomerFrame><div className="p-6 text-center text-sm text-slate-500">{children}</div></CustomerFrame>;

function LocationCard({ shop, loc }: { shop: Shop; loc: Shop['locations'][number] }) {
  const { data: v, reload } = useApi<PublicLocation>(`/api/queue/locations/${loc.id}`);
  useLive(loc.id, reload);
  const now = useNow(v?.now);
  return (
    <Link to={`/s/${shop.slug}/${loc.slug}`} className="card block p-4 hover:ring-2 hover:ring-brand-500">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="font-semibold">{loc.name}</div>
          <div className="flex items-center gap-1 text-xs text-slate-500"><MapPin size={12} />{loc.address}</div>
        </div>
        {v && <Badge tone={v.location.closure ? 'red' : v.open ? 'green' : 'slate'}>{v.location.closure ? 'Closed today' : v.open ? 'Open' : 'Closed'}</Badge>}
      </div>
      {v?.open && (
        <div className="mt-3 flex gap-4 text-sm">
          <span className="flex items-center gap-1"><Users size={14} className="text-slate-400" />{v.waiting} waiting</span>
          <span className="flex items-center gap-1"><Clock size={14} className="text-slate-400" />{v.estimate?.start ? `~${inMins(v.estimate.start, now)} min wait` : 'Full today'}</span>
        </div>
      )}
      {v && !v.open && v.hoursToday && now < v.hoursToday.open && <div className="mt-2 text-xs text-slate-500">Opens {fmtTime(v.hoursToday.open)}</div>}
    </Link>
  );
}

export function ShopPage() {
  const { slug } = useParams();
  const { data: b, error } = useApi<Shop>(`/api/public/shops/${slug}`);
  if (error) return <Msg>{error}</Msg>;
  if (!b) return <Msg>Loading…</Msg>;
  return (
    <CustomerFrame>
      <div className="px-4 py-5 text-white" style={{ background: b.brandColor }}>
        <div className="text-xl font-semibold">{b.name}</div>
        {b.tagline && <div className="text-sm opacity-90">{b.tagline}</div>}
      </div>
      {b.unavailable ? (
        <div className="m-4 rounded-lg bg-amber-50 p-4 text-sm text-amber-900">{b.unavailable}<div className="mt-1 text-xs">You can still walk in to the shop.</div></div>
      ) : (
        <div className="space-y-3 p-4">
          <div className="text-sm font-medium text-slate-600">Choose a location</div>
          {b.locations.map((l) => <LocationCard key={l.id} shop={b} loc={l} />)}
          {!b.locations.length && <div className="text-sm text-slate-500">No locations are open for online queueing.</div>}
        </div>
      )}
    </CustomerFrame>
  );
}

interface Slot { start: number; label: string; available: boolean }

export function LocationPage() {
  const { slug, locSlug } = useParams();
  const nav = useNavigate();
  const shop = useApi<Shop>(`/api/public/shops/${slug}`);
  const { data: v, error, reload } = useApi<PublicLocation>(`/api/queue/shops/${slug}/${locSlug}`);
  useLive(v?.location.id, reload);
  const now = useNow(v?.now);
  const contact = rememberedContact();
  const [tab, setTab] = useState<'join' | 'book'>('join');
  const [mode, setMode] = useState<'remote' | 'onsite'>(new URLSearchParams(location.search).get('at') === 'shop' ? 'onsite' : 'remote');
  const [svc, setSvc] = useState<string[]>([]);
  const [party, setParty] = useState(1);
  const [name, setName] = useState(contact.name);
  const [phone, setPhone] = useState(contact.phone);
  const [lead, setLead] = useState(20);
  const [date, setDate] = useState(addDays(dayKey(Date.now()), 1));
  const [slots, setSlots] = useState<Slot[]>([]);
  const [slot, setSlot] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [push, setPush] = useState(pushState());

  const locId = v?.location.id;
  useEffect(() => {
    if (tab !== 'book' || !locId || !svc.length) { setSlots([]); return; }
    let live = true;
    api.get<{ slots: Slot[] }>(`/api/queue/locations/${locId}/slots?date=${date}&serviceIds=${svc.join(',')}&party=${party}`)
      .then((r) => live && setSlots(r.slots))
      .catch(() => live && setSlots([]));
    return () => { live = false; };
  }, [tab, locId, date, svc, party]);

  if (error) return <Msg>{error}</Msg>;
  if (!v) return <Msg>Loading…</Msg>;
  const b = shop.data;
  const l = v.location;
  const services = v.services;
  const expected = services.filter((x) => svc.includes(x.id)).reduce((a, x) => a + x.durationMin, 0) * party || 30;
  const price = services.filter((x) => svc.includes(x.id)).reduce((a, x) => a + x.price, 0) * party;
  const days = Array.from({ length: Math.min(v.business.bookingDaysAhead, 14) }, (_, i) => addDays(dayKey(now), i + 1));
  const mine = myTickets().find((t) => t.locationId === l.id && t.date >= dayKey(now));
  const canBook = v.business.features.bookings && v.policy.reservationsEnabled;

  const submit = async () => {
    setBusy(true);
    try {
      const body = { name, phone: phone || undefined, partySize: party, serviceIds: svc, wantPush: push === 'granted' };
      const r = tab === 'join'
        ? await api.post<{ accessToken: string; code: string }>(`/api/queue/locations/${l.id}/join`, { ...body, mode, leadMinutes: mode === 'remote' ? lead : undefined })
        : await api.post<{ accessToken: string; code: string }>(`/api/queue/locations/${l.id}/book`, { ...body, date, start: slot });
      saveContact({ name, phone });
      rememberTicket({ token: r.accessToken, code: r.code, locationId: l.id, shop: `${v.business.name} · ${l.name}`, date: tab === 'join' ? dayKey(now) : date, at: Date.now() });
      toast.success(tab === 'join' ? `You're in! Ticket ${r.code}` : `Booking ${r.code} held — please confirm`);
      nav(`/t/${r.accessToken}`, { state: { justCreated: true } }); // ticket page saves the ticket image once
    } catch (e) {
      toast.error((e as Error).message);
      const tok = (e as ApiError).data as { accessToken?: string } | undefined;
      if (tok?.accessToken) nav(`/t/${tok.accessToken}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <CustomerFrame>
      <div className="px-4 py-4 text-white" style={{ background: b?.brandColor ?? '#0f766e' }}>
        <Link to={`/s/${slug}`} className="text-xs opacity-80">← {v.business.name}</Link>
        <div className="text-lg font-semibold">{l.name}</div>
        {b && <div className="text-xs opacity-80">{b.locations.find((x) => x.id === l.id)?.address}</div>}
      </div>
      {v.unavailable ? (
        <div className="m-4 rounded-lg bg-amber-50 p-4 text-sm text-amber-900">{v.unavailable}</div>
      ) : (
        <div className="space-y-4 p-4">
          {mine && <Link to={`/t/${mine.token}`} className="block rounded-lg bg-brand-600 p-3 text-sm text-white">You have ticket <b>{mine.code}</b> here → view live status</Link>}
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="card p-2"><div className="text-lg font-semibold">{v.waiting}</div><div className="text-[11px] text-slate-500">waiting</div></div>
            <div className="card p-2"><div className="text-lg font-semibold">{v.estimate?.start ? `${inMins(v.estimate.start, now)}m` : '—'}</div><div className="text-[11px] text-slate-500">est. wait</div></div>
            <div className="card p-2"><div className="text-lg font-semibold">{v.open ? 'Open' : 'Closed'}</div><div className="text-[11px] text-slate-500">{v.hoursToday ? `${fmtTime(v.hoursToday.open)}–${fmtTime(v.hoursToday.close)}` : 'today'}</div></div>
          </div>
          {l.closure && <div className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">Closed today: {l.closure.reason}. You can still book another day.</div>}
          {l.paused && v.open && <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Remote joining is paused right now — you can still join at the shop.</div>}

          <Tabs tabs={[{ id: 'join', label: 'Join today’s queue' }, ...(canBook ? [{ id: 'book' as const, label: 'Book a later time' }] : [])]} value={tab} onChange={setTab} />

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
                  const h = l.hours[new Date(keyToMs(d)).getUTCDay()];
                  return (
                    <button key={d} onClick={() => { setDate(d); setSlot(null); }} className={cx('shrink-0 rounded-lg border px-2.5 py-1.5 text-center text-xs', date === d ? 'border-brand-600 bg-brand-50' : 'border-slate-200 bg-white', h?.closed && 'opacity-50')}>
                      <div className="font-medium">{fmtDate(keyToMs(d)).split(',')[0]}</div>
                      <div className="text-[10px] text-slate-500">{h?.closed ? 'Closed' : `${h?.open}–${h?.close}`}</div>
                    </button>
                  );
                })}
              </div>
              <div className="mb-1 mt-3 text-sm font-medium">Time window</div>
              {!svc.length ? <div className="text-xs text-slate-500">Choose a service first.</div> : slots.length === 0 ? <div className="text-xs text-slate-500">No bookable times this day.</div> : (
                <div className="grid grid-cols-4 gap-1.5">
                  {slots.map((x) => (
                    <button key={x.start} disabled={!x.available} onClick={() => setSlot(x.start)} className={cx('rounded-lg border py-1.5 text-xs', slot === x.start ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-200 bg-white', !x.available && 'cursor-not-allowed line-through opacity-40')}>
                      {x.label}
                    </button>
                  ))}
                </div>
              )}
              <p className="mt-2 text-[11px] text-slate-500">Only part of each barber's time can be booked, so walk-ins are never shut out. Arrive on time — {v.policy.reservationLateToleranceMin}+ min late releases your priority.</p>
            </div>
          )}

          <div className="card space-y-3 p-3">
            <Field label="Your name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></Field>
            <Field label={`Phone ${tab === 'join' && mode === 'onsite' ? '(optional)' : ''}`} hint="For WhatsApp/SMS updates. No account needed."><input className="input" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0241234567" autoComplete="tel" /></Field>
            {tab === 'join' && mode === 'remote' && (
              <Field label="Alert me when my turn is about…">
                <select className="input" value={lead} onChange={(e) => setLead(Number(e.target.value))}>
                  {[10, 15, 20, 30, 45].map((m) => <option key={m} value={m}>{m} minutes away (my travel time)</option>)}
                </select>
              </Field>
            )}
            {v.business.features.push && (
              <div className="flex items-center justify-between rounded-lg bg-slate-50 p-2 text-xs">
                <span>Push notifications: <b>{push === 'granted' ? 'on' : push === 'denied' ? 'blocked' : needsInstallForPush() ? 'needs Home Screen on iPhone' : push === 'unsupported' ? 'not supported' : 'off'}</b></span>
                {push === 'default' && <button className="btn-secondary btn-sm" onClick={async () => { const r = await enablePush(); toast(r.message); setPush(pushState()); }}>Enable</button>}
              </div>
            )}
            <button className="btn-primary btn-lg w-full" disabled={busy || !svc.length || !name.trim() || (tab === 'book' && !slot) || (tab === 'join' && !v.open)} onClick={submit}>
              {tab === 'join' ? (v.open ? (mode === 'remote' ? 'Join queue remotely' : 'Get my ticket') : 'Shop is closed') : 'Hold this booking'}
            </button>
            {tab === 'join' && v.estimate?.start && <p className="text-center text-xs text-slate-500">About {v.estimate.ahead} ahead · estimated start {fmtTime(v.estimate.start)}</p>}
          </div>
        </div>
      )}
    </CustomerFrame>
  );
}

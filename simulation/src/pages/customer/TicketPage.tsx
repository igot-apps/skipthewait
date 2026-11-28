import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertTriangle, Bell, CheckCircle2, Clock, MapPin, MessageCircle, Navigation, QrCode, WifiOff, XCircle } from 'lucide-react';
import { customerApi } from '../../api';
import { useNow, useSim } from '../../engine/store';
import { planOf } from '../../engine/ctx';
import { isOpenNow, project, reservationSlots } from '../../engine/queue';
import { MIN, addDays, dayKey, fmtDate, fmtTime, inMins, keyToMs, money } from '../../engine/util';
import { CustomerFrame } from './ShopPages';
import { PushPrompt, WhatsAppChat, useCustomerRole } from '../../components/customer/Phone';
import { Badge, Confirm, Modal, Progress, STATUS_TONE, act, cx, statusLabel } from '../../components/ui/ui';

export default function TicketPage() {
  const { ticketId } = useParams();
  const device = useCustomerRole();
  const s = useSim();
  const now = useNow();
  const t = s.tickets.find((x) => x.id === ticketId);
  const [wa, setWa] = useState(false);
  const [push, setPush] = useState(false);
  const [cancel, setCancel] = useState(false);
  const [resched, setResched] = useState(false);
  const [code, setCode] = useState('');
  const l = t && s.locations.find((x) => x.id === t.locationId);
  const b = t && s.businesses.find((x) => x.id === t.businessId);
  const proj = useMemo(() => (l && t?.status === 'waiting' ? project(s, l, s.clock.processedTo).get(t.id) : undefined), [s, l, t]);

  if (!t || !l || !b) return <CustomerFrame><div className="p-6 text-center text-sm text-slate-500">Ticket not found (tickets are archived 2 days after their date).</div></CustomerFrame>;
  const plan = planOf(s, b);
  const barber = s.staff.find((x) => x.id === t.barberId);
  const svcNames = s.services.filter((x) => t.serviceIds.includes(x.id)).map((x) => x.name).join(' + ');
  const updates = s.notifications.filter((n) => n.ticketId === t.id && n.channel === 'in_app').slice(0, 12);
  const active = ['waiting', 'called', 'serving', 'pending_confirmation', 'scheduled'].includes(t.status);
  const waMine = s.notifications.filter((n) => n.ticketId === t.id && n.channel === 'whatsapp');
  const waFailed = waMine.filter((n) => n.status === 'failed').length;
  const canPush = device && device.push === 'granted' && (device.platform === 'android' || device.installed) && t.deviceId === device.id;
  const waitMin = proj?.start ? inMins(proj.start, now) : null;
  const spread = waitMin !== null ? Math.max(3, Math.round(waitMin * 0.15)) : 0;
  const graceLeft = t.graceUntil ? Math.max(0, Math.ceil((t.graceUntil - now) / MIN)) : null;

  return (
    <CustomerFrame>
      <div className="px-4 py-4 text-white" style={{ background: b.brandColor }}>
        <Link to={`/s/${b.slug}/${l.slug}`} className="text-xs opacity-80">← {b.name} · {l.name}</Link>
        <div className="mt-2 flex items-end justify-between">
          <div>
            <div className="text-xs uppercase tracking-wider opacity-80">{t.type === 'reservation' ? 'Booking' : 'Ticket'}</div>
            <div className="text-5xl font-bold tracking-tight">{t.code}</div>
          </div>
          <Badge tone={STATUS_TONE[t.status]} className="!text-xs">{t.status === 'pending_confirmation' ? 'needs confirmation' : statusLabel(t.status)}</Badge>
        </div>
        <div className="mt-1 text-xs opacity-90">{t.name}{t.partySize > 1 ? ` + ${t.partySize - 1}` : ''} · {svcNames} · ~{t.expectedMin} min · {money(t.price)}</div>
      </div>

      <div className="space-y-3 p-4">
        {l.outage && <div className="flex items-center gap-2 rounded-lg bg-slate-800 p-3 text-xs text-white"><WifiOff size={14} />The shop's connection dropped — times below may be out of date.</div>}

        {t.status === 'pending_confirmation' && (
          <div className="card space-y-3 border-amber-300 p-4">
            <div className="text-sm font-semibold text-amber-800">Confirm within {Math.max(0, inMins(t.confirmBy!, now))} min or the slot is released</div>
            <div className="text-xs text-slate-600">{fmtDate(t.scheduledStart!)} at {fmtTime(t.scheduledStart!)} · confirming proves this number is real (stops fake bookings).</div>
            <button className="btn w-full bg-[#25d366] text-white" onClick={() => setWa(true)}><MessageCircle size={16} />Confirm on WhatsApp (free)</button>
            {plan.features.sms && (
              <div className="flex gap-2">
                <input className="input" placeholder="4-digit SMS code" value={code} onChange={(e) => setCode(e.target.value)} />
                <button className="btn-secondary" onClick={() => act(customerApi.confirm(t.id, code), 'Booking confirmed')}>Confirm</button>
              </div>
            )}
            {plan.features.sms && <p className="text-[11px] text-slate-500">The SMS code is in “My phone”.</p>}
          </div>
        )}

        {t.status === 'scheduled' && (
          <div className="card p-4 text-center">
            <CheckCircle2 className="mx-auto text-emerald-600" />
            <div className="mt-1 font-semibold">Booked for {fmtDate(t.scheduledStart!)} at {fmtTime(t.scheduledStart!)}</div>
            <div className="text-xs text-slate-500">We'll remind you the evening before and an hour before. Check in when you arrive.</div>
          </div>
        )}

        {t.status === 'waiting' && (
          <div className="card p-4">
            {t.summonedAt && !t.arrived ? (
              <div className="pulse-ring mb-3 rounded-lg bg-brand-600 p-3 text-center text-white">
                <div className="text-lg font-semibold">It's your turn — come now!</div>
                <div className="text-sm">Arrive within <b>{graceLeft} min</b> (by {fmtTime(t.graceUntil!)}) to keep your place.</div>
              </div>
            ) : t.summonedAt && t.arrived ? (
              <div className="mb-3 rounded-lg bg-emerald-50 p-3 text-center text-sm text-emerald-800">You're checked in — you'll be called by the next free barber.</div>
            ) : null}
            {proj?.atRisk && <div className="mb-3 flex gap-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-900"><AlertTriangle size={14} className="shrink-0" />The shop may not reach you before closing today. Keep your place, book another day, or cancel.</div>}
            <div className="grid grid-cols-3 gap-2 text-center">
              <div><div className="text-3xl font-bold">{proj?.position ?? '—'}</div><div className="text-[11px] text-slate-500">your position</div></div>
              <div><div className="text-3xl font-bold">{proj?.ahead ?? '—'}</div><div className="text-[11px] text-slate-500">people ahead</div></div>
              <div><div className="text-3xl font-bold">{waitMin !== null ? (waitMin <= 1 ? 'Now' : `${waitMin}′`) : '—'}</div><div className="text-[11px] text-slate-500">est. wait</div></div>
            </div>
            {proj?.start && <div className="mt-3 text-center text-sm">Estimated start <b>{fmtTime(proj.start - spread * MIN)}–{fmtTime(proj.start + spread * MIN)}</b></div>}
            <div className="mt-3"><Progress value={proj ? 100 - Math.min(100, (proj.ahead / Math.max(1, proj.ahead + 3)) * 100) : 0} /></div>
            {t.type === 'reservation' && (
              <div className="mt-3 text-xs text-slate-600">
                {t.protected ? <>Reserved for <b>{fmtTime(t.scheduledStart!)}</b> — priority held until {fmtTime(t.scheduledStart! + l.policy.reservationLateToleranceMin * MIN)}.</> : <>Reservation priority released — you're in the regular queue.</>}
              </div>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
              {t.arrived ? <Badge tone="green">Checked in {t.arrivedAt ? fmtTime(t.arrivedAt) : ''}</Badge> : t.onTheWayAt ? <Badge tone="blue">On the way · ETA {fmtTime(t.expectedArrival!)}</Badge> : <Badge>Not at the shop yet</Badge>}
              {t.requeues > 0 && <Badge tone="amber">Missed turn once</Badge>}
              {t.flags.includes('unreachable') && <Badge tone="red">Notifications failing</Badge>}
            </div>
          </div>
        )}

        {t.status === 'called' && (
          <div className="pulse-ring card bg-brand-600 p-5 text-center text-white">
            <div className="text-2xl font-bold">It's your turn!</div>
            <div className="mt-1">Please go to <b>{barber?.name.split(' ')[0]}</b>'s chair.</div>
          </div>
        )}
        {t.status === 'serving' && <div className="card p-5 text-center"><div className="text-lg font-semibold">In the chair with {barber?.name.split(' ')[0]}</div><div className="text-sm text-slate-500">Started {fmtTime(t.startedAt!)} · ~{t.expectedMin} min</div></div>}
        {t.status === 'done' && <div className="card p-5 text-center"><CheckCircle2 className="mx-auto text-emerald-600" /><div className="mt-1 font-semibold">All done — thanks for visiting!</div><div className="text-xs text-slate-500">Served by {barber?.name} in {t.actualMin} min.</div></div>}
        {(t.status === 'cancelled' || t.status === 'no_show') && (
          <div className="card p-5 text-center">
            <XCircle className="mx-auto text-rose-500" />
            <div className="mt-1 font-semibold">{t.status === 'no_show' ? 'Marked as no-show' : 'Ticket cancelled'}</div>
            <div className="text-xs text-slate-500">{t.cancelReason}</div>
            <Link to={`/s/${b.slug}/${l.slug}`} className="btn-primary mt-3">Join again</Link>
          </div>
        )}

        {active && (
          <div className="card p-3">
            <div className="mb-2 text-sm font-medium">Updates even when this page is closed</div>
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 p-2 text-sm">
                <span className="flex items-center gap-2"><MessageCircle size={16} className="text-[#25d366]" />WhatsApp {t.channels.whatsapp ? <Badge tone="green">on</Badge> : <Badge>off</Badge>}{waFailed > 0 && <Badge tone="red">{waFailed} failed</Badge>}</span>
                {plan.features.whatsapp ? <button className="btn-secondary btn-sm" onClick={() => setWa(true)}>{t.channels.whatsapp ? 'Open chat' : 'Get updates'}</button> : <span className="text-xs text-slate-400">not offered</span>}
              </div>
              <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 p-2 text-sm">
                <span className="flex items-center gap-2"><Bell size={16} className="text-brand-600" />Push {t.channels.push && canPush ? <Badge tone="green">on</Badge> : <Badge>off</Badge>}</span>
                {!canPush && t.deviceId === device?.id && <button className="btn-secondary btn-sm" onClick={() => setPush(true)}>Enable</button>}
              </div>
            </div>
            {device?.platform === 'iphone' && !t.channels.whatsapp && <p className="mt-2 text-[11px] text-amber-700">On iPhone, WhatsApp is the reliable way to get alerts with Safari closed.</p>}
          </div>
        )}

        {['waiting', 'called'].includes(t.status) && (
          <div className="grid grid-cols-2 gap-2">
            {!t.arrived && <button className="btn-secondary" onClick={() => act(customerApi.action(t.id, 'on_my_way', 15), "Shop told you're on the way")}><Navigation size={14} />On my way</button>}
            {!t.arrived && <button className="btn-primary" disabled={!isOpenNow(l, now)} onClick={() => act(customerApi.action(t.id, 'arrived'), 'Checked in')}><QrCode size={14} />I'm here (scan QR)</button>}
            {!t.arrived && <button className="btn-secondary" onClick={() => act(customerApi.action(t.id, 'late', 10), 'Shop told you’re ~10 min late')}><Clock size={14} />Running late</button>}
            {t.status === 'waiting' && <button className="btn-secondary" onClick={() => act(customerApi.action(t.id, 'move_back'), `Moved back ${l.policy.requeueOffset} places`)}>Let others go first</button>}
            <button className="btn-secondary col-span-2 text-rose-600" onClick={() => setCancel(true)}>Cancel ticket</button>
          </div>
        )}
        {['pending_confirmation', 'scheduled'].includes(t.status) && (
          <div className="grid grid-cols-2 gap-2">
            <button className="btn-secondary" onClick={() => setResched(true)}>Reschedule</button>
            <button className="btn-secondary text-rose-600" onClick={() => setCancel(true)}>Cancel booking</button>
          </div>
        )}
        {t.status === 'waiting' && t.type === 'reservation' && !t.arrived && <button className="btn-secondary w-full" onClick={() => setResched(true)}>Reschedule</button>}

        <div className="card p-3">
          <div className="mb-2 text-sm font-medium">Live updates</div>
          <ul className="space-y-2">
            {updates.map((n) => (
              <li key={n.id} className="text-xs"><span className="text-slate-400">{fmtTime(n.at)}</span> <b>{n.title}</b> — {n.body}</li>
            ))}
            {!updates.length && <li className="text-xs text-slate-400">No updates yet</li>}
          </ul>
        </div>
        <div className="flex items-center gap-1 text-xs text-slate-500"><MapPin size={12} />{l.address}, {l.city}</div>
      </div>

      <Modal open={wa} onClose={() => setWa(false)} title="WhatsApp">
        {t.phone ? (
          <>
            {!t.channels.whatsapp && <p className="mb-2 text-xs text-slate-600">Tap send — this opens a free 24h chat window so we can message you at no cost and without spam risk.</p>}
            <WhatsAppChat phone={t.phone} prefill={t.status === 'pending_confirmation' ? (t.channels.whatsapp ? 'YES' : `JOIN ${t.code} #${t.id.slice(-6)}`) : t.channels.whatsapp ? '' : `JOIN ${t.code} #${t.id.slice(-6)}`} />
          </>
        ) : <p className="text-sm">Add a phone number when joining to use WhatsApp updates.</p>}
      </Modal>
      {device && <PushPrompt open={push} onClose={() => setPush(false)} deviceId={device.id} site={`${b.slug}.skipthewait.app`} />}
      <Confirm open={cancel} onClose={() => setCancel(false)} title={`Cancel ${t.code}?`} body="You'll lose your place. This can't be undone." confirmLabel="Yes, cancel" danger onConfirm={() => act(customerApi.action(t.id, 'cancel'), 'Cancelled')} />
      {resched && <Reschedule ticketId={t.id} onClose={() => setResched(false)} />}
    </CustomerFrame>
  );
}

function Reschedule({ ticketId, onClose }: { ticketId: string; onClose: () => void }) {
  const s = useSim();
  const now = useNow();
  const t = s.tickets.find((x) => x.id === ticketId)!;
  const l = s.locations.find((x) => x.id === t.locationId)!;
  const plan = planOf(s, s.businesses.find((b) => b.id === t.businessId)!);
  const [date, setDate] = useState(t.date);
  const [slot, setSlot] = useState<number | null>(null);
  const days = Array.from({ length: Math.min(plan.limits.bookingDaysAhead, 14) + 1 }, (_, i) => addDays(dayKey(now), i));
  const slots = reservationSlots(s, l, date, t.expectedMin, now);
  return (
    <Modal open onClose={onClose} title={`Reschedule ${t.code}`} footer={<button className="btn-primary" disabled={!slot} onClick={async () => { if (await act(customerApi.reschedule(t.id, date, slot!), 'Rescheduled')) onClose(); }}>Move booking</button>}>
      <div className="flex gap-1.5 overflow-x-auto pb-2">
        {days.map((d) => <button key={d} onClick={() => { setDate(d); setSlot(null); }} className={cx('shrink-0 rounded-lg border px-2 py-1 text-xs', date === d ? 'border-brand-600 bg-brand-50' : 'border-slate-200')}>{fmtDate(keyToMs(d)).split(',')[0]}</button>)}
      </div>
      <div className="grid grid-cols-4 gap-1.5">
        {slots.map((x) => <button key={x.start} disabled={!x.available} onClick={() => setSlot(x.start)} className={cx('rounded border py-1 text-xs', slot === x.start ? 'bg-brand-600 text-white' : 'border-slate-200', !x.available && 'opacity-40 line-through')}>{x.label}</button>)}
        {!slots.length && <div className="col-span-4 text-xs text-slate-500">No times available.</div>}
      </div>
    </Modal>
  );
}

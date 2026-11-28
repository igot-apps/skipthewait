import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { saveTicket, type TicketCard } from '../../lib/ticketImage';
import { AlertTriangle, Bell, CheckCircle2, Clock, Download, Lock, MessageCircle, Navigation, QrCode, Send, XCircle } from 'lucide-react';
import toast from 'react-hot-toast';
import { api } from '../../api/client';
import { useApi, useLive, useNow } from '../../lib/hooks';
import { MIN, addDays, dayKey, fmtDate, fmtDateTime, fmtTime, inMins, keyToMs, money } from '../../lib/util';
import { enablePush, needsInstallForPush, platform, pushState } from '../../lib/push';
import { rememberTicket } from '../../lib/tickets';
import { usePlatform } from '../../store/platform';
import { CustomerFrame } from './ShopPages';
import { InstallApp } from '../../components/InstallApp';
import { Badge, Confirm, Modal, Progress, STATUS_TONE, act, cx, statusLabel } from '../../components/ui/ui';
import type { TicketData } from './types';

export default function TicketPage() {
  const { token } = useParams();
  const base = `/api/queue/tickets/${token}`;
  const { data, error, reload } = useApi<TicketData>(base);
  useLive(data?.location.location.id, reload);
  const now = useNow(data?.now);
  const [wa, setWa] = useState(false);
  const [cancel, setCancel] = useState(false);
  const [resched, setResched] = useState(false);
  const [moveBack, setMoveBack] = useState(false);
  const [code, setCode] = useState('');
  const [push, setPush] = useState(pushState());
  const brand = usePlatform((p) => p.settings.brandName);
  const lastUpdate = useRef<string | null>(null);

  // Remember the ticket on this device and surface new updates while the page is open.
  useEffect(() => {
    if (!data || !token) return;
    const t = data.ticket;
    rememberTicket({ token, code: t.code, locationId: data.location.location.id, shop: `${data.location.business.name} · ${data.location.location.name}`, date: t.date, at: Date.now() });
    const top = data.updates[0];
    if (top && lastUpdate.current && top.at !== lastUpdate.current) toast(`${top.title}\n${top.body}`, { icon: '🔔', duration: 6000, style: { whiteSpace: 'pre-line' } });
    lastUpdate.current = top?.at ?? '';
  }, [data, token]);

  if (error) return <CustomerFrame><div className="p-6 text-center text-sm text-slate-500">{error}</div></CustomerFrame>;
  if (!data) return <CustomerFrame><div className="p-6 text-center text-sm text-slate-500">Loading…</div></CustomerFrame>;
  const t = data.ticket;
  const v = data.location;
  const l = v.location;
  const f = v.business.features;
  const proj = t.status === 'waiting' ? data.projection : null;
  const svcNames = v.services.filter((x) => t.serviceIds.includes(x.id)).map((x) => x.name).join(' + ');
  const active = ['waiting', 'called', 'serving', 'pending_confirmation', 'scheduled'].includes(t.status);
  const waFailed = data.deliveries.filter((d) => d.channel === 'whatsapp' && d.status === 'failed').length;
  const waitMin = proj?.start ? inMins(proj.start, now) : null;
  const spread = waitMin !== null ? Math.max(3, Math.round(waitMin * 0.15)) : 0;
  const graceLeft = t.graceUntil ? Math.max(0, Math.ceil((t.graceUntil - now) / MIN)) : null;
  const run = async (p: Promise<unknown>, msg: string) => { if (await act(p, msg)) await reload(); };
  const doAction = (action: string, minutes?: number) => api.post(`${base}/action`, { action, minutes }).then(() => true);

  return (
    <CustomerFrame>
      <div className="bg-brand-600 px-4 py-4 text-white">
        <div className="text-xs opacity-80">{v.business.name} · {l.name}</div>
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
        {t.status === 'pending_confirmation' && (
          <div className="card space-y-3 border-amber-300 p-4">
            <div className="text-sm font-semibold text-amber-800">Confirm within {Math.max(0, inMins(t.confirmBy!, now))} min or the slot is released</div>
            <div className="text-xs text-slate-600">{fmtDate(t.scheduledStart!)} at {fmtTime(t.scheduledStart!)} · confirming proves this number is real (stops fake bookings).</div>
            {f.whatsapp && <button className="btn w-full bg-[#25d366] text-white" onClick={() => setWa(true)}><MessageCircle size={16} />Confirm on WhatsApp (free)</button>}
            {f.sms && (
              <div className="flex gap-2">
                <input className="input" inputMode="numeric" maxLength={4} placeholder="4-digit SMS code" value={code} onChange={(e) => setCode(e.target.value)} />
                <button className="btn-secondary" onClick={() => run(api.post(`${base}/confirm`, { code }), 'Booking confirmed')}>Confirm</button>
              </div>
            )}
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
                {t.protected ? <>Reserved for <b>{fmtTime(t.scheduledStart!)}</b> — priority held until {fmtTime(t.scheduledStart! + v.policy.reservationLateToleranceMin * MIN)}.</> : <>Reservation priority released — you're in the regular queue.</>}
              </div>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
              {t.arrived ? <Badge tone="green">Checked in {t.arrivedAt ? fmtTime(t.arrivedAt) : ''}</Badge> : t.onTheWayAt && t.expectedArrival ? <Badge tone="blue">On the way · ETA {fmtTime(t.expectedArrival)}</Badge> : <Badge>Not at the shop yet</Badge>}
              {t.requeues > 0 && <Badge tone="amber">Missed turn once</Badge>}
              {t.flags.includes('unreachable') && <Badge tone="red">Notifications failing</Badge>}
            </div>
          </div>
        )}

        {t.status === 'called' && (
          <div className="pulse-ring card bg-brand-600 p-5 text-center text-white">
            <div className="text-2xl font-bold">It's your turn!</div>
            <div className="mt-1">Please go to <b>{t.barber}</b>'s chair.</div>
          </div>
        )}
        {t.status === 'serving' && <div className="card p-5 text-center"><div className="text-lg font-semibold">In the chair with {t.barber}</div><div className="text-sm text-slate-500">Started {fmtTime(t.startedAt!)} · ~{t.expectedMin} min</div></div>}
        {t.status === 'done' && <div className="card p-5 text-center"><CheckCircle2 className="mx-auto text-emerald-600" /><div className="mt-1 font-semibold">All done — thanks for visiting!</div><div className="text-xs text-slate-500">Served by {t.barber}{t.actualMin ? ` in ${t.actualMin} min` : ''}.</div></div>}
        {(t.status === 'cancelled' || t.status === 'no_show') && (
          <div className="card p-5 text-center">
            <XCircle className="mx-auto text-rose-500" />
            <div className="mt-1 font-semibold">{t.status === 'no_show' ? 'Marked as no-show' : 'Ticket cancelled'}</div>
            <div className="text-xs text-slate-500">{t.cancelReason}</div>
          </div>
        )}

        {active && <InstallApp title="Install SkipTheWait" text={needsInstallForPush() ? 'On iPhone, installing lets us alert you when it’s your turn.' : 'Get alerts when it’s your turn and reopen this ticket in one tap.'} />}

        {active && (
          <div className="card p-3">
            <div className="mb-2 text-sm font-medium">Updates even when this page is closed</div>
            <div className="space-y-2">
              {f.whatsapp && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 p-2 text-sm">
                  <span className="flex items-center gap-2"><MessageCircle size={16} className="text-[#25d366]" />WhatsApp {t.channels.whatsapp ? <Badge tone="green">on</Badge> : <Badge>off</Badge>}{waFailed > 0 && <Badge tone="red">{waFailed} failed</Badge>}</span>
                  <button className="btn-secondary btn-sm" onClick={() => setWa(true)}>{t.channels.whatsapp ? 'Open chat' : 'Get updates'}</button>
                </div>
              )}
              {f.push && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 p-2 text-sm">
                  <span className="flex items-center gap-2"><Bell size={16} className="text-brand-600" />Push {push === 'granted' ? <Badge tone="green">on</Badge> : <Badge>off</Badge>}</span>
                  {push === 'default' && <button className="btn-secondary btn-sm" onClick={async () => { const r = await enablePush(); toast(r.message); setPush(pushState()); }}>Enable</button>}
                </div>
              )}
            </div>
            {platform() === 'iphone' && needsInstallForPush() && !t.channels.whatsapp && <p className="mt-2 text-[11px] text-amber-700">On iPhone, install the app (above) or use WhatsApp to get alerts with Safari closed.</p>}
          </div>
        )}

        {['waiting', 'called'].includes(t.status) && (
          <div className="grid grid-cols-2 gap-2">
            {!t.arrived && <button className="btn-secondary" onClick={() => run(doAction('on_my_way', 15), "Shop told you're on the way")}><Navigation size={14} />On my way</button>}
            {!t.arrived && <button className="btn-primary" disabled={!v.open} onClick={() => run(doAction('arrived'), 'Checked in')}><QrCode size={14} />I'm here</button>}
            {!t.arrived && <button className="btn-secondary" onClick={() => run(doAction('late', 10), 'Shop told you’re ~10 min late')}><Clock size={14} />Running late</button>}
            {t.status === 'waiting' && <button className="btn-secondary" onClick={() => setMoveBack(true)}>Let others go first</button>}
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
            {data.updates.map((n, i) => <li key={i} className="text-xs"><span className="text-slate-400">{fmtTime(Date.parse(n.at))}</span> <b>{n.title}</b> — {n.body}</li>)}
            {!data.updates.length && <li className="text-xs text-slate-400">No updates yet</li>}
          </ul>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button className="btn-secondary" onClick={async () => {
            try {
              const r = await saveTicket(ticketCard(data, brand));
              if (r === 'downloaded') toast.success('Ticket saved to your downloads');
            } catch { toast.error('Could not save the ticket'); }
          }}><Download size={14} />Download ticket</button>
          <a className="btn bg-[#25d366] text-white hover:bg-[#1ebe5b]" href={`https://wa.me/?text=${encodeURIComponent(selfMessage(ticketCard(data, brand)))}`} target="_blank" rel="noreferrer"
            title="Opens WhatsApp with your ticket ready — choose “You (Message yourself)” and tap send"><MessageCircle size={14} />Send to my WhatsApp</a>
        </div>
        <p className="-mt-1 text-center text-[11px] text-slate-500">In WhatsApp, pick <b>“You (Message yourself)”</b> — free, and your ticket stays one tap away.</p>
        <div className="flex gap-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
          <Lock size={14} className="mt-0.5 shrink-0" />
          <span><b>Keep this ticket private.</b> Don’t share this page’s link or the downloaded ticket’s QR — anyone who has them can check in or cancel your place. Showing your ticket number at the counter is fine.</span>
        </div>
      </div>

      <Modal open={wa} onClose={() => setWa(false)} title="WhatsApp">
        {t.hasPhone ? (
          <>
            {!t.channels.whatsapp && <p className="mb-2 text-xs text-slate-600">Tap send — this opens a free 24h chat window so we can message you at no cost.</p>}
            <WhatsAppChat version={data.updates[0]?.at} base={base} prefill={t.status === 'pending_confirmation' && t.channels.whatsapp ? 'YES' : t.channels.whatsapp ? '' : t.waJoinText} onSent={reload} />
          </>
        ) : <p className="text-sm">Add a phone number when joining to use WhatsApp updates.</p>}
      </Modal>
      <Confirm open={cancel} onClose={() => setCancel(false)} title={`Cancel ${t.code}?`} body="You'll lose your place. This can't be undone." confirmLabel="Yes, cancel" danger onConfirm={() => run(doAction('cancel'), 'Cancelled')} />
      <Confirm open={moveBack} onClose={() => setMoveBack(false)} title="Let others go first?" confirmLabel={`Yes, move me back ${v.policy.requeueOffset}`}
        onConfirm={() => run(doAction('move_back'), `Moved back ${v.policy.requeueOffset} places`)}
        body={(() => {
          const pos = proj?.position;
          const left = Math.max(0, 2 - t.voluntaryMoves);
          return (
            <ul className="list-disc space-y-1.5 pl-5 text-sm text-slate-700">
              <li>You move back <b>up to {v.policy.requeueOffset} places</b>{pos ? <> (you’re <b>#{pos}</b> now)</> : null}, so the people behind you are served first and you’ll be served later. If fewer people are behind you, you just go after them.</li>
              <li>You keep your ticket and get the same alerts when your turn comes. It doesn’t count as a missed turn.</li>
              {t.type === 'reservation' && t.protected && <li className="text-amber-700">Your booking priority ends — you join the regular queue.</li>}
              <li>This can’t be undone. You can do this {left === 1 ? 'once more' : `${left} times`} today{left === 1 ? '' : ' on this ticket'}.</li>
            </ul>
          );
        })()} />
      {resched && <Reschedule base={base} data={data} onClose={() => setResched(false)} onDone={reload} />}
    </CustomerFrame>
  );
}

/** Text for the customer's own WhatsApp ("Message yourself"): the ticket and its private link. */
function selfMessage(c: TicketCard) {
  return `My ${c.kind.toLowerCase()} ${c.code} — ${c.shop} (${c.location})
${c.lines.join(' · ')}

Open my live ticket: ${c.url}

Private — don’t forward this link.`;
}

function ticketCard(data: TicketData, brand: string): TicketCard {
  const t = data.ticket;
  const v = data.location;
  const svc = v.services.filter((x) => t.serviceIds.includes(x.id)).map((x) => x.name).join(' + ');
  const when = t.scheduledStart ? `${fmtDate(t.scheduledStart)} at ${fmtTime(t.scheduledStart)}` : fmtDate(keyToMs(t.date));
  return {
    shop: v.business.name, location: v.location.name, kind: t.type === 'reservation' ? 'Booking' : 'Ticket', code: t.code,
    name: `${t.name}${t.partySize > 1 ? ` + ${t.partySize - 1}` : ''}`, lines: [svc || '—', when, `~${t.expectedMin} min · ${money(t.price)}`],
    url: window.location.href, brand,
  };
}

interface WaMsg { id: string; at: string; dir: 'in' | 'out'; text: string; status: string | null }

/** Simulated WhatsApp chat. Messages go through the platform's WhatsApp sandbox (no real WhatsApp is used). */
function WhatsAppChat({ base, prefill, onSent, version }: { base: string; prefill?: string; onSent?: () => void; version?: unknown }) {
  const brand = usePlatform((p) => p.settings.brandName);
  const { data, reload } = useApi<{ messages: WaMsg[]; windowUntil: string | null }>(`${base}/whatsapp`);
  const [text, setText] = useState(prefill ?? '');
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => setText(prefill ?? ''), [prefill]);
  useEffect(() => { void reload(); }, [version, reload]);
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [data?.messages.length]);
  const send = async () => {
    if (!text.trim()) return;
    if (await act(api.post(`${base}/whatsapp`, { text }).then(() => true))) {
      setText('');
      await reload();
      onSent?.();
    }
  };
  const msgs = data?.messages ?? [];
  return (
    <div className="overflow-hidden rounded-xl border border-slate-200">
      <div className="flex items-center gap-2 bg-[#075e54] px-3 py-2 text-white">
        <MessageCircle size={16} />
        <div className="text-sm font-medium">{brand} <span className="text-[11px] opacity-75">· WhatsApp (simulated)</span></div>
      </div>
      <div className="h-72 space-y-1.5 overflow-y-auto bg-[#ece5dd] p-3">
        {!msgs.length && <div className="rounded bg-amber-50 p-2 text-center text-[11px] text-amber-900">Messages are free inside the 24-hour window opened when <b>you</b> message first.</div>}
        {msgs.map((m) => (
          <div key={m.id} className={cx('flex', m.dir === 'in' ? 'justify-end' : 'justify-start')}>
            <div className={cx('max-w-[85%] whitespace-pre-line rounded-lg px-2.5 py-1.5 text-[13px] shadow-sm', m.dir === 'in' ? 'bg-[#dcf8c6]' : 'bg-white', m.status === 'failed' && 'opacity-50')}>
              {m.text.replace(/\*/g, '')}
              <div className="mt-0.5 text-right text-[10px] text-slate-500">{fmtTime(Date.parse(m.at))}{m.status === 'failed' ? ' · not delivered' : ''}</div>
            </div>
          </div>
        ))}
        <div ref={endRef} />
      </div>
      <div className="flex gap-2 bg-slate-50 p-2">
        <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Message (STATUS, LATE 10, CANCEL, YES…)" onKeyDown={(e) => e.key === 'Enter' && void send()} />
        <button className="btn bg-[#25d366] text-white hover:bg-[#1ebe5b]" disabled={!text.trim()} onClick={send}><Send size={16} /></button>
      </div>
      <div className="bg-slate-50 px-3 pb-2 text-[11px] text-slate-500">Window {data?.windowUntil ? `open until ${fmtDateTime(Date.parse(data.windowUntil))}` : 'closed'}</div>
    </div>
  );
}

interface Slot { start: number; label: string; available: boolean }
function Reschedule({ base, data, onClose, onDone }: { base: string; data: TicketData; onClose: () => void; onDone: () => void }) {
  const t = data.ticket;
  const v = data.location;
  const [date, setDate] = useState(t.date);
  const [slot, setSlot] = useState<number | null>(null);
  const [slots, setSlots] = useState<Slot[]>([]);
  const today = dayKey(data.now);
  const days = Array.from({ length: Math.min(v.business.bookingDaysAhead, 14) + 1 }, (_, i) => addDays(today, i));
  useEffect(() => {
    api.get<{ slots: Slot[] }>(`/api/queue/locations/${v.location.id}/slots?date=${date}&serviceIds=${t.serviceIds.join(',')}&party=${t.partySize}`).then((r) => setSlots(r.slots)).catch(() => setSlots([]));
  }, [date, v.location.id, t.serviceIds, t.partySize]);
  return (
    <Modal open onClose={onClose} title={`Reschedule ${t.code}`} footer={<button className="btn-primary" disabled={!slot} onClick={async () => { if (await act(api.post(`${base}/reschedule`, { date, start: slot }).then(() => true), 'Rescheduled')) { onDone(); onClose(); } }}>Move booking</button>}>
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

import { useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { ArrowDown, Check, Coffee, LogIn, LogOut, Megaphone, Play, Plus, QrCode, RotateCcw, Scissors, Timer, UserCheck, UserX } from 'lucide-react';
import toast from 'react-hot-toast';
import { api } from '../../api/client';
import { useApi, useLive, useNow } from '../../lib/hooks';
import { MIN, fmtTime } from '../../lib/util';
import { useAuth } from '../../store/auth';
import { Announcements } from '../../components/layout/Banners';
import { Badge, Confirm, Empty, Field, Modal, act, cx } from '../../components/ui/ui';
import type { BusinessOverview, StaffTicket, StaffView } from '../staffTypes';
import { InstallApp } from '../../components/InstallApp';
import { TicketQRModal } from '../../components/TicketQRModal';

/** Chooses the location when the barber works at more than one. */
export default function BarberApp() {
  const { locId } = useParams();
  const user = useAuth((a) => a.user);
  const biz = useApi<BusinessOverview>(user?.kind === 'staff' ? `/api/businesses/${user.businessId}` : null);
  if (user?.kind !== 'staff') return <Navigate to="/" replace />;
  if (locId) return <ChairScreen businessId={user.businessId} locationId={locId} />;
  if (!biz.data) return <Empty>{biz.error ?? 'Loading…'}</Empty>;
  const mine = biz.data.locations.filter((l) => user.role === 'owner' || user.locationIds.includes(l.id));
  if (mine.length === 1) return <Navigate to={`/barber/${mine[0].id}`} replace />;
  return (
    <div className="mx-auto max-w-md p-4">
      <h1 className="text-lg font-semibold">{biz.data.name}</h1>
      <p className="mb-4 text-sm text-slate-500">Which shop are you at today?</p>
      <div className="space-y-2">
        {mine.map((l) => <Link key={l.id} to={`/barber/${l.id}`} className="card block p-3 font-medium hover:ring-2 hover:ring-brand-500">{l.name}<div className="text-xs font-normal text-slate-500">{l.address}</div></Link>)}
        {!mine.length && <Empty>You are not assigned to a location yet. Ask the owner.</Empty>}
      </div>
    </div>
  );
}

function ChairScreen({ businessId, locationId }: { businessId: string; locationId: string }) {
  const user = useAuth((a) => a.user)!;
  const logout = useAuth((a) => a.logout);
  const q = `/api/businesses/${businessId}/locations/${locationId}/queue`;
  const { data: v, error, reload } = useApi<StaffView>(q);
  useLive(locationId, reload);
  const now = useNow(v?.now);
  const [walkIn, setWalkIn] = useState(false);
  const [hold, setHold] = useState<string | null>(null);
  const [cancelT, setCancelT] = useState<StaffTicket | null>(null);
  const [qrT, setQrT] = useState<StaffTicket | null>(null);
  const [lastNote, setLastNote] = useState('');
  const [busy, setBusy] = useState(false);

  if (error && !v) return <Empty>{error}</Empty>;
  if (!v) return <Empty>Loading…</Empty>;
  const l = v.location;
  const me = v.staff.find((x) => x.id === user.id);
  const live = me?.live;
  const onHere = !!live && live.locationId === l.id && live.status !== 'offline';
  const cur = live?.ticketId ? v.tickets.find((t) => t.id === live.ticketId) : undefined;
  const pos = (id: string) => v.projection[id]?.position ?? 999;
  const queue = v.tickets.filter((t) => t.status === 'waiting').sort((a, c) => pos(a.id) - pos(c.id));
  const svcName = (t: StaffTicket) => v.services.filter((x) => t.serviceIds.includes(x.id)).map((x) => x.name).join(' + ');
  const elapsed = cur?.startedAt ? Math.floor((now - cur.startedAt) / MIN) : 0;
  const expected = cur ? Math.round(cur.expectedMin * (me?.learned ?? 1)) : 0;
  const undoLeft = v.undo ? Math.max(0, Math.ceil((v.undo.expiresAt - Date.now()) / 1000)) : 0;

  /** Runs an action, refreshes the screen, and returns the result. */
  const run = async <T,>(p: Promise<T>, msg?: string | ((r: T) => string | undefined)) => {
    setBusy(true);
    const r = await act(p, msg);
    setBusy(false);
    void reload();
    return r;
  };
  const barber = <T = unknown,>(action: string, body: Record<string, unknown> = {}) => api.post<T>(`${q}/barber/${action}`, body);

  const callNext = async (override = false, ticketId?: string) => {
    const r = await run(barber<{ note?: string; needsOverride?: boolean; called?: string }>('call-next', { override, ticketId }));
    if (!r) return;
    if (r.needsOverride) setHold(r.note ?? 'A booked customer is due soon.');
    else if (r.called) toast.success(`Calling ${r.called}${r.note ? ' — ' + r.note : ''}`);
    else toast(r.note || 'Queue is empty', { icon: 'ℹ️' });
    setLastNote(r.note ?? '');
  };

  return (
    <div className="mx-auto max-w-3xl pb-24">
      <Announcements audience="barbers" />
      {v.business.blocked && <div className="bg-rose-50 px-4 py-2 text-sm text-rose-800">{v.business.blocked}</div>}
      <div className="flex items-center gap-3 border-b border-slate-200 bg-white px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{user.name}</div>
          <div className="text-xs text-slate-500">{v.business.name} · {l.name}{v.hoursToday ? ` · open ${fmtTime(v.hoursToday.open)}–${fmtTime(v.hoursToday.close)}` : ' · closed today'}</div>
        </div>
        <Badge tone={!onHere ? 'slate' : live!.status === 'break' ? 'amber' : live!.status === 'available' ? 'green' : 'brand'}>{onHere ? live!.status : 'offline'}</Badge>
        {user.kind === 'staff' && user.role === 'owner' && <Link to={`/owner/${businessId}`} className="btn-ghost btn-sm">Owner</Link>}
        <InstallApp variant="button" className="hidden sm:inline-flex" />
        <button className="btn-ghost btn-sm" onClick={logout}>Sign out</button>
      </div>

      <div className="space-y-4 p-4">
        <InstallApp title="Install the barber screen" text="Opens full-screen from your home screen, like a normal app." />
        {!me ? (
          <div className="card p-6 text-center text-sm text-slate-600">You are not on the team at this location today.</div>
        ) : !onHere ? (
          <div className="card p-6 text-center">
            {live && live.status !== 'offline' && live.locationId !== l.id && <p className="mb-2 text-sm text-amber-700">You are clocked in at another location.</p>}
            <p className="mb-3 text-sm text-slate-600">Clock in to start taking customers from the shared queue.</p>
            <button className="btn-primary btn-lg" disabled={busy} onClick={() => run(barber('clock-in'), 'Clocked in')}><LogIn size={18} />Clock in</button>
          </div>
        ) : (
          <div className="card p-4">
            {live!.status === 'break' && (
              <div className="text-center">
                <Coffee className="mx-auto text-amber-600" />
                <div className="mt-1 font-semibold">On break until {live!.breakUntil ? fmtTime(live!.breakUntil) : '—'}</div>
                {live!.breakUntil && now > live!.breakUntil && <div className="text-sm text-rose-600">{Math.floor((now - live!.breakUntil) / MIN)} min over</div>}
                <button className="btn-primary mt-3" disabled={busy} onClick={() => run(barber('break', { minutes: null }), 'Back from break')}>End break</button>
              </div>
            )}
            {live!.status === 'available' && (
              <div className="text-center">
                <button className="btn-primary h-20 w-full text-xl" disabled={busy} onClick={() => callNext()}><Megaphone />Call next customer</button>
                {lastNote && <p className="mt-2 text-xs text-slate-500">{lastNote}</p>}
                <div className="mt-3 flex flex-wrap justify-center gap-2">
                  {[15, 30, 60].map((m) => <button key={m} className="btn-secondary btn-sm" disabled={busy} onClick={() => run(barber('break', { minutes: m }), `${m}-min break`)}><Coffee size={14} />{m}m break</button>)}
                  <button className="btn-secondary btn-sm" disabled={busy} onClick={() => run(barber('clock-out'), 'Clocked out')}><LogOut size={14} />Clock out</button>
                </div>
              </div>
            )}
            {cur && (live!.status === 'calling' || live!.status === 'serving') && (
              <div>
                <div className="flex items-start justify-between">
                  <div>
                    <div className="text-xs uppercase text-slate-500">{live!.status === 'calling' ? 'Called — waiting at your chair' : 'In service'}</div>
                    <div className="text-4xl font-bold">{cur.code}</div>
                    <div className="text-sm">{cur.name}{cur.partySize > 1 ? ` + ${cur.partySize - 1}` : ''} · {svcName(cur)}</div>
                    {cur.phone && <a href={`tel:${cur.phone}`} className="text-xs text-brand-700">📞 {cur.phone}</a>}
                  </div>
                  {live!.status === 'serving' && (
                    <div className={cx('rounded-lg px-3 py-2 text-center', elapsed > expected * 1.2 ? 'bg-rose-50 text-rose-700' : 'bg-slate-50')}>
                      <Timer size={16} className="mx-auto" />
                      <div className="text-xl font-semibold tabular-nums">{elapsed}′</div>
                      <div className="text-[10px]">of ~{expected}′</div>
                    </div>
                  )}
                </div>
                {live!.status === 'serving' && elapsed > expected * 1.2 && <p className="mt-2 text-xs text-rose-600">Running over — waiting customers' times are updated automatically.</p>}
                <div className="mt-4 grid grid-cols-2 gap-2">
                  {live!.status === 'calling' ? (
                    <>
                      <button className="btn-primary btn-lg" disabled={busy} onClick={() => run(barber('start'), 'Service started')}><Play size={18} />Start</button>
                      <button className="btn-secondary btn-lg" disabled={busy} onClick={() => run(barber('absent'), `${cur.code} not here — ${l.policy.graceMinutes} min grace given`)}><UserX size={18} />Not here</button>
                    </>
                  ) : (
                    <button className="btn-primary btn-lg col-span-2" disabled={busy} onClick={() => run(barber('complete'), 'Done!')}><Check size={18} />Complete</button>
                  )}
                </div>
              </div>
            )}
            {v.undo && undoLeft > 0 && (
              <button className="btn-ghost btn-sm mt-3 w-full" disabled={busy} onClick={() => run(barber('undo'), 'Undone')}><RotateCcw size={14} />Undo “{v.undo.label}”</button>
            )}
          </div>
        )}

        <div className="flex gap-2 overflow-x-auto">
          {v.staff.filter((x) => x.id !== user.id && x.live && x.live.locationId === l.id && x.live.status !== 'offline').map((x) => {
            const t = x.live!.ticketId ? v.tickets.find((y) => y.id === x.live!.ticketId) : undefined;
            return (
              <div key={x.id} className="card shrink-0 px-3 py-2 text-xs">
                <div className="font-medium">{x.name.split(' ')[0]}</div>
                <div className="text-slate-500">{x.live!.status}{t ? ` · ${t.code}` : ''}{x.live!.status === 'break' && x.live!.breakUntil ? ` → ${fmtTime(x.live!.breakUntil)}` : ''}</div>
              </div>
            );
          })}
        </div>

        <div className="card">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <div className="text-sm font-semibold">Shared queue · {queue.length} waiting</div>
            <button className="btn-secondary btn-sm" onClick={() => setWalkIn(true)}><Plus size={14} />Walk-in</button>
          </div>
          <ul className="divide-y divide-slate-100">
            {queue.map((t) => {
              const p = v.projection[t.id];
              const grace = t.graceUntil ? Math.max(0, Math.ceil((t.graceUntil - now) / MIN)) : null;
              return (
                <li key={t.id} className={cx('flex flex-wrap items-center gap-2 px-4 py-2.5', !!t.summonedAt && !t.arrived && 'bg-amber-50')}>
                  <div className="w-8 text-center text-xs text-slate-400">#{p?.position ?? '–'}</div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <b>{t.code}</b>
                      <span className="truncate text-sm">{t.name}{t.partySize > 1 ? ` (+${t.partySize - 1})` : ''}</span>
                      {t.type === 'reservation' && <Badge tone={t.protected ? 'violet' : 'slate'}>{t.protected ? `booked ${fmtTime(t.scheduledStart!)}` : 'late booking'}</Badge>}
                      {t.type === 'walkin' && <Badge>walk-in</Badge>}
                    </div>
                    <div className="text-xs text-slate-500">
                      {svcName(t)} · {t.expectedMin}′ ·{' '}
                      {t.arrived ? <span className="text-emerald-700">here</span> : t.summonedAt ? <span className="text-amber-700">summoned · {grace}′ grace left</span> : t.onTheWayAt && t.expectedArrival ? <span className="text-sky-700">on the way, ETA {fmtTime(t.expectedArrival)}</span> : <span>not here yet</span>}
                      {p?.start ? ` · est. ${fmtTime(p.start)}` : ' · may not be reached today'}
                      {t.flags.includes('unreachable') && <span className="text-rose-600"> · unreachable, call them</span>}
                    </div>
                  </div>
                  <div className="flex gap-1">
                    {!t.arrived && <button title="Confirm arrival" className="btn-secondary btn-sm" disabled={busy} onClick={() => run(api.post(`${q}/tickets/${t.id}/arrived`), `${t.code} marked as here`)}><UserCheck size={14} /></button>}
                    {onHere && live!.status === 'available' && t.arrived && <button title="Serve out of order" className="btn-secondary btn-sm" disabled={busy} onClick={() => callNext(false, t.id)}><Scissors size={14} /></button>}
                    <button title="Move back" className="btn-secondary btn-sm" disabled={busy} onClick={() => run(api.post(`${q}/tickets/${t.id}/requeue`), `${t.code} moved back`)}><ArrowDown size={14} /></button>
                    <button title="Show ticket QR (customer lost their ticket)" className="btn-secondary btn-sm" onClick={() => setQrT(t)}><QrCode size={14} /></button>
                    <button title="Cancel" className="btn-secondary btn-sm text-rose-600" onClick={() => setCancelT(t)}><UserX size={14} /></button>
                  </div>
                </li>
              );
            })}
            {!queue.length && <li><Empty>No one waiting</Empty></li>}
          </ul>
        </div>

        <div className="card p-4">
          <div className="mb-2 text-sm font-semibold">Shop activity</div>
          <ul className="space-y-1.5">
            {v.events.slice(0, 12).map((e) => <li key={e.id} className={cx('text-xs', e.level === 'error' ? 'text-rose-700' : e.level === 'warn' ? 'text-amber-700' : 'text-slate-600')}><span className="text-slate-400">{fmtTime(Date.parse(e.at))}</span> {e.text}</li>)}
            {!v.events.length && <li className="text-xs text-slate-400">Nothing yet today</li>}
          </ul>
        </div>
      </div>

      <TicketQRModal url={qrT ? `${q}/tickets/${qrT.id}/link` : null} code={qrT?.code ?? ''} onClose={() => setQrT(null)} />
      <WalkInModal open={walkIn} onClose={() => setWalkIn(false)} view={v} url={`${q}/walkin`} onDone={reload} />
      <Confirm open={!!hold} onClose={() => setHold(null)} title="Reservation due soon" body={<>{hold}<br /><br />Serve the walk-in anyway? The booked customer may wait.</>} confirmLabel="Serve anyway" onConfirm={() => callNext(true)} />
      <Confirm open={!!cancelT} onClose={() => setCancelT(null)} title={`Cancel ${cancelT?.code}?`} needReason="Reason (sent to the customer)" danger confirmLabel="Cancel ticket" onConfirm={(r) => cancelT && run(api.post(`${q}/tickets/${cancelT.id}/cancel`, { reason: r }), 'Ticket cancelled')} />
    </div>
  );
}

export function WalkInModal({ open, onClose, view, url, onDone }: { open: boolean; onClose: () => void; view: StaffView; url: string; onDone: () => void }) {
  const services = view.services.filter((x) => x.active);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [svc, setSvc] = useState<string[]>([]);
  const [party, setParty] = useState(1);
  return (
    <Modal open={open} onClose={onClose} title="Add walk-in" footer={<button className="btn-primary" disabled={!name.trim() || !svc.length} onClick={async () => {
      const t = await act(api.post<{ code: string }>(url, { name, phone: phone || undefined, partySize: party, serviceIds: svc }), (r) => `Ticket ${r.code} — tell the customer their number`);
      if (t) { setName(''); setPhone(''); setSvc([]); setParty(1); onClose(); onDone(); }
    }}>Add to queue</button>}>
      <div className="space-y-3">
        <Field label="Name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
        <Field label="Phone (optional — for WhatsApp/SMS updates)"><input className="input" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
        <div className="flex flex-wrap gap-1.5">
          {services.map((x) => <button key={x.id} className={svc.includes(x.id) ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'} onClick={() => setSvc(svc.includes(x.id) ? svc.filter((y) => y !== x.id) : [...svc, x.id])}>{x.name} · {x.durationMin}′</button>)}
        </div>
        <Field label="Group size"><input type="number" min={1} max={6} className="input w-24" value={party} onChange={(e) => setParty(Math.max(1, Math.min(6, Number(e.target.value) || 1)))} /></Field>
      </div>
    </Modal>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { ArrowDown, Coffee, LogIn, LogOut, Megaphone, Play, Plus, RotateCcw, Scissors, Timer, UserCheck, UserX, WifiOff, Check } from 'lucide-react';
import toast from 'react-hot-toast';
import { barberApi } from '../../api';
import { useNow, useSim } from '../../engine/store';
import { blockedReason } from '../../engine/ctx';
import { project, shiftFor } from '../../engine/queue';
import { MIN, dayKey, fmtTime, inMins } from '../../engine/util';
import type { Ticket } from '../../engine/types';
import { useSession } from '../../store/session';
import { Announcements } from '../../components/layout/Banners';
import { ActivityLog } from '../../components/sim/ActivityLog';
import { Badge, Confirm, Empty, Field, Modal, act, cx } from '../../components/ui/ui';

export default function BarberApp() {
  const { locId } = useParams();
  const s = useSim();
  const now = useNow();
  const session = useSession();
  const l = s.locations.find((x) => x.id === locId);
  const b = l && s.businesses.find((x) => x.id === l.businessId);
  const team = useMemo(() => s.staff.filter((x) => x.businessId === l?.businessId && x.status === 'active' && (x.locationIds.includes(l?.id ?? '') || x.extraShifts.some((e) => e.locationId === l?.id))), [s.staff, l]);
  const me = team.find((x) => x.id === session.staffId);
  const [code, setCode] = useState('');
  const [walkIn, setWalkIn] = useState(false);
  const [hold, setHold] = useState<string | null>(null);
  const [cancelT, setCancelT] = useState<Ticket | null>(null);
  const [lastNote, setLastNote] = useState('');

  useEffect(() => {
    if (session.role !== 'barber' || session.businessId !== l?.businessId) session.set({ role: 'barber', businessId: l?.businessId, supportSessionId: undefined });
  }, [session, l]);

  const proj = useMemo(() => (l ? project(s, l, s.clock.processedTo) : new Map()), [s, l]);
  if (!l || !b) return <Empty>Location not found</Empty>;
  const blocked = blockedReason(s, b);

  if (!me) {
    return (
      <div className="mx-auto max-w-md p-4">
        <h1 className="text-lg font-semibold">{b.name} · {l.name}</h1>
        <p className="mb-4 text-sm text-slate-500">Who's using this device?</p>
        <div className="space-y-2">
          {team.filter((x) => x.role === 'barber' || x.role === 'owner').map((x) => (
            <button key={x.id} className="card flex w-full items-center justify-between p-3 text-left hover:ring-2 hover:ring-brand-500" onClick={() => session.set({ staffId: x.id, role: 'barber', businessId: x.businessId })}>
              <span><b>{x.name}</b> <span className="text-xs text-slate-500">{x.role === 'owner' ? 'Owner' : 'Barber'}</span></span>
              <Badge tone={s.barbers[x.id]?.status && s.barbers[x.id].status !== 'offline' ? 'green' : 'slate'}>{s.barbers[x.id]?.status ?? 'offline'}</Badge>
            </button>
          ))}
        </div>
        <div className="card mt-6 space-y-2 p-3">
          <div className="text-sm font-medium">New here? Enter your invite code</div>
          <div className="flex gap-2">
            <input className="input" value={code} onChange={(e) => setCode(e.target.value)} placeholder="6-digit code from SMS" />
            <button className="btn-primary" onClick={async () => { const st = await act(barberApi.acceptInvite(code), (r) => `Welcome, ${r.name}!`); if (st) session.set({ staffId: st.id, role: 'barber', businessId: st.businessId }); }}>Join</button>
          </div>
          {s.staff.filter((x) => x.businessId === b.id && x.status === 'invited').map((x) => <div key={x.id} className="text-[11px] text-slate-400">Simulation hint: {x.name}'s code is {x.inviteCode}</div>)}
        </div>
      </div>
    );
  }

  const live = s.barbers[me.id];
  const onHere = live && live.locationId === l.id && live.status !== 'offline';
  const cur = live?.ticketId ? s.tickets.find((t) => t.id === live.ticketId) : undefined;
  const shift = shiftFor(me, l.id, dayKey(now));
  const undo = s.undo[me.id];
  const undoLeft = undo ? Math.max(0, 30 - Math.floor((Date.now() - undo.realAt) / 1000)) : 0;
  const queue = s.tickets.filter((t) => t.locationId === l.id && t.status === 'waiting' && t.date === dayKey(now)).sort((a, c) => (proj.get(a.id)?.position ?? 999) - (proj.get(c.id)?.position ?? 999));
  const svcName = (t: Ticket) => s.services.filter((x) => t.serviceIds.includes(x.id)).map((x) => x.name).join(' + ');
  const elapsed = cur?.startedAt ? Math.floor((now - cur.startedAt) / MIN) : 0;
  const expected = cur ? Math.round(cur.expectedMin * me.learned) : 0;

  const callNext = async (override = false) => {
    const r = await act(barberApi.callNext(me.id, { override }));
    if (!r || 'offline' in r) return;
    if (r.needsOverride) setHold(r.note);
    else if (r.called) toast.success(`Calling ${r.called}${r.note ? ' — ' + r.note : ''}`);
    else toast(r.note || 'Queue is empty', { icon: 'ℹ️' });
    setLastNote(r.note ?? '');
  };

  return (
    <div className="mx-auto max-w-3xl pb-24">
      <Announcements audience="barbers" />
      {l.outage && <div className="flex items-center gap-2 bg-slate-800 px-4 py-2 text-sm text-white"><WifiOff size={16} />No internet. Actions are saved on this device ({l.outbox.length} queued) and will sync automatically.</div>}
      {blocked && <div className="bg-rose-50 px-4 py-2 text-sm text-rose-800">{blocked}</div>}
      <div className="flex items-center gap-3 border-b border-slate-200 bg-white px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{me.name}</div>
          <div className="text-xs text-slate-500">{b.name} · {l.name} · {shift ? `shift ${fmtTime(shift.start)}–${fmtTime(shift.end)}` : 'not scheduled today'}</div>
        </div>
        <Badge tone={!onHere ? 'slate' : live.status === 'break' ? 'amber' : live.status === 'available' ? 'green' : 'brand'}>{onHere ? live.status : 'offline'}</Badge>
        <button className="btn-ghost btn-sm" onClick={() => session.set({ staffId: undefined })}>Switch</button>
      </div>

      <div className="space-y-4 p-4">
        {!onHere ? (
          <div className="card p-6 text-center">
            <p className="mb-3 text-sm text-slate-600">Clock in to start taking customers from the shared queue.</p>
            <button className="btn-primary btn-lg" onClick={() => act(barberApi.clockIn(me.id, l.id), 'Clocked in')}><LogIn size={18} />Clock in</button>
          </div>
        ) : (
          <div className="card p-4">
            {live.status === 'break' && (
              <div className="text-center">
                <Coffee className="mx-auto text-amber-600" />
                <div className="mt-1 font-semibold">On break until {live.breakUntil ? fmtTime(live.breakUntil) : '—'}</div>
                {live.breakUntil && now > live.breakUntil && <div className="text-sm text-rose-600">{Math.floor((now - live.breakUntil) / MIN)} min over</div>}
                <button className="btn-primary mt-3" onClick={() => act(barberApi.breakEnd(me.id), 'Back from break')}>End break</button>
              </div>
            )}
            {live.status === 'available' && (
              <div className="text-center">
                <button className="btn-primary h-20 w-full text-xl" onClick={() => callNext()}><Megaphone />Call next customer</button>
                {lastNote && <p className="mt-2 text-xs text-slate-500">{lastNote}</p>}
                <div className="mt-3 flex flex-wrap justify-center gap-2">
                  {[15, 30, 60].map((m) => <button key={m} className="btn-secondary btn-sm" onClick={() => act(barberApi.breakStart(me.id, m), `${m}-min break`)}><Coffee size={14} />{m}m break</button>)}
                  <button className="btn-secondary btn-sm" onClick={() => act(barberApi.clockOut(me.id), 'Clocked out')}><LogOut size={14} />Clock out</button>
                </div>
              </div>
            )}
            {cur && (live.status === 'calling' || live.status === 'serving') && (
              <div>
                <div className="flex items-start justify-between">
                  <div>
                    <div className="text-xs uppercase text-slate-500">{live.status === 'calling' ? 'Called — waiting at your chair' : 'In service'}</div>
                    <div className="text-4xl font-bold">{cur.code}</div>
                    <div className="text-sm">{cur.name}{cur.partySize > 1 ? ` + ${cur.partySize - 1}` : ''} · {svcName(cur)}</div>
                    {cur.phone && <div className="text-xs text-slate-500">📞 {cur.phone}</div>}
                  </div>
                  {live.status === 'serving' && (
                    <div className={cx('rounded-lg px-3 py-2 text-center', elapsed > expected * 1.2 ? 'bg-rose-50 text-rose-700' : 'bg-slate-50')}>
                      <Timer size={16} className="mx-auto" />
                      <div className="text-xl font-semibold tabular-nums">{elapsed}′</div>
                      <div className="text-[10px]">of ~{expected}′</div>
                    </div>
                  )}
                </div>
                {live.status === 'serving' && elapsed > expected * 1.2 && <p className="mt-2 text-xs text-rose-600">Running over — waiting customers' times have been updated automatically.</p>}
                <div className="mt-4 grid grid-cols-2 gap-2">
                  {live.status === 'calling' ? (
                    <>
                      <button className="btn-primary btn-lg" onClick={() => act(barberApi.start(me.id), 'Service started')}><Play size={18} />Start</button>
                      <button className="btn-secondary btn-lg" onClick={() => act(barberApi.absent(me.id), `${cur.code} not here — ${l.policy.graceMinutes} min grace given`)}><UserX size={18} />Not here</button>
                    </>
                  ) : (
                    <button className="btn-primary btn-lg col-span-2" onClick={() => act(barberApi.complete(me.id), 'Done!')}><Check size={18} />Complete</button>
                  )}
                </div>
              </div>
            )}
            {undo && undoLeft > 0 && (
              <button className="btn-ghost btn-sm mt-3 w-full" onClick={() => act(barberApi.undo(me.id), 'Undone')}><RotateCcw size={14} />Undo “{undo.label}” ({undoLeft}s)</button>
            )}
          </div>
        )}

        <div className="flex gap-2 overflow-x-auto">
          {team.filter((x) => x.id !== me.id && s.barbers[x.id]?.locationId === l.id && s.barbers[x.id].status !== 'offline').map((x) => {
            const bl = s.barbers[x.id];
            const t = bl.ticketId ? s.tickets.find((y) => y.id === bl.ticketId) : undefined;
            return (
              <div key={x.id} className="card shrink-0 px-3 py-2 text-xs">
                <div className="font-medium">{x.name.split(' ')[0]}</div>
                <div className="text-slate-500">{bl.status}{t ? ` · ${t.code}` : ''}{bl.status === 'break' && bl.breakUntil ? ` → ${fmtTime(bl.breakUntil)}` : ''}</div>
              </div>
            );
          })}
        </div>

        <div className="card" >
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <div className="text-sm font-semibold">Shared queue · {queue.length} waiting</div>
            <button className="btn-secondary btn-sm" onClick={() => setWalkIn(true)}><Plus size={14} />Walk-in</button>
          </div>
          <ul className="divide-y divide-slate-100">
            {queue.map((t) => {
              const p = proj.get(t.id);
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
                      {t.arrived ? <span className="text-emerald-700">here</span> : t.summonedAt ? <span className="text-amber-700">summoned · {grace}′ grace left</span> : t.onTheWayAt ? <span className="text-sky-700">on the way, ETA {fmtTime(t.expectedArrival!)}</span> : <span>not here yet</span>}
                      {p?.start ? ` · est. ${fmtTime(p.start)}` : ' · may not be reached today'}
                      {t.flags.includes('unreachable') && <span className="text-rose-600"> · unreachable, call them</span>}
                    </div>
                  </div>
                  <div className="flex gap-1">
                    {!t.arrived && <button title="Confirm arrival" className="btn-secondary btn-sm" onClick={() => act(barberApi.arrived(me.id, t.id), `${t.code} marked as here`)}><UserCheck size={14} /></button>}
                    {onHere && live.status === 'available' && t.arrived && <button title="Serve out of order" className="btn-secondary btn-sm" onClick={() => act(barberApi.callNext(me.id, { ticketId: t.id }), `Calling ${t.code}`)}><Scissors size={14} /></button>}
                    <button title="Move back 3 places" className="btn-secondary btn-sm" onClick={() => act(barberApi.requeue(t.id), `${t.code} moved back`)}><ArrowDown size={14} /></button>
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
          <ActivityLog locationId={l.id} limit={12} kinds={false} />
        </div>
      </div>

      <WalkInModal open={walkIn} onClose={() => setWalkIn(false)} locationId={l.id} businessId={b.id} />
      <Confirm open={!!hold} onClose={() => setHold(null)} title="Reservation due soon" body={<>{hold}<br /><br />Serve the walk-in anyway? The booked customer may wait.</>} confirmLabel="Serve anyway" onConfirm={() => callNext(true)} />
      <Confirm open={!!cancelT} onClose={() => setCancelT(null)} title={`Cancel ${cancelT?.code}?`} needReason="Reason (sent to the customer)" danger confirmLabel="Cancel ticket" onConfirm={(r) => cancelT && act(barberApi.cancel(cancelT.id, r), 'Ticket cancelled')} />
    </div>
  );
}

function WalkInModal({ open, onClose, locationId, businessId }: { open: boolean; onClose: () => void; locationId: string; businessId: string }) {
  const s = useSim();
  const services = s.services.filter((x) => x.businessId === businessId && x.active);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [svc, setSvc] = useState<string[]>([]);
  const [party, setParty] = useState(1);
  return (
    <Modal open={open} onClose={onClose} title="Add walk-in" footer={<button className="btn-primary" disabled={!name.trim() || !svc.length} onClick={async () => {
      const t = await act(barberApi.walkIn({ locationId, mode: 'onsite', name, phone: phone || undefined, partySize: party, serviceIds: svc }), (r) => `Ticket ${r.code} — tell the customer their number`);
      if (t) { setName(''); setPhone(''); setSvc([]); setParty(1); onClose(); }
    }}>Add to queue</button>}>
      <div className="space-y-3">
        <Field label="Name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
        <Field label="Phone (optional — for WhatsApp/SMS updates)"><input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
        <div className="flex flex-wrap gap-1.5">
          {services.map((x) => <button key={x.id} className={svc.includes(x.id) ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'} onClick={() => setSvc(svc.includes(x.id) ? svc.filter((y) => y !== x.id) : [...svc, x.id])}>{x.name} · {x.durationMin}′</button>)}
        </div>
        <Field label="Group size"><input type="number" min={1} max={6} className="input w-24" value={party} onChange={(e) => setParty(Number(e.target.value))} /></Field>
      </div>
    </Modal>
  );
}

export { inMins };

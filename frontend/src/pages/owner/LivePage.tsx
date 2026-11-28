import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDown, CheckCircle2, Circle, ExternalLink, Monitor, PauseCircle, Plus, Power, QrCode, Scissors, UserCheck, UserX } from 'lucide-react';
import { api } from '../../api/client';
import { useApi, useLive, useNow } from '../../lib/hooks';
import { MIN, dayKey, fmtTime, money } from '../../lib/util';
import { shiftFor } from '../../lib/shifts';
import { useBiz } from './OwnerApp';
import { WalkInModal } from '../barber/BarberApp';
import { Badge, Card, Confirm, Empty, PageHeader, Stat, Toggle, act, cx } from '../../components/ui/ui';
import type { StaffTicket, StaffView } from '../staffTypes';
import { KpiDetails, type Kpi } from './KpiDetails';
import { TicketQRModal } from '../../components/TicketQRModal';

export function useLocPicker() {
  const { b } = useBiz();
  const locs = b.locations;
  const [id, setId] = useState(locs[0]?.id);
  const l = locs.find((x) => x.id === id) ?? locs[0];
  const picker = locs.length > 1 && (
    <div className="flex gap-1 rounded-lg bg-slate-100 p-1">
      {locs.map((x) => <button key={x.id} onClick={() => setId(x.id)} className={cx('rounded-md px-3 py-1 text-sm', x.id === l?.id ? 'bg-white font-medium shadow-sm' : 'text-slate-600')}>{x.name}</button>)}
    </div>
  );
  return { l, locs, picker };
}

export default function LivePage() {
  const { b, plan, team, api: root, reload: reloadBiz } = useBiz();
  const { l, picker } = useLocPicker();
  const q = l ? `${root}/locations/${l.id}/queue` : null;
  const { data: v, reload } = useApi<StaffView>(q);
  useLive(l?.id, reload);
  const now = useNow(v?.now);
  const [closeOpen, setCloseOpen] = useState(false);
  const [walkIn, setWalkIn] = useState(false);
  const [cancelT, setCancelT] = useState<StaffTicket | null>(null);
  const [qrT, setQrT] = useState<StaffTicket | null>(null);
  const [kpi, setKpi] = useState<Kpi | null>(null);
  if (!l) return <Empty>No locations</Empty>;
  if (!v || v.location.id !== l.id) return <Empty>Loading…</Empty>;
  const run = async (p: Promise<unknown>, msg: string) => { if (await act(p.then(() => true), msg)) { await reload(); } };
  const key = dayKey(now);
  const loc = v.location;
  const pos = (id: string) => v.projection[id]?.position ?? 999;
  const today = v.tickets.filter((t) => t.date === key);
  const waiting = today.filter((t) => t.status === 'waiting').sort((a, c) => pos(a.id) - pos(c.id));
  const done = today.filter((t) => t.status === 'done');
  const noShowList = today.filter((t) => t.status === 'no_show');
  const noShows = noShowList.length;
  const inService = today.filter((t) => t.status === 'serving' || t.status === 'called');
  const avgWait = done.length ? Math.round(done.reduce((a, t) => a + Math.max(0, ((t.startedAt ?? 0) - (t.arrivedAt ?? t.createdAt)) / MIN), 0) / done.length) : 0;
  const svcName = (t: StaffTicket) => v.services.filter((x) => t.serviceIds.includes(x.id)).map((x) => x.name).join(' + ');
  const closedToday = !!loc.closure && loc.closure.date === key;

  const checklist = [
    { label: 'Add your services and prices', done: b.services.length > 0, to: 'services' },
    { label: 'Invite at least one barber', done: team.some((x) => x.role === 'barber'), to: 'team' },
    { label: 'Print your QR code / share your link', done: v.tickets.length > 0 || done.length > 0, to: 'links' },
    { label: 'Subscribe with Mobile Money', done: b.subscription?.status === 'active', to: 'billing' },
  ];

  return (
    <div className="space-y-4">
      <PageHeader title="Live operations" sub={`${loc.name} · ${closedToday ? `closed today (${loc.closure?.reason})` : v.open ? `open until ${fmtTime(v.hoursToday!.close)}` : v.hoursToday ? `closed · hours ${fmtTime(v.hoursToday.open)}–${fmtTime(v.hoursToday.close)}` : 'closed today'}`} actions={<>
        {picker}
        <a className="btn-secondary" href={`/barber/${loc.id}`} target="_blank" rel="noreferrer"><Scissors size={14} />Barber screen<ExternalLink size={12} /></a>
        {plan.features.tv && <a className="btn-secondary" href={`/tv/${b.slug}/${loc.slug}`} target="_blank" rel="noreferrer"><Monitor size={14} />TV</a>}
      </>} />

      {checklist.some((c) => !c.done) && (
        <Card title="Getting started">
          <ul className="grid gap-2 sm:grid-cols-2">
            {checklist.map((c) => (
              <li key={c.label} className="flex items-center gap-2 text-sm">
                {c.done ? <CheckCircle2 size={16} className="text-emerald-600" /> : <Circle size={16} className="text-slate-300" />}
                {!c.done ? <Link className="text-brand-700 hover:underline" to={`/owner/${b.id}/${c.to}`}>{c.label}</Link> : <span className="text-slate-400 line-through">{c.label}</span>}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
        <Stat label="Waiting" value={waiting.length} sub={`${waiting.filter((t) => t.arrived).length} at the shop`} onClick={() => setKpi('waiting')} />
        <Stat label="In service" value={inService.length} onClick={() => setKpi('serving')} />
        <Stat label="Served today" value={done.length} tone="green" onClick={() => setKpi('served')} />
        <Stat label="Avg wait (in shop)" value={`${avgWait}′`} onClick={() => setKpi('wait')} />
        <Stat label="No-shows" value={noShows} tone={noShows > 2 ? 'red' : undefined} onClick={() => setKpi('noshow')} />
        <Stat label="Revenue (est.)" value={money(done.reduce((a, t) => a + t.price, 0))} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title={`Queue · ${waiting.length}`} pad={false} actions={<button className="btn-secondary btn-sm" onClick={() => setWalkIn(true)}><Plus size={14} />Walk-in</button>}>
            <div className="table-wrap">
              <table className="tbl">
                <thead><tr><th>#</th><th>Ticket</th><th>Customer</th><th>Type</th><th>Status</th><th>Est. start</th><th /></tr></thead>
                <tbody>
                  {waiting.map((t) => {
                    const p = v.projection[t.id];
                    return (
                      <tr key={t.id}>
                        <td className="text-slate-400">{p?.position}</td>
                        <td className="font-semibold">{t.code}</td>
                        <td><div>{t.name}{t.partySize > 1 ? ` +${t.partySize - 1}` : ''}</div><div className="text-xs text-slate-500">{svcName(t)}</div></td>
                        <td>{t.type === 'reservation' ? <Badge tone={t.protected ? 'violet' : 'slate'}>{t.protected ? fmtTime(t.scheduledStart!) : 'late booking'}</Badge> : <Badge>{t.type}</Badge>}</td>
                        <td>{t.arrived ? <Badge tone="green">here</Badge> : t.summonedAt ? <Badge tone="amber">summoned</Badge> : t.onTheWayAt ? <Badge tone="blue">on the way</Badge> : <Badge>away</Badge>}{t.flags.includes('unreachable') && <Badge tone="red" className="ml-1">unreachable</Badge>}</td>
                        <td className={cx(p?.atRisk && 'text-rose-600')}>{p?.start ? fmtTime(p.start) : 'beyond closing'}</td>
                        <td className="whitespace-nowrap">
                          {!t.arrived && <button title="Confirm arrival" className="btn-ghost btn-sm" onClick={() => run(api.post(`${q}/tickets/${t.id}/arrived`), 'Marked as here')}><UserCheck size={14} /></button>}
                          <button title="Move back" className="btn-ghost btn-sm" onClick={() => run(api.post(`${q}/tickets/${t.id}/requeue`), 'Moved back')}><ArrowDown size={14} /></button>
                          <button title="Show ticket QR (customer lost their ticket)" className="btn-ghost btn-sm" onClick={() => setQrT(t)}><QrCode size={14} /></button>
                          <button title="Cancel" className="btn-ghost btn-sm text-rose-600" onClick={() => setCancelT(t)}><UserX size={14} /></button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {!waiting.length && <Empty>Nobody waiting</Empty>}
            </div>
          </Card>
          <Card title="Activity">
            <ul className="space-y-1.5">
              {v.events.slice(0, 25).map((e) => <li key={e.id} className={cx('text-xs', e.level === 'error' ? 'text-rose-700' : e.level === 'warn' ? 'text-amber-700' : e.level === 'success' ? 'text-emerald-700' : 'text-slate-600')}><span className="text-slate-400">{fmtTime(Date.parse(e.at))}</span> {e.text}</li>)}
              {!v.events.length && <li className="text-xs text-slate-400">Nothing yet</li>}
            </ul>
          </Card>
        </div>
        <div className="space-y-4">
          <Card title="Barbers">
            <ul className="space-y-2">
              {v.staff.map((x) => {
                const live = x.live;
                const st = live && live.locationId === loc.id ? live.status : 'offline';
                const t = live?.ticketId ? v.tickets.find((y) => y.id === live.ticketId) : undefined;
                const member = team.find((m) => m.id === x.id);
                const sh = member ? shiftFor(member, loc.id, key) : null;
                const absent = member?.absences.find((a) => a.date === key);
                return (
                  <li key={x.id} className="flex items-center justify-between text-sm">
                    <div>
                      <div className="font-medium">{x.name}{x.role === 'owner' && <span className="text-xs text-slate-400"> (owner)</span>}</div>
                      <div className="text-xs text-slate-500">{absent ? `absent: ${absent.reason}` : sh ? `${fmtTime(sh.start)}–${fmtTime(sh.end)}` : 'not scheduled'}{t ? ` · ${t.code}` : ''}{live?.status === 'serving' && t?.startedAt ? ` · ${Math.floor((now - t.startedAt) / MIN)}′/${t.expectedMin}′` : ''}</div>
                    </div>
                    <Badge tone={st === 'available' ? 'green' : st === 'serving' || st === 'calling' ? 'brand' : st === 'break' ? 'amber' : 'slate'}>{st}</Badge>
                  </li>
                );
              })}
            </ul>
          </Card>
          <Card title="Controls">
            <div className="space-y-3">
              <Toggle checked={loc.paused} onChange={(p) => run(api.post(`${root}/locations/${loc.id}/pause`, { paused: p }), p ? 'Remote joining paused' : 'Remote joining resumed')} label={<span className="flex items-center gap-1"><PauseCircle size={14} />Pause remote joining</span>} />
              {closedToday ? (
                <button className="btn-secondary w-full" onClick={() => run(api.post(`${root}/locations/${loc.id}/reopen`), 'Reopened')}><Power size={14} />Reopen today</button>
              ) : (
                <button className="btn-danger w-full" onClick={() => setCloseOpen(true)}><Power size={14} />Close shop for today</button>
              )}
              <p className="text-[11px] text-slate-500">Closing cancels today's queue with an apology and asks today's bookings to rebook.</p>
              <p className="text-[11px] text-slate-500">Cutting hair yourself? Open the barber screen and clock in.</p>
            </div>
          </Card>
        </div>
      </div>
      <KpiDetails kpi={kpi} onClose={() => setKpi(null)} v={v} now={now} waiting={waiting} inService={inService} done={done} noShows={noShowList} />
      <TicketQRModal url={qrT ? `${q}/tickets/${qrT.id}/link` : null} code={qrT?.code ?? ''} onClose={() => setQrT(null)} />
      <WalkInModal open={walkIn} onClose={() => setWalkIn(false)} view={v} url={`${q}/walkin`} onDone={reload} />
      <Confirm open={closeOpen} onClose={() => setCloseOpen(false)} title={`Close ${loc.name} for today?`} needReason="Reason shown to customers" danger confirmLabel="Close & notify customers" onConfirm={(r) => run(api.post(`${root}/locations/${loc.id}/close-today`, { reason: r }).then(reloadBiz), 'Shop closed — customers notified')} />
      <Confirm open={!!cancelT} onClose={() => setCancelT(null)} title={`Cancel ${cancelT?.code}?`} needReason="Reason (sent to customer)" danger confirmLabel="Cancel ticket" onConfirm={(r) => cancelT && run(api.post(`${q}/tickets/${cancelT.id}/cancel`, { reason: r }), 'Cancelled')} />
    </div>
  );
}

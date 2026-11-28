import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Circle, ExternalLink, Monitor, PauseCircle, Power, Scissors, UserCheck, ArrowDown, UserX } from 'lucide-react';
import { barberApi, ownerApi } from '../../api';
import { useNow } from '../../engine/store';
import { isClosedToday, isOpenNow, project, shiftFor, todayHours } from '../../engine/queue';
import { MIN, dayKey, fmtTime, money } from '../../engine/util';
import type { Ticket } from '../../engine/types';
import { useBiz } from './OwnerApp';
import { ActivityLog } from '../../components/sim/ActivityLog';
import { Badge, Card, Confirm, Empty, PageHeader, Stat, Toggle, act, cx } from '../../components/ui/ui';

export function useLocPicker(bizId: string) {
  const { s } = useBiz();
  const locs = s.locations.filter((l) => l.businessId === bizId && l.status === 'active');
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
  const { s, b, plan } = useBiz();
  const now = useNow();
  const { l, picker } = useLocPicker(b.id);
  const [closeOpen, setCloseOpen] = useState(false);
  const [cancelT, setCancelT] = useState<Ticket | null>(null);
  const proj = useMemo(() => (l ? project(s, l, s.clock.processedTo) : new Map()), [s, l]);
  if (!l) return <Empty>No locations</Empty>;
  const key = dayKey(now);
  const today = s.tickets.filter((t) => t.locationId === l.id && t.date === key);
  const waiting = today.filter((t) => t.status === 'waiting').sort((a, c) => (proj.get(a.id)?.position ?? 999) - (proj.get(c.id)?.position ?? 999));
  const done = today.filter((t) => t.status === 'done');
  const avgWait = done.length ? Math.round(done.reduce((a, t) => a + Math.max(0, ((t.startedAt ?? 0) - (t.arrivedAt ?? t.createdAt)) / MIN), 0) / done.length) : 0;
  const staff = s.staff.filter((x) => x.businessId === b.id && x.status === 'active' && (x.locationIds.includes(l.id) || x.extraShifts.some((e) => e.locationId === l.id && e.date === key)));
  const open = isOpenNow(l, now);
  const h = todayHours(l, now);
  const svcName = (t: Ticket) => s.services.filter((x) => t.serviceIds.includes(x.id)).map((x) => x.name).join(' + ');
  const actor = s.staff.find((x) => x.businessId === b.id && x.role === 'owner');

  const checklist = [
    { label: 'Add your services and prices', done: s.services.some((x) => x.businessId === b.id), to: 'services' },
    { label: 'Review opening hours & queue policy', done: s.events.some((e) => e.businessId === b.id && /updated (hours|policy)/.test(e.text)) || b.source === 'seed', to: 'locations' },
    { label: 'Invite at least one barber', done: s.staff.some((x) => x.businessId === b.id && x.role === 'barber'), to: 'team' },
    { label: 'Print your QR code / share link on WhatsApp', done: b.source === 'seed' || s.tickets.some((t) => t.businessId === b.id), to: 'links' },
    { label: 'Serve your first customer', done: s.tickets.some((t) => t.businessId === b.id && t.status === 'done') || s.dailyStats.some((d) => d.businessId === b.id), to: '' },
    { label: 'Subscribe with Mobile Money', done: b.subscription.status === 'active', to: 'billing' },
  ];
  const showChecklist = checklist.some((c) => !c.done);

  return (
    <div className="space-y-4">
      <PageHeader title="Live operations" sub={`${l.name} · ${isClosedToday(l, now) ? `closed today (${l.closure?.reason})` : open ? `open until ${fmtTime(h!.close)}` : h ? `closed · hours ${fmtTime(h.open)}–${fmtTime(h.close)}` : 'closed today'}`} actions={<>
        {picker}
        <a className="btn-secondary" href={`/barber/${l.id}`} target="_blank" rel="noreferrer"><Scissors size={14} />Barber app<ExternalLink size={12} /></a>
        {plan.features.tv && <a className="btn-secondary" href={`/tv/${l.id}`} target="_blank" rel="noreferrer"><Monitor size={14} />TV</a>}
      </>} />

      {showChecklist && (
        <Card title="Getting started">
          <ul className="grid gap-2 sm:grid-cols-2">
            {checklist.map((c) => (
              <li key={c.label} className="flex items-center gap-2 text-sm">
                {c.done ? <CheckCircle2 size={16} className="text-emerald-600" /> : <Circle size={16} className="text-slate-300" />}
                {c.to && !c.done ? <Link className="text-brand-700 hover:underline" to={`/owner/${b.id}/${c.to}`}>{c.label}</Link> : <span className={cx(c.done && 'text-slate-400 line-through')}>{c.label}</span>}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
        <Stat label="Waiting" value={waiting.length} sub={`${waiting.filter((t) => t.arrived).length} at the shop`} />
        <Stat label="In service" value={today.filter((t) => t.status === 'serving' || t.status === 'called').length} />
        <Stat label="Served today" value={done.length} tone="green" />
        <Stat label="Avg wait (in shop)" value={`${avgWait}′`} />
        <Stat label="No-shows" value={today.filter((t) => t.status === 'no_show').length} tone={today.filter((t) => t.status === 'no_show').length > 2 ? 'red' : undefined} />
        <Stat label="Revenue (est.)" value={money(done.reduce((a, t) => a + t.price, 0))} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title={`Queue · ${waiting.length}`} pad={false}>
            <div className="table-wrap">
              <table className="tbl">
                <thead><tr><th>#</th><th>Ticket</th><th>Customer</th><th>Type</th><th>Status</th><th>Est. start</th><th /></tr></thead>
                <tbody>
                  {waiting.map((t) => {
                    const p = proj.get(t.id);
                    return (
                      <tr key={t.id}>
                        <td className="text-slate-400">{p?.position}</td>
                        <td className="font-semibold">{t.code}</td>
                        <td><div>{t.name}{t.partySize > 1 ? ` +${t.partySize - 1}` : ''}</div><div className="text-xs text-slate-500">{svcName(t)}</div></td>
                        <td>{t.type === 'reservation' ? <Badge tone={t.protected ? 'violet' : 'slate'}>{t.protected ? fmtTime(t.scheduledStart!) : 'late booking'}</Badge> : <Badge>{t.type}</Badge>}</td>
                        <td>{t.arrived ? <Badge tone="green">here</Badge> : t.summonedAt ? <Badge tone="amber">summoned</Badge> : t.onTheWayAt ? <Badge tone="blue">on the way</Badge> : <Badge>away</Badge>}{t.flags.includes('unreachable') && <Badge tone="red" className="ml-1">unreachable</Badge>}</td>
                        <td className={cx(p?.atRisk && 'text-rose-600')}>{p?.start ? fmtTime(p.start) : 'beyond closing'}</td>
                        <td className="whitespace-nowrap">
                          {!t.arrived && <button title="Confirm arrival" className="btn-ghost btn-sm" onClick={() => act(barberApi.confirmArrival(t.id), 'Marked as here')}><UserCheck size={14} /></button>}
                          <button title="Move back" className="btn-ghost btn-sm" onClick={() => act(barberApi.requeue(t.id), 'Moved back')}><ArrowDown size={14} /></button>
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
          <Card title="Activity"><ActivityLog businessId={b.id} locationId={l.id} limit={25} /></Card>
        </div>
        <div className="space-y-4">
          <Card title="Barbers">
            <ul className="space-y-2">
              {staff.map((x) => {
                const live = s.barbers[x.id];
                const st = live && live.locationId === l.id ? live.status : 'offline';
                const t = live?.ticketId ? s.tickets.find((y) => y.id === live.ticketId) : undefined;
                const sh = shiftFor(x, l.id, key);
                const absent = x.absences.find((a) => a.date === key);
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
              <Toggle checked={l.paused} onChange={(v) => act(ownerApi.updateLocation(l.id, { paused: v }), v ? 'Remote joining paused' : 'Remote joining resumed')} label={<span className="flex items-center gap-1"><PauseCircle size={14} />Pause remote joining</span>} />
              {isClosedToday(l, now) ? (
                <button className="btn-secondary w-full" onClick={() => act(ownerApi.reopenToday(l.id), 'Reopened')}><Power size={14} />Reopen today</button>
              ) : (
                <button className="btn-danger w-full" onClick={() => setCloseOpen(true)}><Power size={14} />Close shop for today</button>
              )}
              <p className="text-[11px] text-slate-500">Closing cancels today's queue with an apology and asks today's bookings to rebook.</p>
              {actor && <p className="text-[11px] text-slate-500">Want to cut hair yourself? Open the barber app and pick <b>{actor.name}</b>.</p>}
            </div>
          </Card>
        </div>
      </div>
      <Confirm open={closeOpen} onClose={() => setCloseOpen(false)} title={`Close ${l.name} for today?`} needReason="Reason shown to customers" danger confirmLabel="Close & notify customers" onConfirm={(r) => act(ownerApi.closeToday(l.id, r), 'Shop closed — customers notified')} />
      <Confirm open={!!cancelT} onClose={() => setCancelT(null)} title={`Cancel ${cancelT?.code}?`} needReason="Reason (sent to customer)" danger confirmLabel="Cancel ticket" onConfirm={(r) => cancelT && act(ownerApi.cancelTicket(cancelT.id, r), 'Cancelled')} />
    </div>
  );
}

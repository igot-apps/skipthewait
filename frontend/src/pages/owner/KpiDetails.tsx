// Popup behind each Live operations KPI card: the tickets that make up the number, with their details.
import { MIN, fmtTime, money } from '../../lib/util';
import { Badge, Empty, Modal, cx } from '../../components/ui/ui';
import type { StaffTicket, StaffView } from '../staffTypes';

export type Kpi = 'waiting' | 'serving' | 'served' | 'wait' | 'noshow';

const mins = (a?: number, b?: number) => (a && b ? Math.max(0, Math.round((b - a) / MIN)) : null);
/** Time in the shop before the cut started (from arrival, or from joining if never checked in). */
const waitMin = (t: StaffTicket) => mins(t.arrivedAt ?? t.createdAt, t.startedAt);

export function KpiDetails({ kpi, onClose, v, now, waiting, inService, done, noShows }: {
  kpi: Kpi | null; onClose: () => void; v: StaffView; now: number;
  waiting: StaffTicket[]; inService: StaffTicket[]; done: StaffTicket[]; noShows: StaffTicket[];
}) {
  const svc = (t: StaffTicket) => v.services.filter((x) => t.serviceIds.includes(x.id)).map((x) => x.name).join(' + ') || '—';
  const barber = (t: StaffTicket) => v.staff.find((s) => s.id === t.barberId)?.name ?? '—';
  const who = (t: StaffTicket) => `${t.name}${t.partySize > 1 ? ` +${t.partySize - 1}` : ''}`;
  const typeBadge = (t: StaffTicket) => <Badge tone={t.type === 'reservation' ? 'violet' : t.type === 'walkin' ? 'slate' : 'blue'}>{t.type === 'walkin' ? 'walk-in' : t.type}</Badge>;

  const titles: Record<Kpi, string> = {
    waiting: `Waiting · ${waiting.length}`, serving: `In service · ${inService.length}`, served: `Served today · ${done.length}`,
    wait: 'Average wait (in shop)', noshow: `No-shows today · ${noShows.length}`,
  };

  let body: React.ReactNode = null;
  if (kpi === 'waiting') {
    body = <Rows empty="Nobody is waiting">{waiting.map((t) => {
      const p = v.projection[t.id];
      return (
        <Row key={t.id} code={t.code} lead={p?.position ? `#${p.position}` : undefined}
          title={who(t)} sub={svc(t)}
          right={<>{t.arrived ? <Badge tone="green">here</Badge> : t.summonedAt ? <Badge tone="amber">summoned</Badge> : t.onTheWayAt ? <Badge tone="blue">on the way</Badge> : <Badge>away</Badge>}</>}
          meta={[typeBadge(t), `joined ${fmtTime(t.createdAt)}`, t.arrivedAt && `here since ${fmtTime(t.arrivedAt)}`, p?.start ? <span className={cx(p.atRisk && 'text-rose-600')}>starts ≈ {fmtTime(p.start)}</span> : 'beyond closing', t.requeues > 0 && `moved back ${t.requeues}×`, t.flags.includes('unreachable') && <span className="text-rose-600">unreachable</span>]} />
      );
    })}</Rows>;
  } else if (kpi === 'serving') {
    body = <Rows empty="No one is in the chair right now">{inService.map((t) => {
      const el = mins(t.startedAt, now);
      return (
        <Row key={t.id} code={t.code} title={who(t)} sub={`${svc(t)} · ${barber(t)}`}
          right={t.status === 'called' ? <Badge tone="amber">called</Badge> : <Badge tone="brand">in chair</Badge>}
          meta={[t.status === 'called' && t.calledAt && `called ${fmtTime(t.calledAt)}`, t.startedAt && `started ${fmtTime(t.startedAt)}`, el != null && <span className={cx(el > t.expectedMin && 'text-amber-700')}>{el}′ of {t.expectedMin}′</span>, money(t.price)]} />
      );
    })}</Rows>;
  } else if (kpi === 'served') {
    const total = done.reduce((a, t) => a + t.price, 0);
    body = (
      <>
        <Summary items={[['Customers', done.length], ['Revenue (est.)', money(total)], ['Avg cut', `${avg(done.map((t) => t.actualMin ?? mins(t.startedAt, t.completedAt)))}′`]]} />
        <Rows empty="No one served yet today">{[...done].sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0)).map((t) => (
          <Row key={t.id} code={t.code} title={who(t)} sub={`${svc(t)} · ${barber(t)}`} right={<span className="text-sm font-medium">{money(t.price)}</span>}
            meta={[typeBadge(t), t.completedAt && `done ${fmtTime(t.completedAt)}`, `waited ${waitMin(t) ?? '—'}′`, `cut ${t.actualMin ?? mins(t.startedAt, t.completedAt) ?? '—'}′`]} />
        ))}</Rows>
      </>
    );
  } else if (kpi === 'wait') {
    const rows = done.map((t) => ({ t, w: waitMin(t) })).filter((x): x is { t: StaffTicket; w: number } => x.w != null).sort((a, b) => b.w - a.w);
    const ws = rows.map((x) => x.w);
    const sorted = [...ws].sort((a, b) => a - b);
    body = (
      <>
        <Summary items={[['Average', `${avg(ws)}′`], ['Median', `${sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0}′`], ['Longest', `${sorted.length ? sorted[sorted.length - 1] : 0}′`], ['Over 30′', ws.filter((w) => w > 30).length]]} />
        <p className="mb-2 text-xs text-slate-500">Wait = time from arriving at the shop (or joining, for walk-ins) until the cut started. Longest first.</p>
        <Rows empty="No completed customers yet today">{rows.map(({ t, w }) => (
          <Row key={t.id} code={t.code} title={who(t)} sub={`${svc(t)} · ${barber(t)}`}
            right={<span className={cx('text-sm font-semibold', w > 30 ? 'text-rose-600' : w > 15 ? 'text-amber-600' : 'text-emerald-600')}>{w}′</span>}
            meta={[typeBadge(t), `${t.arrivedAt ? 'arrived' : 'joined'} ${fmtTime(t.arrivedAt ?? t.createdAt)}`, t.startedAt && `started ${fmtTime(t.startedAt)}`]} />
        ))}</Rows>
      </>
    );
  } else if (kpi === 'noshow') {
    body = <Rows empty="No no-shows today">{noShows.map((t) => (
      <Row key={t.id} code={t.code} title={who(t)} sub={t.phone || 'no phone'} right={typeBadge(t)}
        meta={[`joined ${fmtTime(t.createdAt)}`, t.summonedAt && `summoned ${fmtTime(t.summonedAt)}`, t.requeues > 0 && `moved back ${t.requeues}× first`, t.cancelReason, t.flags.includes('unreachable') && <span className="text-rose-600">unreachable</span>]} />
    ))}</Rows>;
  }

  return <Modal open={!!kpi} onClose={onClose} title={kpi ? titles[kpi] : ''} wide>{body}</Modal>;
}

function avg(xs: (number | null | undefined)[]) {
  const n = xs.filter((x): x is number => x != null);
  return n.length ? Math.round(n.reduce((a, b) => a + b, 0) / n.length) : 0;
}

function Summary({ items }: { items: [string, React.ReactNode][] }) {
  return (
    <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
      {items.map(([k, val]) => <div key={k} className="rounded-lg bg-slate-50 px-3 py-2"><div className="text-[11px] text-slate-500">{k}</div><div className="font-semibold">{val}</div></div>)}
    </div>
  );
}

function Rows({ children, empty }: { children: React.ReactNode[]; empty: string }) {
  return children.length ? <ul className="divide-y divide-slate-100">{children}</ul> : <Empty>{empty}</Empty>;
}

function Row({ code, lead, title, sub, right, meta }: { code: string; lead?: string; title: string; sub: string; right: React.ReactNode; meta: React.ReactNode[] }) {
  return (
    <li className="flex items-start gap-3 py-2.5">
      <div className="w-14 shrink-0">
        <div className="font-semibold">{code}</div>
        {lead && <div className="text-[11px] text-slate-400">{lead}</div>}
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{title}</div>
        <div className="truncate text-xs text-slate-500">{sub}</div>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500">
          {meta.filter(Boolean).map((m, i) => <span key={i}>{m}</span>)}
        </div>
      </div>
      <div className="shrink-0">{right}</div>
    </li>
  );
}

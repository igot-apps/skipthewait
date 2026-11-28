import { useMemo } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useNow, useSim } from '../engine/store';
import { blockedReason, planOf } from '../engine/ctx';
import { estimateNewJoin, isOpenNow, project } from '../engine/queue';
import { fmtTime, inMins } from '../engine/util';
import { QR } from './owner/OwnerPages';

export default function TvDisplay() {
  const { locId } = useParams();
  const s = useSim();
  const now = useNow();
  const l = s.locations.find((x) => x.id === locId);
  const b = l && s.businesses.find((x) => x.id === l.businessId);
  const proj = useMemo(() => (l ? project(s, l, s.clock.processedTo) : new Map()), [s, l]);
  if (!l || !b) return <div className="p-8">Display not found</div>;
  const plan = planOf(s, b);
  const blocked = blockedReason(s, b) ?? (!plan.features.tv ? 'TV display is available on Pro and Business plans.' : null);
  const serving = Object.values(s.barbers).filter((x) => x.locationId === l.id && x.ticketId).map((x) => ({ barber: s.staff.find((y) => y.id === x.staffId)!, t: s.tickets.find((y) => y.id === x.ticketId)!, calling: x.status === 'calling' })).filter((x) => x.t);
  const next = s.tickets.filter((t) => t.locationId === l.id && t.status === 'waiting').sort((a, c) => (proj.get(a.id)?.position ?? 999) - (proj.get(c.id)?.position ?? 999)).slice(0, 8);
  const est = isOpenNow(l, now) ? estimateNewJoin(s, l, now, 30) : null;
  const url = `${window.location.origin}/s/${b.slug}/${l.slug}`;
  const ann = s.announcements.find((a) => a.active && (a.audience === 'customers' || a.audience === 'all'));
  return (
    <div className="flex min-h-screen flex-col bg-white text-slate-900">
      <div className="flex items-center justify-between px-8 py-5 text-white" style={{ background: b.brandColor }}>
        <div>
          <div className="text-3xl font-bold">{b.name}</div>
          <div className="text-lg opacity-90">{l.name}</div>
        </div>
        <div className="text-right">
          <div className="text-4xl font-semibold tabular-nums">{fmtTime(now)}</div>
          <Link to="/" className="text-xs opacity-70">exit display</Link>
        </div>
      </div>
      {blocked ? <div className="grid flex-1 place-items-center text-2xl text-slate-500">{blocked}</div> : (
        <div className="grid flex-1 gap-6 p-8 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <div className="mb-3 text-xl font-semibold uppercase tracking-wide text-slate-500">Now serving</div>
            <div className="grid gap-4 sm:grid-cols-2">
              {serving.map((x) => (
                <div key={x.barber.id} className={`rounded-2xl border-4 p-5 ${x.calling ? 'pulse-ring border-brand-500 bg-brand-50' : 'border-slate-200'}`}>
                  <div className="text-6xl font-black tracking-tight">{x.t.code}</div>
                  <div className="mt-1 text-xl">{x.calling ? '➜ ' : ''}{x.barber.name.split(' ')[0]}'s chair</div>
                </div>
              ))}
              {!serving.length && <div className="text-2xl text-slate-400">Chairs are free — come on in!</div>}
            </div>
            <div className="mb-3 mt-8 text-xl font-semibold uppercase tracking-wide text-slate-500">Up next</div>
            <div className="flex flex-wrap gap-3">
              {next.map((t, i) => (
                <div key={t.id} className={`rounded-xl px-5 py-3 text-3xl font-bold ${i === 0 ? 'bg-slate-900 text-white' : 'bg-slate-100'}`}>
                  {t.code}
                  <span className="ml-2 text-base font-normal opacity-70">{t.arrived ? '' : t.summonedAt ? 'please come in' : 'on the way'}</span>
                </div>
              ))}
              {!next.length && <div className="text-xl text-slate-400">No one waiting</div>}
            </div>
          </div>
          <div className="flex flex-col items-center justify-center rounded-2xl bg-slate-50 p-6 text-center">
            <div className="text-2xl font-semibold">Skip the wait</div>
            <div className="mb-4 text-slate-600">Scan to join — we'll alert you on WhatsApp</div>
            <QR text={url} size={220} />
            <div className="mt-4 text-lg">{est?.start ? <>Current wait ≈ <b>{inMins(est.start, now)} min</b></> : isOpenNow(l, now) ? 'Fully booked for today' : 'Closed'}</div>
          </div>
        </div>
      )}
      {ann && <div className="bg-slate-900 px-8 py-3 text-lg text-white">{ann.title} — {ann.body}</div>}
    </div>
  );
}

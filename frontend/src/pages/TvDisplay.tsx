import { Link, useParams } from 'react-router-dom';
import { useApi, useLive, useNow } from '../lib/hooks';
import { fmtTime, inMins } from '../lib/util';
import { usePlatform } from '../store/platform';
import { QR } from '../components/ui/QR';
import type { PublicLocation } from './customer/types';

/** "Now serving" screen for the shop wall. Public: it shows only ticket codes and barber first names. */
export default function TvDisplay() {
  const { slug, locSlug } = useParams();
  const { data: v, error, reload } = useApi<PublicLocation>(`/api/queue/shops/${slug}/${locSlug}`);
  useLive(v?.location.id, reload);
  const now = useNow(v?.now);
  const ann = usePlatform((p) => p.settings.announcements).find((a) => a.active && (a.audience === 'customers' || a.audience === 'all'));
  if (error) return <div className="p-8 text-xl">{error}</div>;
  if (!v) return <div className="p-8 text-xl text-slate-400">Loading…</div>;
  const blocked = v.unavailable ?? (!v.business.features.tv ? 'TV display is not included in this plan.' : null);
  const url = `${window.location.origin}/s/${slug}/${locSlug}`;
  return (
    <div className="flex min-h-screen flex-col bg-white text-slate-900">
      <div className="flex items-center justify-between bg-brand-600 px-8 py-5 text-white">
        <div>
          <div className="text-3xl font-bold">{v.business.name}</div>
          <div className="text-lg opacity-90">{v.location.name}</div>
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
              {v.serving.map((x) => (
                <div key={x.code} className={`rounded-2xl border-4 p-5 ${x.calling ? 'pulse-ring border-brand-500 bg-brand-50' : 'border-slate-200'}`}>
                  <div className="text-6xl font-black tracking-tight">{x.code}</div>
                  <div className="mt-1 text-xl">{x.calling ? '➜ ' : ''}{x.barber}'s chair</div>
                </div>
              ))}
              {!v.serving.length && <div className="text-2xl text-slate-400">{v.open ? 'Chairs are free — come on in!' : 'Closed'}</div>}
            </div>
            <div className="mb-3 mt-8 text-xl font-semibold uppercase tracking-wide text-slate-500">Up next</div>
            <div className="flex flex-wrap gap-3">
              {v.next.map((t, i) => (
                <div key={t.code} className={`rounded-xl px-5 py-3 text-3xl font-bold ${i === 0 ? 'bg-slate-900 text-white' : 'bg-slate-100'}`}>
                  {t.code}
                  <span className="ml-2 text-base font-normal opacity-70">{t.arrived ? '' : t.summoned ? 'please come in' : 'on the way'}</span>
                </div>
              ))}
              {!v.next.length && <div className="text-xl text-slate-400">No one waiting</div>}
            </div>
          </div>
          <div className="flex flex-col items-center justify-center rounded-2xl bg-slate-50 p-6 text-center">
            <div className="text-2xl font-semibold">Skip the wait</div>
            <div className="mb-4 text-slate-600">Scan to join — we'll alert you when it's your turn</div>
            <QR text={url} size={220} />
            <div className="mt-4 text-lg">{v.estimate?.start ? <>Current wait ≈ <b>{inMins(v.estimate.start, now)} min</b></> : v.open ? 'Fully booked for today' : 'Closed'}</div>
          </div>
        </div>
      )}
      {ann && <div className="bg-slate-900 px-8 py-3 text-lg text-white">{ann.title} — {ann.body}</div>}
    </div>
  );
}

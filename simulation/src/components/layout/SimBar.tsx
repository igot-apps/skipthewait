import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ChevronDown, Crown, ExternalLink, FastForward, Headset, Monitor, Pause, Play, Scissors, SlidersHorizontal, Smartphone, Store, UserPlus } from 'lucide-react';
import { setClock, useNow, useSim, leaderStatus } from '../../engine/store';
import { useSession } from '../../store/session';
import { DAY, HOUR, MIN, fmtDate, fmtTime } from '../../engine/util';
import { cx } from '../ui/ui';
import { ControlPanel } from '../sim/ControlPanel';

const SPEEDS = [1, 5, 20, 60, 300];

export function SimBar() {
  const s = useSim();
  const now = useNow(500);
  const nav = useNavigate();
  const loc = useLocation();
  const session = useSession();
  const [menu, setMenu] = useState(false);
  const [panel, setPanel] = useState(false);
  const [bizPick, setBizPick] = useState(s.businesses[0]?.id ?? '');

  const roleLabel: Record<string, string> = { platform_owner: 'Platform Owner', support_agent: 'Support Agent', business_owner: 'Business Owner', barber: 'Barber', customer: 'Customer', public: 'Visitor' };
  const isTv = loc.pathname.startsWith('/tv');

  const go = (path: string, newTab: boolean) => {
    setMenu(false);
    if (newTab) window.open(path, '_blank');
    else nav(path);
  };

  const Item = ({ icon, label, sub, path }: { icon: React.ReactNode; label: string; sub?: string; path: string }) => (
    <div className="flex items-center gap-1">
      <button className="flex flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-slate-100" onClick={() => go(path, false)}>
        <span className="text-slate-500">{icon}</span>
        <span>
          <span className="block text-sm font-medium">{label}</span>
          {sub && <span className="block text-[11px] text-slate-500">{sub}</span>}
        </span>
      </button>
      <button title="Open in a new tab (tabs stay in sync)" className="btn-ghost btn-sm" onClick={() => go(path, true)}><ExternalLink size={14} /></button>
    </div>
  );

  const biz = s.businesses.find((b) => b.id === bizPick);
  const bizLocs = s.locations.filter((l) => l.businessId === bizPick && l.status === 'active');

  if (isTv) return null;
  return (
    <>
      <div className="sticky top-0 z-30 border-b border-slate-800 bg-slate-900 text-slate-100">
        <div className="flex h-12 items-center gap-2 px-3">
          <div className="flex items-center gap-1.5 font-semibold">
            <span className="grid h-7 w-7 place-items-center rounded-lg bg-brand-600 text-sm">⏱</span>
            <span className="hidden sm:inline">{s.settings.brandName}</span>
            <span className="hidden rounded bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-300 md:inline">Simulation</span>
          </div>

          <div className="relative">
            <button className="flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-700" onClick={() => setMenu((v) => !v)}>
              <span className="hidden text-slate-400 sm:inline">Viewing as</span> {roleLabel[session.role]} <ChevronDown size={14} />
            </button>
            {menu && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setMenu(false)} />
                <div className="absolute left-0 z-50 mt-1 w-[min(92vw,380px)] rounded-xl border border-slate-200 bg-white p-2 text-slate-800 shadow-xl">
                  <div className="px-2 pb-1 pt-1 text-[11px] font-semibold uppercase text-slate-400">Platform</div>
                  <Item icon={<Crown size={16} />} label="Platform Owner (Super Admin)" path="/admin?as=owner" />
                  <Item icon={<Headset size={16} />} label="Support Agent" sub="Limited permissions, audited access" path="/admin?as=support" />
                  <div className="mt-2 border-t border-slate-100 px-2 pb-1 pt-2 text-[11px] font-semibold uppercase text-slate-400">Business</div>
                  <div className="px-2 pb-2">
                    <select className="input py-1.5" value={bizPick} onChange={(e) => setBizPick(e.target.value)}>
                      {s.businesses.map((b) => <option key={b.id} value={b.id}>{b.name} · {b.status === 'suspended' ? 'suspended' : b.subscription.status}</option>)}
                    </select>
                  </div>
                  {biz && <Item icon={<Store size={16} />} label="Business Owner" sub={biz.ownerName} path={`/owner/${biz.id}`} />}
                  {bizLocs.map((l) => <Item key={l.id} icon={<Scissors size={16} />} label={`Barber app · ${l.name}`} sub="Shared queue, pick your name" path={`/barber/${l.id}`} />)}
                  {bizLocs.map((l) => <Item key={'tv' + l.id} icon={<Monitor size={16} />} label={`TV display · ${l.name}`} path={`/tv/${l.id}`} />)}
                  {biz && <Item icon={<Smartphone size={16} />} label="Customer (QR / WhatsApp link)" sub={`/s/${biz.slug}`} path={`/s/${biz.slug}`} />}
                  <div className="mt-2 border-t border-slate-100 pt-2">
                    <Item icon={<Smartphone size={16} />} label="Customer · my tickets & phone" path="/me" />
                    <Item icon={<UserPlus size={16} />} label="Register a new business" sub="Public signup → trial" path="/signup" />
                  </div>
                </div>
              </>
            )}
          </div>

          <div className="ml-auto flex items-center gap-1">
            <div className="hidden text-right leading-tight sm:block">
              <div className="text-sm font-semibold tabular-nums">{fmtTime(now)}</div>
              <div className="text-[10px] text-slate-400">{fmtDate(now)}</div>
            </div>
            <div className="text-sm font-semibold tabular-nums sm:hidden">{fmtTime(now)}</div>
            <button title={s.clock.running ? 'Pause time' : 'Resume time'} className="grid h-8 w-8 place-items-center rounded-lg hover:bg-slate-800" onClick={() => setClock({ running: !s.clock.running })}>
              {s.clock.running ? <Pause size={16} /> : <Play size={16} />}
            </button>
            <select title="Simulation speed" className="hidden rounded-lg bg-slate-800 px-1.5 py-1 text-xs sm:block" value={s.clock.speed} onChange={(e) => setClock({ speed: Number(e.target.value) })}>
              {SPEEDS.map((x) => <option key={x} value={x}>{x}×</option>)}
            </select>
            <button title="Advance 15 minutes" className="hidden h-8 items-center gap-0.5 rounded-lg px-2 text-xs hover:bg-slate-800 md:flex" onClick={() => setClock({ advanceMs: 15 * MIN })}><FastForward size={14} />15m</button>
            <button title="Advance 1 hour" className="hidden h-8 items-center rounded-lg px-2 text-xs hover:bg-slate-800 md:flex" onClick={() => setClock({ advanceMs: HOUR })}>+1h</button>
            <button title="Advance 1 day" className="hidden h-8 items-center rounded-lg px-2 text-xs hover:bg-slate-800 md:flex" onClick={() => setClock({ advanceMs: DAY })}>+1d</button>
            <button className="flex h-8 items-center gap-1 rounded-lg bg-brand-600 px-2.5 text-xs font-medium hover:bg-brand-700" onClick={() => setPanel(true)}>
              <SlidersHorizontal size={14} /> <span className="hidden sm:inline">Control panel</span>
            </button>
            <span title={leaderStatus() ? 'This tab drives the clock' : 'Another tab drives the clock'} className={cx('ml-1 h-2 w-2 rounded-full', leaderStatus() ? 'bg-emerald-400' : 'bg-slate-500')} />
          </div>
        </div>
      </div>
      <ControlPanel open={panel} onClose={() => setPanel(false)} />
    </>
  );
}

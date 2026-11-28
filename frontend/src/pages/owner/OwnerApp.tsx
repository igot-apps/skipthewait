import { createContext, useContext, useEffect, useState } from 'react';
import { Link, Navigate, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { Activity, BarChart3, CalendarDays, CreditCard, Headset, Lock, LogOut, MapPin, QrCode, Scissors, Settings, ShieldAlert, Users } from 'lucide-react';
import { api } from '../../api/client';
import { useApi } from '../../lib/hooks';
import { DAY, fmtDate, fmtTime } from '../../lib/util';
import { useAuth } from '../../store/auth';
import { usePlatform } from '../../store/platform';
import { Shell } from '../../components/layout/Shell';
import { Announcements, MaintenanceGate } from '../../components/layout/Banners';
import { Empty } from '../../components/ui/ui';
import type { BusinessOverview, TeamMember } from '../staffTypes';
import LivePage from './LivePage';
import BookingsPage from './BookingsPage';
import { BillingPage, LinksPage, LocationsPage, ReportsPage, ServicesPage, SettingsPage, SupportPage, TeamPage } from './OwnerPages';

export interface SupportSessionRow { id: string; businessId: string; reason: string; scope: 'read' | 'write'; startedAt: string; expiresAt: string; endedAt: string | null; adminName: string }

interface BizCtx {
  b: BusinessOverview;
  team: TeamMember[];
  reload: () => Promise<void>;
  base: string;
  /** `/api/businesses/:id` */
  api: string;
  plan: NonNullable<BusinessOverview['subscription']>['plan'];
  sessions: SupportSessionRow[];
}
const Ctx = createContext<BizCtx | null>(null);
export const useBiz = () => useContext(Ctx)!;

export default function OwnerApp() {
  const { bizId } = useParams();
  const nav = useNavigate();
  const { user, supportSessionId, supportBusinessId, logout, setSupport } = useAuth();
  const brand = usePlatform((p) => p.settings.brandName);
  const viaSupport = user?.kind === 'admin' && supportSessionId && supportBusinessId === bizId;
  const root = `/api/businesses/${bizId}`;
  const biz = useApi<BusinessOverview>(root);
  const team = useApi<TeamMember[]>(`${root}/staff`);
  const sessions = useApi<SupportSessionRow[]>(`${root}/support-sessions`);
  const [, tick] = useState(0);
  useEffect(() => { const iv = setInterval(() => tick((x) => x + 1), 60_000); return () => clearInterval(iv); }, []);

  if (user?.kind === 'staff' && (user.businessId !== bizId || user.role !== 'owner')) return <Navigate to={user.role === 'owner' ? `/owner/${user.businessId}` : '/barber'} replace />;
  if (user?.kind === 'admin' && !viaSupport) return <Navigate to="/admin/support" replace />;
  if (biz.error && !biz.data) {
    return (
      <div className="mx-auto max-w-md p-8 text-center">
        <ShieldAlert className="mx-auto text-rose-500" />
        <p className="mt-2 font-semibold">{biz.error}</p>
        {viaSupport ? <Link className="btn-primary mt-4" to="/admin/support" onClick={() => setSupport()}>Back to support</Link> : <button className="btn-primary mt-4" onClick={logout}>Sign out</button>}
      </div>
    );
  }
  const b = biz.data;
  if (!b || !b.subscription) return <Empty>Loading…</Empty>;
  const sub = b.subscription;
  const now = Date.now();
  const active = (sessions.data ?? []).filter((x) => !x.endedAt && Date.parse(x.expiresAt) > now);
  const mySession = viaSupport ? active.find((x) => x.id === supportSessionId) : undefined;
  const base = `/owner/${b.id}`;
  const reload = async () => { await Promise.all([biz.reload(), team.reload(), sessions.reload()]); };

  const navItems = [
    { to: base, end: true, label: 'Live operations', icon: <Activity size={16} /> },
    { to: `${base}/bookings`, label: 'Bookings & demand', icon: <CalendarDays size={16} /> },
    { to: `${base}/team`, label: 'Team & shifts', icon: <Users size={16} /> },
    { to: `${base}/services`, label: 'Services & prices', icon: <Scissors size={16} /> },
    { to: `${base}/locations`, label: 'Locations & policies', icon: <MapPin size={16} /> },
    { to: `${base}/links`, label: 'Links, QR & TV', icon: <QrCode size={16} /> },
    { to: `${base}/reports`, label: 'Reports', icon: <BarChart3 size={16} /> },
    { to: `${base}/billing`, label: 'Subscription & billing', icon: <CreditCard size={16} /> },
    { to: `${base}/support`, label: 'Help & support', icon: <Headset size={16} /> },
    { to: `${base}/settings`, label: 'Business settings', icon: <Settings size={16} /> },
  ];

  const trialLeft = sub.trialEndsAt ? Math.ceil((Date.parse(sub.trialEndsAt) - now) / DAY) : 0;
  const banner = (
    <>
      <Announcements audience="owners" />
      {viaSupport && (
        <div className="flex flex-wrap items-center gap-2 bg-violet-700 px-4 py-2 text-sm text-white">
          <span className="flex-1">Support session{mySession ? <> · <b>{mySession.scope}</b> access until {fmtTime(Date.parse(mySession.expiresAt))}</> : ''}. Every change is audited and visible to the owner.</span>
          <button className="rounded bg-white/20 px-2 py-0.5 text-xs" onClick={() => { setSupport(); nav('/admin/support'); }}>Leave</button>
        </div>
      )}
      {!viaSupport && active.map((x) => <div key={x.id} className="bg-violet-50 px-4 py-2 text-sm text-violet-900"><ShieldAlert size={14} className="mr-1 inline" />{x.adminName} from {brand} support has <b>{x.scope}</b> access until {fmtTime(Date.parse(x.expiresAt))} — “{x.reason}”</div>)}
      {b.status === 'suspended' && <div className="bg-rose-600 px-4 py-2 text-sm text-white">Account suspended. Contact support.</div>}
      {b.status === 'active' && sub.status === 'trial' && <div className="bg-sky-50 px-4 py-2 text-sm text-sky-900">Free trial — {trialLeft} day(s) left (ends {fmtDate(Date.parse(sub.trialEndsAt!))}). <Link className="font-medium underline" to={`${base}/billing`}>Subscribe with MoMo</Link></div>}
      {b.status === 'active' && sub.status === 'past_due' && <div className="bg-amber-100 px-4 py-2 text-sm text-amber-900">Payment failed — pay before {sub.graceUntil ? fmtDate(Date.parse(sub.graceUntil)) : 'the grace period ends'} to avoid interruption. <Link className="font-medium underline" to={`${base}/billing`}>Pay now</Link></div>}
      {b.status === 'active' && (sub.status === 'expired' || sub.status === 'cancelled') && <div className="bg-rose-50 px-4 py-2 text-sm text-rose-800">Subscription expired — customers can't join online. <Link className="font-medium underline" to={`${base}/billing`}>Reactivate</Link></div>}
    </>
  );

  const locked = !!b.blocked && b.blocked.code !== 'MAINTENANCE';
  const Guard = ({ el }: { el: React.ReactNode }) => (locked ? (
    <div className="card mx-auto max-w-md p-8 text-center">
      <Lock className="mx-auto text-slate-400" />
      <div className="mt-2 font-semibold">{b.status === 'suspended' ? 'Account suspended' : 'Subscription inactive'}</div>
      <p className="text-sm text-slate-500">{b.status === 'suspended' ? 'Contact support to resolve.' : 'Renew to unlock live operations. Your data is safe.'}</p>
      <Link to={b.status === 'suspended' ? `${base}/support` : `${base}/billing`} className="btn-primary mt-4">{b.status === 'suspended' ? 'Contact support' : 'Go to billing'}</Link>
    </div>
  ) : <>{el}</>);

  const ctx: BizCtx = { b, team: team.data ?? [], reload, base, api: root, plan: sub.plan, sessions: sessions.data ?? [] };
  return (
    <MaintenanceGate>
      <Ctx.Provider value={ctx}>
        <Shell
          title={b.name}
          subtitle={<span className="flex items-center justify-between gap-2">{`${sub.plan.name} · ${b.status === 'suspended' ? 'suspended' : sub.status.replace('_', ' ')}`}{!viaSupport && <button onClick={logout} title="Sign out" className="text-slate-400 hover:text-slate-700"><LogOut size={13} /></button>}</span>}
          nav={navItems}
          banner={banner}
        >
          <Routes>
            <Route index element={<Guard el={<LivePage />} />} />
            <Route path="bookings" element={<Guard el={<BookingsPage />} />} />
            <Route path="team" element={<Guard el={<TeamPage />} />} />
            <Route path="services" element={<Guard el={<ServicesPage />} />} />
            <Route path="locations" element={<Guard el={<LocationsPage />} />} />
            <Route path="links" element={<Guard el={<LinksPage />} />} />
            <Route path="reports" element={<ReportsPage />} />
            <Route path="billing" element={b.status === 'suspended' ? <Guard el={null} /> : <BillingPage />} />
            <Route path="support" element={<SupportPage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to={base} />} />
          </Routes>
        </Shell>
      </Ctx.Provider>
    </MaintenanceGate>
  );
}

/** Small helper so pages can call the business API and refresh the shared data. */
export function useOwnerAct() {
  const { reload } = useBiz();
  return async <T,>(p: Promise<T>) => { const r = await p; await reload(); return r; };
}
export { api };

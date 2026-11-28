import { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, Route, Routes, useParams, useSearchParams } from 'react-router-dom';
import { Activity, BarChart3, CalendarDays, CreditCard, Headset, Lock, MapPin, QrCode, Scissors, Settings, ShieldAlert, Users } from 'lucide-react';
import { useNow, useSim } from '../../engine/store';
import { access, planOf } from '../../engine/ctx';
import { DAY, fmtDate, fmtTime } from '../../engine/util';
import { useSession } from '../../store/session';
import { Shell } from '../../components/layout/Shell';
import { Announcements, MaintenanceGate } from '../../components/layout/Banners';
import { Empty } from '../../components/ui/ui';
import LivePage from './LivePage';
import BookingsPage from './BookingsPage';
import { BillingPage, LinksPage, LocationsPage, ReportsPage, ServicesPage, SettingsPage, SupportPage, TeamPage } from './OwnerPages';

export function useBiz() {
  const { bizId } = useParams();
  const s = useSim();
  const b = s.businesses.find((x) => x.id === bizId)!;
  return { s, b, plan: planOf(s, b) };
}

export default function OwnerApp() {
  const { bizId } = useParams();
  const [params] = useSearchParams();
  const s = useSim();
  const now = useNow();
  const session = useSession();
  const b = s.businesses.find((x) => x.id === bizId);

  useEffect(() => {
    const support = params.get('support') ?? undefined;
    if (support) {
      if (session.supportSessionId !== support || session.role !== 'business_owner' || session.businessId !== bizId) session.set({ role: 'business_owner', businessId: bizId, supportSessionId: support });
    } else if (session.role !== 'business_owner' || session.businessId !== bizId || session.supportSessionId) {
      session.set({ role: 'business_owner', businessId: bizId, supportSessionId: undefined });
    }
  }, [bizId, params, session]);

  const activeSupport = useMemo(() => s.supportSessions.filter((x) => x.businessId === bizId && !x.endedAt && x.expiresAt > now), [s.supportSessions, bizId, now]);
  if (!b) return <Empty>Business not found</Empty>;
  const sub = b.subscription;
  const acc = access(b);
  const viaSupport = session.supportSessionId ? s.supportSessions.find((x) => x.id === session.supportSessionId) : undefined;
  if (session.supportSessionId && (!viaSupport || viaSupport.endedAt || viaSupport.expiresAt <= now)) {
    return <div className="mx-auto max-w-md p-8 text-center"><ShieldAlert className="mx-auto text-rose-500" /><p className="mt-2 font-semibold">Support session ended or expired</p><Link className="btn-primary mt-4" to="/admin/support">Back to support</Link></div>;
  }

  const base = `/owner/${b.id}`;
  const nav = [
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

  const trialLeft = sub.trialEndsAt ? Math.ceil((sub.trialEndsAt - now) / DAY) : 0;
  const banner = (
    <>
      <Announcements audience="owners" />
      {viaSupport && <div className="bg-violet-700 px-4 py-2 text-sm text-white">You are viewing as <b>{viaSupport.adminName}</b> via an audited <b>{viaSupport.scope}</b> support session (until {fmtTime(viaSupport.expiresAt)}). {viaSupport.scope === 'read' && 'Changes are blocked.'}</div>}
      {!viaSupport && activeSupport.map((x) => <div key={x.id} className="bg-violet-50 px-4 py-2 text-sm text-violet-900"><ShieldAlert size={14} className="mr-1 inline" />{x.adminName} from {s.settings.brandName} support has <b>{x.scope}</b> access until {fmtTime(x.expiresAt)} — “{x.reason}”</div>)}
      {b.status === 'suspended' && <div className="bg-rose-600 px-4 py-2 text-sm text-white">Account suspended: {b.suspension?.reason}. Contact support.</div>}
      {b.status === 'active' && sub.status === 'trial' && <div className="bg-sky-50 px-4 py-2 text-sm text-sky-900">Free trial — {trialLeft} day(s) left (ends {fmtDate(sub.trialEndsAt!)}). <Link className="font-medium underline" to={`${base}/billing`}>Subscribe with MoMo</Link></div>}
      {b.status === 'active' && sub.status === 'past_due' && <div className="bg-amber-100 px-4 py-2 text-sm text-amber-900">Payment failed — pay before {fmtDate(sub.graceUntil!)} to avoid interruption. <Link className="font-medium underline" to={`${base}/billing`}>Pay now</Link></div>}
      {b.status === 'active' && (sub.status === 'expired' || sub.status === 'cancelled') && <div className="bg-rose-50 px-4 py-2 text-sm text-rose-800">Subscription expired — customers can't join online. <Link className="font-medium underline" to={`${base}/billing`}>Reactivate</Link></div>}
    </>
  );

  const locked = acc === 'blocked';
  const Guard = ({ el }: { el: React.ReactNode }) => (locked ? (
    <div className="card mx-auto max-w-md p-8 text-center">
      <Lock className="mx-auto text-slate-400" />
      <div className="mt-2 font-semibold">{b.status === 'suspended' ? 'Account suspended' : 'Subscription inactive'}</div>
      <p className="text-sm text-slate-500">{b.status === 'suspended' ? 'Contact support to resolve.' : 'Renew to unlock live operations. Your data is safe.'}</p>
      <Link to={b.status === 'suspended' ? `${base}/support` : `${base}/billing`} className="btn-primary mt-4">{b.status === 'suspended' ? 'Contact support' : 'Go to billing'}</Link>
    </div>
  ) : <>{el}</>);

  return (
    <MaintenanceGate>
      <Shell title={b.name} subtitle={`${planOf(s, b).name} · ${b.status === 'suspended' ? 'suspended' : sub.status.replace('_', ' ')}`} nav={nav} banner={banner}>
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
    </MaintenanceGate>
  );
}

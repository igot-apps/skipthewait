import { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Activity, AlertTriangle, Building2, CreditCard, FileClock, Gauge, Headset, Layers, Megaphone, Plus, Search, Settings, ShieldCheck } from 'lucide-react';
import { adminApi } from '../../api';
import { useNow, useSim } from '../../engine/store';
import { access, planOf, ticketsThisMonth } from '../../engine/ctx';
import { mrr, quote } from '../../engine/billing';
import { isOpenNow } from '../../engine/queue';
import { DAY, addDays, ago, dayKey, fmtDate, fmtDateTime, keyToMs, maskPhone, money } from '../../engine/util';
import type { Business, SimState } from '../../engine/types';
import { useSession } from '../../store/session';
import { Shell } from '../../components/layout/Shell';
import { ActivityLog } from '../../components/sim/ActivityLog';
import { Badge, Card, Confirm, Empty, Field, Modal, PageHeader, Stat, SUB_TONE, Tabs, act, cx } from '../../components/ui/ui';
import { BarChart, SplitBar } from '../../components/ui/charts';
import { AnnouncementsPage, AuditPage, MonitoringPage, PaymentsPage, PlansPage, SettingsPage, SupportPage } from './AdminPages';

export const useIsOwner = () => useSession((s) => s.role) === 'platform_owner';
export const bizStatus = (b: Business) => (b.status === 'suspended' ? 'suspended' : b.subscription.status);

export default function AdminApp() {
  const [params] = useSearchParams();
  const session = useSession();
  const s = useSim();
  useEffect(() => {
    const as = params.get('as');
    if (as === 'support' && session.role !== 'support_agent') session.set({ role: 'support_agent', adminId: 'adm_support', supportSessionId: undefined });
    else if (as === 'owner' && session.role !== 'platform_owner') session.set({ role: 'platform_owner', adminId: 'adm_owner', supportSessionId: undefined });
    else if (!as && session.role !== 'platform_owner' && session.role !== 'support_agent') session.set({ role: session.adminId === 'adm_support' ? 'support_agent' : 'platform_owner', supportSessionId: undefined });
  }, [params, session]);
  const isOwner = session.role === 'platform_owner';
  const openSupport = s.supportTickets.filter((t) => t.status === 'open').length;
  const openIncidents = s.incidents.filter((i) => !i.resolvedAt).length;
  const nav = [
    { to: '/admin', end: true, label: 'Overview', icon: <Gauge size={16} /> },
    { to: '/admin/businesses', label: 'Businesses', icon: <Building2 size={16} /> },
    ...(isOwner ? [{ to: '/admin/plans', label: 'Plans & coupons', icon: <Layers size={16} /> }, { to: '/admin/payments', label: 'Payments', icon: <CreditCard size={16} /> }] : []),
    { to: '/admin/monitoring', label: 'Monitoring & health', icon: <Activity size={16} />, badge: openIncidents ? <Badge tone="red">{openIncidents}</Badge> : undefined },
    { to: '/admin/support', label: 'Support', icon: <Headset size={16} />, badge: openSupport ? <Badge tone="blue">{openSupport}</Badge> : undefined },
    ...(isOwner ? [{ to: '/admin/announcements', label: 'Announcements', icon: <Megaphone size={16} /> }, { to: '/admin/settings', label: 'Platform settings', icon: <Settings size={16} /> }] : []),
    { to: '/admin/audit', label: 'Audit log', icon: <FileClock size={16} /> },
  ];
  return (
    <Shell title={`${s.settings.brandName} Admin`} subtitle={isOwner ? 'Platform Owner · full access' : 'Support Agent · restricted'} nav={nav}
      banner={s.settings.maintenance.enabled ? <div className="bg-amber-500 px-4 py-2 text-sm font-medium text-white">Maintenance mode is ON — businesses and customers see the maintenance page.</div> : undefined}>
      <Routes>
        <Route index element={<Overview />} />
        <Route path="businesses" element={<Businesses />} />
        <Route path="businesses/:id" element={<BusinessDetail />} />
        <Route path="plans" element={isOwner ? <PlansPage /> : <Navigate to="/admin" />} />
        <Route path="payments" element={isOwner ? <PaymentsPage /> : <Navigate to="/admin" />} />
        <Route path="monitoring" element={<MonitoringPage />} />
        <Route path="support" element={<SupportPage />} />
        <Route path="announcements" element={isOwner ? <AnnouncementsPage /> : <Navigate to="/admin" />} />
        <Route path="settings" element={isOwner ? <SettingsPage /> : <Navigate to="/admin" />} />
        <Route path="audit" element={<AuditPage />} />
      </Routes>
    </Shell>
  );
}

export function revenueIn(s: SimState, from: number, to: number) {
  return s.payments.filter((p) => p.status === 'success' && p.createdAt >= from && p.createdAt < to).reduce((a, p) => a + p.amount, 0);
}

function Overview() {
  const s = useSim();
  const now = useNow(5000);
  const isOwner = useIsOwner();
  const by = (st: string) => s.businesses.filter((b) => bizStatus(b) === st).length;
  const monthStart = Date.parse(new Date(now).toISOString().slice(0, 7) + '-01T00:00:00Z');
  const lastMonthStart = Date.parse(new Date(monthStart - DAY).toISOString().slice(0, 7) + '-01T00:00:00Z');
  const key = dayKey(now);
  const today = s.tickets.filter((t) => t.date === key);
  const n24 = s.notifications.filter((n) => n.at > now - DAY && n.channel !== 'in_app');
  const failRate = n24.length ? (n24.filter((n) => n.status === 'failed').length / n24.length) * 100 : 0;
  const paying = s.businesses.filter((b) => b.status === 'active' && ['active', 'past_due'].includes(b.subscription.status)).length;
  const MRR = mrr(s);
  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(monthStart);
    d.setUTCMonth(d.getUTCMonth() - (5 - i));
    const start = d.getTime();
    const e = new Date(start);
    e.setUTCMonth(e.getUTCMonth() + 1);
    return { label: d.toLocaleString('en', { month: 'short', timeZone: 'UTC' }), value: revenueIn(s, start, e.getTime()) };
  });
  const weeks = Array.from({ length: 12 }, (_, i) => {
    const end = now - (11 - i) * 7 * DAY;
    return { label: fmtDate(end - 6 * DAY).split(',')[1]?.trim() ?? '', value: s.businesses.filter((b) => b.createdAt > end - 7 * DAY && b.createdAt <= end).length };
  });
  const usage = Array.from({ length: 14 }, (_, i) => {
    const d = addDays(key, i - 13);
    const v = d === key ? today.length : s.dailyStats.filter((x) => x.date === d).reduce((a, x) => a + x.served + x.noShows + x.cancelled, 0);
    return { label: fmtDate(keyToMs(d)).split(',')[1]?.trim() ?? d, value: v };
  });
  const planMix = s.plans.map((p, i) => ({ label: p.name, value: s.businesses.filter((b) => b.subscription.planId === p.id && b.status === 'active' && b.subscription.status !== 'expired').length, color: ['#94a3b8', 'rgb(var(--brand-600))', '#8b5cf6', '#f59e0b', '#ec4899'][i % 5] }));
  const attention = [
    ...s.businesses.filter((b) => b.status === 'active' && b.subscription.status === 'past_due').map((b) => ({ id: b.id, text: `${b.name} is past due — grace ends ${fmtDate(b.subscription.graceUntil!)}`, tone: 'amber' })),
    ...s.businesses.filter((b) => b.subscription.status === 'trial' && b.subscription.trialEndsAt! - now < 3 * DAY).map((b) => ({ id: b.id, text: `${b.name} trial ends ${fmtDate(b.subscription.trialEndsAt!)} — nudge to convert`, tone: 'blue' })),
    ...s.supportTickets.filter((t) => t.status === 'open' && t.priority === 'high').map((t) => ({ id: t.businessId, text: `High-priority support: ${t.subject}`, tone: 'red' })),
    ...s.incidents.filter((i) => !i.resolvedAt).map((i) => ({ id: '', text: `Incident: ${i.service} — ${i.text}`, tone: 'red' })),
    ...s.locations.filter((l) => l.outage).map((l) => ({ id: l.businessId, text: `${l.name} shop is offline (${l.outbox.length} queued actions)`, tone: 'amber' })),
  ];
  return (
    <div className="space-y-4">
      <PageHeader title="Platform overview" sub={fmtDateTime(now)} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="MRR" value={money(Math.round(MRR))} sub={`${paying} paying businesses`} tone="green" />
        <Stat label="Revenue this month" value={money(revenueIn(s, monthStart, now + 1))} sub={`Last month ${money(revenueIn(s, lastMonthStart, monthStart))}`} />
        <Stat label="Businesses" value={s.businesses.length} sub={`${s.locations.filter((l) => l.status === 'active').length} locations`} />
        <Stat label="Trials" value={by('trial')} sub={`${s.businesses.filter((b) => b.source !== 'seed').length} new signups (sim)`} />
        <Stat label="Past due / expired" value={`${by('past_due')} / ${by('expired')}`} tone={by('past_due') ? 'amber' : undefined} sub={`${by('suspended')} suspended`} />
        <Stat label="Notification failures (24h)" value={`${failRate.toFixed(1)}%`} tone={failRate > 8 ? 'red' : undefined} sub={`${n24.length} sent`} />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Revenue by month (GHS)" className="lg:col-span-2"><BarChart data={months} format={(v) => money(v)} /></Card>
        <Card title="Needs attention">
          <ul className="space-y-2 text-sm">
            {attention.slice(0, 8).map((a, i) => (
              <li key={i} className="flex gap-2"><AlertTriangle size={14} className={cx('mt-0.5 shrink-0', a.tone === 'red' ? 'text-rose-500' : a.tone === 'amber' ? 'text-amber-500' : 'text-sky-500')} />{a.id ? <Link className="hover:underline" to={`/admin/businesses/${a.id}`}>{a.text}</Link> : a.text}</li>
            ))}
            {!attention.length && <li className="text-xs text-slate-500">All clear</li>}
          </ul>
        </Card>
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Signups per week"><BarChart data={weeks} height={110} /></Card>
        <Card title="Queue tickets per day (platform)"><BarChart data={usage} height={110} /></Card>
        <Card title="Active plan mix"><SplitBar parts={planMix} /><div className="mt-4 text-xs text-slate-500">Today: <b>{today.length}</b> tickets · <b>{today.filter((t) => t.status === 'done').length}</b> served · <b>{today.filter((t) => t.status === 'waiting').length}</b> waiting across <b>{s.locations.filter((l) => isOpenNow(l, now)).length}</b> open shops</div></Card>
      </div>
      <Card title="Platform activity"><ActivityLog limit={30} /></Card>
      {!isOwner && <p className="text-xs text-slate-500">Support agents see revenue totals but cannot change plans, prices, payments or platform settings.</p>}
    </div>
  );
}

function Businesses() {
  const s = useSim();
  const now = useNow(5000);
  const isOwner = useIsOwner();
  const nav = useNavigate();
  const [tab, setTab] = useState<'all' | 'trial' | 'active' | 'past_due' | 'expired' | 'suspended'>('all');
  const [q, setQ] = useState('');
  const [add, setAdd] = useState(false);
  const key = dayKey(now);
  const rows = s.businesses.filter((b) => (tab === 'all' || bizStatus(b) === tab) && (!q || `${b.name} ${b.city} ${b.ownerName}`.toLowerCase().includes(q.toLowerCase())));
  const count = (st: string) => s.businesses.filter((b) => bizStatus(b) === st).length;
  return (
    <div className="space-y-4">
      <PageHeader title="Businesses" sub={`${s.businesses.length} registered`} actions={isOwner && <button className="btn-primary" onClick={() => setAdd(true)}><Plus size={16} />Register business</button>} />
      <div className="flex flex-wrap items-center gap-3">
        <Tabs tabs={(['all', 'trial', 'active', 'past_due', 'expired', 'suspended'] as const).map((t) => ({ id: t, label: `${t.replace('_', ' ')}${t !== 'all' ? ` (${count(t)})` : ''}` }))} value={tab} onChange={setTab} />
        <div className="relative ml-auto"><Search size={14} className="absolute left-2.5 top-2.5 text-slate-400" /><input className="input pl-8" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      </div>
      <Card pad={false}>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Business</th><th>Plan</th><th>Status</th><th>Locations</th><th>Barbers</th><th>Tickets today</th><th>This month</th><th>MRR</th><th>Joined</th></tr></thead>
            <tbody>
              {rows.map((b) => {
                const plan = planOf(s, b);
                const st = bizStatus(b);
                const monthly = ['active', 'past_due'].includes(b.subscription.status) && b.status === 'active' ? (quote(s, b, plan).total * 30) / plan.billingDays : 0;
                return (
                  <tr key={b.id} className="cursor-pointer" onClick={() => nav(`/admin/businesses/${b.id}`)}>
                    <td><div className="font-medium">{b.name}</div><div className="text-xs text-slate-500">{b.city} · {b.ownerName}</div></td>
                    <td>{plan.name}</td>
                    <td><Badge tone={SUB_TONE[st]}>{st.replace('_', ' ')}</Badge>{st === 'trial' && <div className="text-[11px] text-slate-500">{Math.ceil((b.subscription.trialEndsAt! - now) / DAY)}d left</div>}</td>
                    <td>{s.locations.filter((l) => l.businessId === b.id && l.status === 'active').length}</td>
                    <td>{s.staff.filter((x) => x.businessId === b.id && x.role === 'barber' && x.status === 'active').length}</td>
                    <td>{s.tickets.filter((t) => t.businessId === b.id && t.date === key).length}</td>
                    <td>{ticketsThisMonth(s, b.id)}</td>
                    <td>{monthly ? money(Math.round(monthly)) : '—'}</td>
                    <td className="text-xs">{fmtDate(b.createdAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!rows.length && <Empty>No businesses</Empty>}
        </div>
      </Card>
      <RegisterModal open={add} onClose={() => setAdd(false)} />
    </div>
  );
}

function RegisterModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const s = useSim();
  const nav = useNavigate();
  const [f, setF] = useState({ name: '', ownerName: '', ownerPhone: '', email: '', city: 'Accra', locationName: 'Main shop', address: '', planId: 'plan_starter' });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal open={open} onClose={onClose} title="Register a business (admin-assisted onboarding)" footer={<button className="btn-primary" onClick={async () => { const b = await act(adminApi.register(f), 'Business registered — trial started'); if (b) { onClose(); nav(`/admin/businesses/${b.id}`); } }}>Register & start trial</button>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Business name"><input className="input" value={f.name} onChange={set('name')} /></Field>
        <Field label="Owner name"><input className="input" value={f.ownerName} onChange={set('ownerName')} /></Field>
        <Field label="Owner phone"><input className="input" value={f.ownerPhone} onChange={set('ownerPhone')} /></Field>
        <Field label="Email"><input className="input" value={f.email} onChange={set('email')} /></Field>
        <Field label="City"><input className="input" value={f.city} onChange={set('city')} /></Field>
        <Field label="Plan"><select className="input" value={f.planId} onChange={set('planId')}>{s.plans.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        <Field label="First location"><input className="input" value={f.locationName} onChange={set('locationName')} /></Field>
        <Field label="Address"><input className="input" value={f.address} onChange={set('address')} /></Field>
      </div>
    </Modal>
  );
}

function BusinessDetail() {
  const { id } = useParams();
  const s = useSim();
  const now = useNow(5000);
  const isOwner = useIsOwner();
  const session = useSession();
  const nav = useNavigate();
  const b = s.businesses.find((x) => x.id === id);
  const [suspend, setSuspend] = useState(false);
  const [adjust, setAdjust] = useState(false);
  const [support, setSupport] = useState(false);
  const [note, setNote] = useState('');
  const mySession = useMemo(() => s.supportSessions.find((x) => x.businessId === id && x.adminId === session.adminId && !x.endedAt && x.expiresAt > now), [s.supportSessions, id, session.adminId, now]);
  if (!b) return <Empty>Not found</Empty>;
  const plan = planOf(s, b);
  const sub = b.subscription;
  const st = bizStatus(b);
  const locs = s.locations.filter((l) => l.businessId === b.id);
  const pays = s.payments.filter((p) => p.businessId === b.id).slice(0, 8);
  const audits = s.audit.filter((a) => a.businessId === b.id).slice(0, 10);
  const hist = Array.from({ length: 30 }, (_, i) => {
    const d = addDays(dayKey(now), i - 29);
    return { label: fmtDate(keyToMs(d)).split(',')[1]?.trim() ?? d, value: s.dailyStats.filter((x) => x.businessId === b.id && x.date === d).reduce((a, x) => a + x.served, 0) || s.tickets.filter((t) => t.businessId === b.id && t.date === d && t.status === 'done').length };
  });
  const canSeePII = isOwner || !!mySession;
  const recentTickets = s.tickets.filter((t) => t.businessId === b.id).slice(-8).reverse();

  return (
    <div className="space-y-4">
      <PageHeader title={<span className="flex items-center gap-2">{b.name}<Badge tone={SUB_TONE[st]}>{st.replace('_', ' ')}</Badge></span>} sub={`${b.city} · joined ${fmtDate(b.createdAt)} · ${b.source}`} actions={<>
        <button className="btn-secondary" onClick={() => setSupport(true)}><ShieldCheck size={16} />Support session</button>
        {mySession && <button className="btn-primary" onClick={() => nav(`/owner/${b.id}?support=${mySession.id}`)}>Open dashboard as owner</button>}
        {isOwner && <button className="btn-secondary" onClick={() => setAdjust(true)}>Adjust subscription</button>}
        {isOwner && (b.status === 'suspended' ? <button className="btn-primary" onClick={() => act(adminApi.reactivate(b.id), 'Reactivated')}>Reactivate</button> : <button className="btn-danger" onClick={() => setSuspend(true)}>Suspend</button>)}
      </>} />
      {b.suspension && <div className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">Suspended {fmtDateTime(b.suspension.at)} by {b.suspension.by}: {b.suspension.reason}</div>}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Owner & contact">
          <div className="space-y-1 text-sm">
            <div><b>{b.ownerName}</b></div>
            <div>{canSeePII ? b.ownerPhone : maskPhone(b.ownerPhone)}</div>
            <div>{canSeePII ? b.email : '••••@••••'}</div>
            <div className="text-xs text-slate-500">Access: {access(b)}{!canSeePII && ' · contact details masked (open a support session)'}</div>
          </div>
        </Card>
        <Card title="Subscription">
          <div className="space-y-1 text-sm">
            <div>{plan.name} · {money(quote(s, b, plan).total)}/{plan.billingDays}d{sub.customPrice ? ' (custom)' : ''}{sub.coupon ? ` · ${sub.coupon.code} ${sub.coupon.pct}% × ${sub.coupon.cyclesLeft}` : ''}</div>
            {sub.status === 'trial' && <div>Trial ends {fmtDateTime(sub.trialEndsAt!)}</div>}
            {sub.status !== 'trial' && <div>Period end {fmtDateTime(sub.periodEnd)}</div>}
            {sub.graceUntil && sub.status === 'past_due' && <div className="text-amber-700">Grace until {fmtDateTime(sub.graceUntil)} · {sub.renewAttempts} attempts</div>}
            <div className="text-xs text-slate-500">Auto-renew {sub.autoRenew ? 'on' : 'off'}{sub.momo ? ` · ${sub.momo.network} ${canSeePII ? sub.momo.phone : maskPhone(sub.momo.phone)}` : ''}</div>
            <div className="text-xs text-slate-500">Lifetime revenue {money(s.payments.filter((p) => p.businessId === b.id && p.status === 'success').reduce((a, p) => a + p.amount, 0))}</div>
          </div>
        </Card>
        <Card title="Usage">
          <div className="space-y-1 text-sm">
            <div>{locs.filter((l) => l.status === 'active').length}/{plan.limits.locations} locations · {s.staff.filter((x) => x.businessId === b.id && x.role === 'barber' && x.status === 'active').length}/{plan.limits.barbers} barbers</div>
            <div>{ticketsThisMonth(s, b.id)}/{plan.limits.monthlyTickets} tickets this month</div>
            <div>{b.smsUsed}/{plan.limits.smsPerMonth} SMS</div>
            <div className="text-xs text-slate-500">Last activity {ago(s.events.find((e) => e.businessId === b.id)?.at ?? b.createdAt, now)}</div>
          </div>
        </Card>
      </div>
      <Card title="Customers served — last 30 days"><BarChart data={hist} height={100} /></Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Locations" pad={false}>
          <table className="tbl"><thead><tr><th>Location</th><th>Status</th><th>Waiting</th><th>On duty</th></tr></thead>
            <tbody>{locs.map((l) => <tr key={l.id}><td>{l.name}<div className="text-xs text-slate-500">{l.address}</div></td><td>{l.status === 'archived' ? <Badge>archived</Badge> : l.outage ? <Badge tone="red">offline</Badge> : isOpenNow(l, now) ? <Badge tone="green">open</Badge> : <Badge>closed</Badge>}</td><td>{s.tickets.filter((t) => t.locationId === l.id && t.status === 'waiting').length}</td><td>{Object.values(s.barbers).filter((x) => x.locationId === l.id && x.status !== 'offline').length}</td></tr>)}</tbody>
          </table>
        </Card>
        <Card title="Recent payments" pad={false}>
          <table className="tbl"><thead><tr><th>Date</th><th>Amount</th><th>Status</th></tr></thead>
            <tbody>{pays.map((p) => <tr key={p.id}><td className="text-xs">{fmtDateTime(p.createdAt)}<div className="font-mono">{p.reference}</div></td><td>{money(p.amount)}<div className="text-xs text-slate-500">{p.kind}</div></td><td><Badge tone={p.status === 'success' ? 'green' : p.status === 'failed' ? 'red' : 'amber'}>{p.status}</Badge>{p.failureReason && <div className="text-[11px] text-slate-500">{p.failureReason}</div>}</td></tr>)}</tbody>
          </table>
          {!pays.length && <Empty>No payments</Empty>}
        </Card>
        <Card title="Recent customer tickets" pad={false}>
          <table className="tbl"><thead><tr><th>Ticket</th><th>Customer</th><th>Status</th></tr></thead>
            <tbody>{recentTickets.map((t) => <tr key={t.id}><td className="font-medium">{t.code}</td><td>{canSeePII ? `${t.name} · ${t.phone ?? '—'}` : `${t.name.split(' ')[0]} ${t.name.split(' ')[1]?.[0] ?? ''}. · ${maskPhone(t.phone)}`}</td><td>{t.status}</td></tr>)}</tbody>
          </table>
          {!canSeePII && <p className="px-3 py-2 text-[11px] text-slate-500">Customer data is masked. A support session (with a reason shown to the business) is required to see it.</p>}
        </Card>
        <Card title="Internal notes">
          <div className="flex gap-2"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a note (visible to platform staff only)" /><button className="btn-secondary" onClick={async () => { if (await act(adminApi.note(b.id, note).then(() => true), 'Note added')) setNote(''); }}>Add</button></div>
          <ul className="mt-3 space-y-1 text-sm">{b.notes.map((n, i) => <li key={i}><span className="text-xs text-slate-500">{fmtDateTime(n.at)} · {n.by}:</span> {n.text}</li>)}</ul>
        </Card>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Audit trail"><ul className="space-y-1 text-xs">{audits.map((a) => <li key={a.id}><span className="text-slate-400">{fmtDateTime(a.at)}</span> <b>{a.actor}</b> {a.action} {a.detail && `— ${a.detail}`}{a.denied && <Badge tone="red" className="ml-1">denied</Badge>}</li>)}{!audits.length && <li className="text-slate-400">No admin actions</li>}</ul></Card>
        <Card title="Business activity"><ActivityLog businessId={b.id} limit={15} kinds={false} /></Card>
      </div>
      <Confirm open={suspend} onClose={() => setSuspend(false)} title={`Suspend ${b.name}?`} body="Customers can no longer join, active tickets are cancelled with a notice, and staff are signed out. Billing data is kept." needReason="Reason (shown to the owner)" danger confirmLabel="Suspend" onConfirm={(r) => act(adminApi.suspend(b.id, r), 'Business suspended')} />
      {adjust && <AdjustModal b={b} onClose={() => setAdjust(false)} />}
      {support && <SupportSessionModal bizId={b.id} onClose={() => setSupport(false)} />}
    </div>
  );
}

function AdjustModal({ b, onClose }: { b: Business; onClose: () => void }) {
  const s = useSim();
  const [kind, setKind] = useState<'extend_trial' | 'grant_days' | 'change_plan' | 'custom_price' | 'coupon' | 'expire'>('extend_trial');
  const [days, setDays] = useState(7);
  const [planId, setPlanId] = useState(b.subscription.planId);
  const [price, setPrice] = useState(b.subscription.customPrice ?? 0);
  const [code, setCode] = useState('');
  return (
    <Modal open onClose={onClose} title="Adjust subscription" footer={<button className="btn-primary" onClick={async () => { if (await act(adminApi.adjust(b.id, { kind, days, planId, price: price || null, code }).then(() => true), 'Subscription updated')) onClose(); }}>Apply</button>}>
      <div className="space-y-3">
        <Field label="Action"><select className="input" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
          <option value="extend_trial">Extend trial</option><option value="grant_days">Grant complimentary days</option><option value="change_plan">Change plan (no charge)</option><option value="custom_price">Set custom price</option><option value="coupon">Apply coupon</option><option value="expire">Force expire</option>
        </select></Field>
        {(kind === 'extend_trial' || kind === 'grant_days') && <Field label="Days"><input type="number" className="input" value={days} onChange={(e) => setDays(Number(e.target.value))} /></Field>}
        {kind === 'change_plan' && <Field label="Plan"><select className="input" value={planId} onChange={(e) => setPlanId(e.target.value)}>{s.plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>}
        {kind === 'custom_price' && <Field label="Price per cycle (0 = remove)"><input type="number" className="input" value={price} onChange={(e) => setPrice(Number(e.target.value))} /></Field>}
        {kind === 'coupon' && <Field label="Coupon code"><select className="input" value={code} onChange={(e) => setCode(e.target.value)}><option value="">Select…</option>{s.coupons.filter((c) => c.active).map((c) => <option key={c.code} value={c.code}>{c.code} — {c.pct}% × {c.cycles}</option>)}</select></Field>}
        <p className="text-xs text-slate-500">Every adjustment is written to the audit log with your name.</p>
      </div>
    </Modal>
  );
}

export function SupportSessionModal({ bizId, onClose }: { bizId?: string; onClose: () => void }) {
  const s = useSim();
  const isOwner = useIsOwner();
  const nav = useNavigate();
  const session = useSession();
  const [biz, setBiz] = useState(bizId ?? s.businesses[0].id);
  const [reason, setReason] = useState('');
  const [scope, setScope] = useState<'read' | 'write'>('read');
  const [mins, setMins] = useState(30);
  return (
    <Modal open onClose={onClose} title="Open a support session" footer={<button className="btn-primary" onClick={async () => {
      const sess = await act(adminApi.startSupport(biz, reason, scope, mins), 'Session started — business notified');
      if (sess) { session.set({ supportSessionId: sess.id }); onClose(); nav(`/owner/${biz}?support=${sess.id}`); }
    }}>Start & open dashboard</button>}>
      <div className="space-y-3">
        {!bizId && <Field label="Business"><select className="input" value={biz} onChange={(e) => setBiz(e.target.value)}>{s.businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>}
        <Field label="Reason (shown to the business owner)"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Investigating failed renewal reported in ticket" /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Access"><select className="input" value={scope} onChange={(e) => setScope(e.target.value as 'read')}><option value="read">Read-only</option>{isOwner && <option value="write">Read & write</option>}</select></Field>
          <Field label="Duration (min)"><input type="number" className="input" value={mins} onChange={(e) => setMins(Number(e.target.value))} /></Field>
        </div>
        <p className="text-xs text-slate-500">Sessions are time-boxed, visible to the owner, and every action is audited. Support agents can only open read-only sessions.</p>
      </div>
    </Modal>
  );
}

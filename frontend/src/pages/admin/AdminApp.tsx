import { useState } from 'react';
import { Link, Navigate, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { Activity, Building2, CreditCard, FlaskConical, Headset, LayoutDashboard, LogOut, Megaphone, Package, ScrollText, Settings, ShieldCheck, Trash2 } from 'lucide-react';
import { api } from '../../api/client';
import { useApi } from '../../lib/hooks';
import { fmtDate, fmtDateTime, money } from '../../lib/util';
import { useAuth } from '../../store/auth';
import { usePlatform } from '../../store/platform';
import { Shell } from '../../components/layout/Shell';
import { Badge, Card, Confirm, Empty, Field, Modal, PageHeader, SUB_TONE, Stat, act, cx } from '../../components/ui/ui';
import { BarChart, SplitBar } from '../../components/ui/charts';
import { AnnouncementsPage, AuditPage, MonitoringPage, PaymentsPage, PlansPage, SandboxPage, SettingsPage, SupportPage, type Plan } from './AdminPages';

export const P = '/api/platform';
export const useIsOwner = () => useAuth((s) => s.user?.kind === 'admin' && s.user.role === 'platform_owner');

interface Sub { status: string; planId: string; plan: { id: string; name: string; price: number }; trialEndsAt: string | null; periodEnd: string; customPrice: number | null; autoRenew?: boolean; coupon?: unknown }
interface BizRow { id: string; name: string; slug: string; city: string; status: string; source: string; createdAt: string; ownerName: string; ownerPhone: string; email: string; subscription: Sub | null; locations: number; staff: number }

export default function AdminApp() {
  const { user, logout } = useAuth();
  const brand = usePlatform((p) => p.settings.brandName);
  const isOwner = useIsOwner();
  const nav = [
    { to: '/admin', end: true, label: 'Overview', icon: <LayoutDashboard size={16} /> },
    { to: '/admin/businesses', label: 'Businesses', icon: <Building2 size={16} /> },
    { to: '/admin/support', label: 'Support', icon: <Headset size={16} /> },
    { to: '/admin/plans', label: 'Plans & coupons', icon: <Package size={16} /> },
    { to: '/admin/payments', label: 'Payments', icon: <CreditCard size={16} /> },
    { to: '/admin/monitoring', label: 'Monitoring', icon: <Activity size={16} /> },
    { to: '/admin/announcements', label: 'Announcements', icon: <Megaphone size={16} /> },
    { to: '/admin/sandbox', label: 'Provider sandbox', icon: <FlaskConical size={16} /> },
    ...(isOwner ? [
      { to: '/admin/settings', label: 'Platform settings', icon: <Settings size={16} /> },
      { to: '/admin/audit', label: 'Audit log', icon: <ScrollText size={16} /> },
    ] : []),
  ];
  return (
    <Shell
      title={<span className="flex items-center gap-1"><ShieldCheck size={16} />{brand} admin</span>}
      subtitle={<span className="flex items-center justify-between gap-2">{user?.name} · {isOwner ? 'platform owner' : 'support agent'}<button onClick={logout} title="Sign out" className="text-slate-400 hover:text-slate-700"><LogOut size={13} /></button></span>}
      nav={nav}
    >
      <Routes>
        <Route index element={<Overview />} />
        <Route path="businesses" element={<Businesses />} />
        <Route path="businesses/:id" element={<BusinessDetail />} />
        <Route path="support" element={<SupportPage />} />
        <Route path="plans" element={<PlansPage />} />
        <Route path="payments" element={<PaymentsPage />} />
        <Route path="monitoring" element={<MonitoringPage />} />
        <Route path="announcements" element={<AnnouncementsPage />} />
        <Route path="sandbox" element={<SandboxPage />} />
        {isOwner && <Route path="settings" element={<SettingsPage />} />}
        {isOwner && <Route path="audit" element={<AuditPage />} />}
        <Route path="*" element={<Navigate to="/admin" replace />} />
      </Routes>
    </Shell>
  );
}

// ───────────── overview ─────────────
interface OverviewData {
  mrr: number; revenueThisMonth: number; revenueLastMonth: number; revenueByMonth: { month: string; total: number }[];
  businesses: number; suspended: number; subscriptions: Record<string, number>; planMix: Record<string, number>;
  notifications24h: { sent: number; failed: number; failureRate: number };
  signupsByWeek: { week: string; n: number }[]; ticketsByDay: { date: string; n: number }[];
  attention: { id: string; subject: string; business: string; businessId: string }[];
}

function Overview() {
  const { data: o } = useApi<OverviewData>(`${P}/overview`);
  if (!o) return <Empty>Loading…</Empty>;
  const s = o.subscriptions;
  const colors: Record<string, string> = { trial: '#38bdf8', active: '#10b981', past_due: '#f59e0b', expired: '#f43f5e', cancelled: '#94a3b8' };
  return (
    <div className="space-y-4">
      <PageHeader title="Platform overview" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="MRR" value={money(o.mrr)} tone="green" />
        <Stat label="Revenue this month" value={money(o.revenueThisMonth)} sub={`last month ${money(o.revenueLastMonth)}`} />
        <Stat label="Businesses" value={o.businesses} sub={`${o.suspended} suspended`} />
        <Stat label="Paying" value={s.active ?? 0} sub={`${s.trial ?? 0} on trial · ${s.past_due ?? 0} past due`} />
        <Stat label="Notifications 24h" value={o.notifications24h.sent} sub={`${(o.notifications24h.failureRate * 100).toFixed(1)}% failed`} tone={o.notifications24h.failureRate > 0.05 ? 'red' : undefined} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Revenue by month"><BarChart data={o.revenueByMonth.map((r) => ({ label: r.month.slice(2), value: r.total }))} format={(v) => money(v)} /></Card>
        <Card title="Tickets per day (30 days)"><BarChart data={o.ticketsByDay.map((r) => ({ label: r.date.slice(8), value: r.n }))} /></Card>
        <Card title="Signups per week"><BarChart data={o.signupsByWeek.map((r) => ({ label: r.week.slice(5), value: r.n }))} /></Card>
        <Card title="Subscriptions">
          <SplitBar parts={Object.entries(s).map(([k, v]) => ({ label: k.replace('_', ' '), value: v, color: colors[k] ?? '#64748b' }))} />
          <div className="mt-3 text-xs text-slate-500">Plan mix (live subscriptions): {Object.entries(o.planMix).map(([k, v]) => `${k.replace('plan_', '')} ${v}`).join(' · ') || '—'}</div>
        </Card>
      </div>
      <Card title="Needs attention">
        <ul className="space-y-1 text-sm">
          {o.attention.map((a) => <li key={a.id}><Badge tone="red">high</Badge> <Link className="text-brand-700 hover:underline" to={`/admin/businesses/${a.businessId}`}>{a.business}</Link> — {a.subject}</li>)}
          {!o.attention.length && <li className="text-xs text-slate-500">No urgent support requests</li>}
        </ul>
      </Card>
    </div>
  );
}

// ───────────── businesses ─────────────
function Businesses() {
  const [q, setQ] = useState('');
  const [reg, setReg] = useState(false);
  const isOwner = useIsOwner();
  const { data, reload } = useApi<BizRow[]>(`${P}/businesses${q ? `?q=${encodeURIComponent(q)}` : ''}`);
  return (
    <div className="space-y-4">
      <PageHeader title="Businesses" actions={<>
        <input className="input w-56" placeholder="Search name, slug, city" value={q} onChange={(e) => setQ(e.target.value)} />
        {isOwner && <button className="btn-primary" onClick={() => setReg(true)}>Register business</button>}
      </>} />
      <Card pad={false}>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Business</th><th>Owner</th><th>Plan</th><th>Status</th><th>Size</th><th>Joined</th></tr></thead>
            <tbody>
              {(data ?? []).map((b) => (
                <tr key={b.id}>
                  <td><Link className="font-medium text-brand-700 hover:underline" to={`/admin/businesses/${b.id}`}>{b.name}</Link><div className="text-xs text-slate-500">{b.slug} · {b.city || '—'}</div></td>
                  <td>{b.ownerName}<div className="text-xs text-slate-500">{b.ownerPhone}</div></td>
                  <td>{b.subscription?.plan.name ?? '—'}</td>
                  <td>{b.status === 'suspended' ? <Badge tone="red">suspended</Badge> : b.subscription && <Badge tone={SUB_TONE[b.subscription.status]}>{b.subscription.status.replace('_', ' ')}</Badge>}</td>
                  <td className="text-xs">{b.locations} loc · {b.staff} staff</td>
                  <td className="text-xs">{fmtDate(Date.parse(b.createdAt))}<div className="text-slate-400">{b.source}</div></td>
                </tr>
              ))}
            </tbody>
          </table>
          {data && !data.length && <Empty>No businesses</Empty>}
        </div>
      </Card>
      <RegisterModal open={reg} onClose={() => setReg(false)} onDone={reload} />
    </div>
  );
}

function RegisterModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const { data: plans } = useApi<Plan[]>(open ? `${P}/plans` : null);
  const [f, setF] = useState({ name: '', ownerName: '', ownerPhone: '', email: '', city: '', locationName: '', address: '', planId: '' });
  const [done, setDone] = useState<{ slug: string; ownerInviteCode: string } | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const close = () => { setDone(null); onClose(); };
  return (
    <Modal open={open} onClose={close} title="Register a business" footer={done ? <button className="btn-primary" onClick={close}>Done</button> : <button className="btn-primary" onClick={async () => {
      const r = await act(api.post<{ slug: string; ownerInviteCode: string }>(`${P}/businesses`, { ...f, planId: f.planId || undefined }), 'Business registered');
      if (r) { setDone(r); onDone(); }
    }}>Register</button>}>
      {done ? (
        <div className="space-y-2 text-sm">
          <p>Created <b>{done.slug}</b>. Give the owner this invite code to set their password (Sign in → Accept invite):</p>
          <div className="rounded-lg bg-slate-100 p-3 text-center font-mono text-xl tracking-widest">{done.ownerInviteCode}</div>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Business name"><input className="input" value={f.name} onChange={set('name')} /></Field>
          <Field label="Owner name"><input className="input" value={f.ownerName} onChange={set('ownerName')} /></Field>
          <Field label="Owner phone"><input className="input" value={f.ownerPhone} onChange={set('ownerPhone')} placeholder="024…" /></Field>
          <Field label="Email (optional)"><input className="input" value={f.email} onChange={set('email')} /></Field>
          <Field label="City"><input className="input" value={f.city} onChange={set('city')} /></Field>
          <Field label="First location name"><input className="input" value={f.locationName} onChange={set('locationName')} /></Field>
          <Field label="Address" className="sm:col-span-2"><input className="input" value={f.address} onChange={set('address')} /></Field>
          <Field label="Plan"><select className="input" value={f.planId} onChange={set('planId')}><option value="">Default trial</option>{(plans ?? []).filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{p.name} · {money(p.price)}</option>)}</select></Field>
        </div>
      )}
    </Modal>
  );
}

// ───────────── business detail ─────────────
interface Detail {
  id: string; name: string; slug: string; city: string; status: string; ownerName: string; ownerPhone: string; email: string; createdAt: string; source: string;
  suspension: { at: string; reason: string; by: string } | null; notes: { at: string; by: string; text: string }[];
  subscription: (Sub & { plan: Plan }) | null;
  locations: { id: string; name: string; slug: string; city: string; status: string; paused: boolean }[];
  staff: { id: string; name: string; role: string; status: string; phone: string; lastLoginAt: string | null }[];
  payments: { id: string; reference: string; amount: number; status: string; kind: string; network: string; createdAt: string; failureReason: string | null }[];
  supportTickets: { id: string; subject: string; status: string; priority: string; updatedAt: string }[];
  usage: { ticketsThisMonth: number; smsUsed: number };
  events: { id: string; at: string; level: string; text: string }[];
}

function BusinessDetail() {
  const { id } = useParams();
  const isOwner = useIsOwner();
  const { data: b, reload, error } = useApi<Detail>(`${P}/businesses/${id}`);
  const [suspend, setSuspend] = useState(false);
  const [reveal, setReveal] = useState(false);
  const [contact, setContact] = useState<{ ownerPhone: string; email: string } | null>(null);
  const [adjust, setAdjust] = useState(false);
  const [support, setSupport] = useState(false);
  const [note, setNote] = useState('');
  const [del, setDel] = useState(false);
  if (error && !b) return <Empty>{error}</Empty>;
  if (!b) return <Empty>Loading…</Empty>;
  const sub = b.subscription;
  return (
    <div className="space-y-4">
      <PageHeader title={b.name} sub={`${b.slug} · ${b.city || '—'} · joined ${fmtDate(Date.parse(b.createdAt))} (${b.source})`} actions={<>
        <button className="btn-primary" onClick={() => setSupport(true)}><Headset size={14} />Support session</button>
        {isOwner && <button className="btn-secondary" onClick={() => setAdjust(true)}>Adjust subscription</button>}
        {isOwner && (b.status === 'suspended'
          ? <button className="btn-secondary" onClick={async () => { if (await act(api.post(`${P}/businesses/${b.id}/reactivate`).then(() => true), 'Reactivated')) reload(); }}>Reactivate</button>
          : <button className="btn-danger" onClick={() => setSuspend(true)}>Suspend</button>)}
      </>} />
      {b.suspension && <div className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">Suspended {fmtDateTime(Date.parse(b.suspension.at))} by {b.suspension.by}: {b.suspension.reason}</div>}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Plan" value={sub?.plan.name ?? '—'} sub={sub ? `${sub.status.replace('_', ' ')}${sub.customPrice != null ? ` · custom ${money(sub.customPrice)}` : ''}` : ''} />
        <Stat label="Period ends" value={sub?.status === 'trial' && sub.trialEndsAt ? fmtDate(Date.parse(sub.trialEndsAt)) : sub ? fmtDate(Date.parse(sub.periodEnd)) : '—'} />
        <Stat label="Tickets this month" value={b.usage.ticketsThisMonth} sub={sub ? `limit ${sub.plan.limits.monthlyTickets}` : ''} />
        <Stat label="SMS used" value={b.usage.smsUsed} sub={sub ? `limit ${sub.plan.limits.smsPerMonth}` : ''} />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title="Locations" pad={false}>
            <table className="tbl"><tbody>{b.locations.map((l) => <tr key={l.id}><td className="font-medium">{l.name}</td><td>{l.city}</td><td>{l.paused ? <Badge tone="amber">paused</Badge> : <Badge tone={l.status === 'active' ? 'green' : 'slate'}>{l.status}</Badge>}</td></tr>)}</tbody></table>
          </Card>
          <Card title="Staff" pad={false}>
            <table className="tbl"><tbody>{b.staff.map((s) => <tr key={s.id}><td className="font-medium">{s.name}</td><td>{s.role}</td><td className="text-xs">{s.phone}</td><td><Badge tone={s.status === 'active' ? 'green' : 'slate'}>{s.status}</Badge></td><td className="text-xs text-slate-500">{s.lastLoginAt ? `last in ${fmtDateTime(Date.parse(s.lastLoginAt))}` : 'never signed in'}</td></tr>)}</tbody></table>
          </Card>
          <Card title="Payments" pad={false}>
            <div className="table-wrap">
              <table className="tbl"><tbody>{b.payments.map((p) => <tr key={p.id}><td className="text-xs">{fmtDateTime(Date.parse(p.createdAt))}</td><td className="font-mono text-xs">{p.reference}</td><td>{money(p.amount)}</td><td>{p.kind}</td><td><Badge tone={p.status === 'success' ? 'green' : p.status === 'pending' ? 'amber' : 'red'}>{p.status}</Badge>{p.failureReason && <div className="text-xs text-slate-500">{p.failureReason}</div>}</td></tr>)}</tbody></table>
              {!b.payments.length && <Empty>No payments</Empty>}
            </div>
          </Card>
          <Card title="Activity">
            <ul className="space-y-1">{b.events.map((e) => <li key={e.id} className={cx('text-xs', e.level === 'error' ? 'text-rose-700' : e.level === 'warn' ? 'text-amber-700' : 'text-slate-600')}><span className="text-slate-400">{fmtDateTime(Date.parse(e.at))}</span> {e.text}</li>)}</ul>
          </Card>
        </div>
        <div className="space-y-4">
          <Card title="Owner contact">
            <div className="text-sm">{b.ownerName}</div>
            <div className="text-sm">{contact?.ownerPhone ?? b.ownerPhone}</div>
            <div className="text-sm text-slate-500">{contact ? contact.email || '—' : 'email hidden'}</div>
            {!contact && <button className="btn-secondary btn-sm mt-2" onClick={() => setReveal(true)}>Reveal (audited)</button>}
          </Card>
          <Card title="Support requests">
            <ul className="space-y-1 text-sm">
              {b.supportTickets.map((t) => <li key={t.id}><Badge tone={t.status === 'resolved' ? 'green' : t.priority === 'high' ? 'red' : 'blue'}>{t.status}</Badge> {t.subject}</li>)}
              {!b.supportTickets.length && <li className="text-xs text-slate-500">None</li>}
            </ul>
          </Card>
          <Card title="Internal notes">
            <div className="flex gap-2"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a note" /><button className="btn-secondary" disabled={!note.trim()} onClick={async () => { if (await act(api.post(`${P}/businesses/${b.id}/notes`, { text: note }).then(() => true), 'Note added')) { setNote(''); reload(); } }}>Add</button></div>
            <ul className="mt-2 space-y-1.5 text-sm">{b.notes.map((n, i) => <li key={i}><div>{n.text}</div><div className="text-xs text-slate-400">{n.by} · {fmtDateTime(Date.parse(n.at))}</div></li>)}</ul>
          </Card>
          {isOwner && (
            <Card title={<span className="text-rose-700">Danger zone</span>}>
              <p className="text-sm text-slate-600">Permanently delete this business and all its locations, staff, tickets, bookings, payments and support history. This cannot be undone.</p>
              {b.status !== 'suspended' && <p className="mt-1 text-xs text-amber-700">Suspend the business first.</p>}
              <button className="btn-danger mt-3 w-full" disabled={b.status !== 'suspended'} onClick={() => setDel(true)}><Trash2 size={14} />Delete permanently</button>
            </Card>
          )}
        </div>
      </div>
      <Confirm open={suspend} onClose={() => setSuspend(false)} title={`Suspend ${b.name}?`} body="Their queues close immediately and the owner is notified." needReason="Reason (shown to the owner)" danger confirmLabel="Suspend" onConfirm={async (r) => { if (await act(api.post(`${P}/businesses/${b.id}/suspend`, { reason: r }).then(() => true), 'Suspended')) reload(); }} />
      <Confirm open={reveal} onClose={() => setReveal(false)} title="Reveal owner contact" body="This is written to the audit log." needReason="Why do you need it?" confirmLabel="Reveal" onConfirm={async (r) => { const c = await act(api.post<{ ownerPhone: string; email: string }>(`${P}/businesses/${b.id}/reveal`, { reason: r })); if (c) setContact(c); }} />
      {sub && <AdjustModal open={adjust} onClose={() => setAdjust(false)} bizId={b.id} onDone={reload} />}
      <SupportSessionModal open={support} onClose={() => setSupport(false)} bizId={b.id} bizName={b.name} />
      {del && <DeleteBusinessModal biz={b} onClose={() => setDel(false)} />}
    </div>
  );
}

function DeleteBusinessModal({ biz, onClose }: { biz: { id: string; name: string; slug: string }; onClose: () => void }) {
  const navTo = useNavigate();
  const [confirm, setConfirm] = useState('');
  const [reason, setReason] = useState('');
  const ready = confirm.trim() === biz.slug && reason.trim().length >= 5;
  return (
    <Modal open onClose={onClose} title={`Delete ${biz.name} permanently?`} footer={<button className="btn-danger" disabled={!ready} onClick={async () => {
      if (await act(api.del(`${P}/businesses/${biz.id}`, { confirm: confirm.trim(), reason }).then(() => true), `${biz.name} deleted`)) { onClose(); navTo('/admin/businesses', { replace: true }); }
    }}>Delete forever</button>}>
      <div className="space-y-3">
        <p className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">All locations, staff accounts, tickets, bookings, payments, notifications and support requests are removed. Staff can no longer sign in. Only the audit log keeps a record. This cannot be undone.</p>
        <Field label={`Type the slug "${biz.slug}" to confirm`}><input className="input" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" /></Field>
        <Field label="Reason (kept in the audit log)"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

function AdjustModal({ open, onClose, bizId, onDone }: { open: boolean; onClose: () => void; bizId: string; onDone: () => void }) {
  const { data: plans } = useApi<Plan[]>(open ? `${P}/plans` : null);
  const [kind, setKind] = useState<'extend_trial' | 'grant_days' | 'change_plan' | 'custom_price' | 'coupon' | 'expire'>('grant_days');
  const [days, setDays] = useState(7);
  const [planId, setPlanId] = useState('');
  const [price, setPrice] = useState('');
  const [code, setCode] = useState('');
  const body = { kind, ...(kind === 'extend_trial' || kind === 'grant_days' ? { days } : {}), ...(kind === 'change_plan' ? { planId } : {}), ...(kind === 'custom_price' ? { price: price === '' ? null : Number(price) } : {}), ...(kind === 'coupon' ? { code } : {}) };
  return (
    <Modal open={open} onClose={onClose} title="Adjust subscription" footer={<button className={kind === 'expire' ? 'btn-danger' : 'btn-primary'} onClick={async () => { if (await act(api.post(`${P}/businesses/${bizId}/adjust`, body).then(() => true), 'Subscription updated')) { onDone(); onClose(); } }}>Apply</button>}>
      <div className="space-y-3">
        <Field label="Action">
          <select className="input" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            <option value="grant_days">Grant free days</option>
            <option value="extend_trial">Extend trial</option>
            <option value="change_plan">Change plan</option>
            <option value="custom_price">Set custom price</option>
            <option value="coupon">Apply coupon</option>
            <option value="expire">Expire now</option>
          </select>
        </Field>
        {(kind === 'grant_days' || kind === 'extend_trial') && <Field label="Days"><input type="number" className="input" min={1} max={365} value={days} onChange={(e) => setDays(Number(e.target.value))} /></Field>}
        {kind === 'change_plan' && <Field label="Plan"><select className="input" value={planId} onChange={(e) => setPlanId(e.target.value)}><option value="">Choose…</option>{(plans ?? []).map((p) => <option key={p.id} value={p.id}>{p.name} · {money(p.price)}</option>)}</select></Field>}
        {kind === 'custom_price' && <Field label="Price per cycle (GHS)" hint="Leave empty to remove the custom price"><input type="number" className="input" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>}
        {kind === 'coupon' && <Field label="Coupon code"><input className="input uppercase" value={code} onChange={(e) => setCode(e.target.value)} /></Field>}
      </div>
    </Modal>
  );
}

export function SupportSessionModal({ open, onClose, bizId, bizName }: { open: boolean; onClose: () => void; bizId: string; bizName: string }) {
  const isOwner = useIsOwner();
  const navTo = useNavigate();
  const [reason, setReason] = useState('');
  const [scope, setScope] = useState<'read' | 'write'>('read');
  const [minutes, setMinutes] = useState(60);
  return (
    <Modal open={open} onClose={onClose} title={`Open support session — ${bizName}`} footer={<button className="btn-primary" disabled={reason.trim().length < 5} onClick={async () => {
      const s = await act(api.post<{ id: string }>(`${P}/support-sessions`, { businessId: bizId, reason, scope, minutes }), 'Session started — the owner has been notified');
      if (s) { useAuth.getState().setSupport(s.id, bizId); onClose(); navTo(`/owner/${bizId}`); }
    }}>Start session</button>}>
      <div className="space-y-3">
        <p className="text-sm text-slate-600">The owner sees who is in their dashboard, why, and until when. Everything you do is audited.</p>
        <Field label="Reason"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Owner asked for help setting shifts" /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Access"><select className="input" value={scope} onChange={(e) => setScope(e.target.value as 'read' | 'write')}><option value="read">Read only</option>{isOwner && <option value="write">Read & write</option>}</select></Field>
          <Field label="Duration"><select className="input" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>{[15, 30, 60, 120, 240].map((m) => <option key={m} value={m}>{m} min</option>)}</select></Field>
        </div>
      </div>
    </Modal>
  );
}

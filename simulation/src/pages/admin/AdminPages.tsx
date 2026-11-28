import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CheckCircle2, Plus, Search, ShieldCheck, XCircle } from 'lucide-react';
import { adminApi } from '../../api';
import { useNow, useSim } from '../../engine/store';
import { DAY, HOUR, fmtDate, fmtDateTime, fmtTime, maskPhone, money } from '../../engine/util';
import type { Announcement, Plan } from '../../engine/types';
import { useSession } from '../../store/session';
import { Badge, Card, Confirm, Empty, Field, Modal, PageHeader, Stat, Tabs, Toggle, act, cx } from '../../components/ui/ui';
import { BarChart, SplitBar } from '../../components/ui/charts';
import { SupportSessionModal, useIsOwner } from './AdminApp';

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ Plans & coupons â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
export function PlansPage() {
  const s = useSim();
  const [edit, setEdit] = useState<Partial<Plan> | null>(null);
  const [coupon, setCoupon] = useState({ code: '', pct: 20, cycles: 1, maxUses: 50, days: 30, note: '' });
  return (
    <div className="space-y-4">
      <PageHeader title="Plans & coupons" sub="Changes apply to new payments; existing subscribers keep their price until they switch." actions={<button className="btn-primary" onClick={() => setEdit({ name: '', price: 99, billingDays: 30, trialDays: 14 })}><Plus size={16} />New plan</button>} />
      <Card pad={false}>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Plan</th><th>Price</th><th>Trial</th><th>Limits</th><th>Features</th><th>Subscribers</th><th>Status</th><th /></tr></thead>
            <tbody>
              {s.plans.map((p) => (
                <tr key={p.id}>
                  <td><div className="font-medium">{p.name}</div><div className="text-xs text-slate-500">{p.description}</div></td>
                  <td>{money(p.price)}<div className="text-xs text-slate-500">per {p.billingDays}d</div></td>
                  <td>{p.trialDays}d</td>
                  <td className="text-xs">{p.limits.locations} loc Â· {p.limits.barbers} barbers Â· {p.limits.monthlyTickets} tickets/mo Â· {p.limits.bookingDaysAhead}d bookings Â· {p.limits.smsPerMonth} SMS</td>
                  <td className="text-xs">{Object.entries(p.features).filter(([, v]) => v).map(([k]) => k).join(', ')}</td>
                  <td>{s.businesses.filter((b) => b.subscription.planId === p.id).length}</td>
                  <td><Badge tone={p.active ? 'green' : 'slate'}>{p.active ? (p.public ? 'public' : 'hidden') : 'archived'}</Badge></td>
                  <td><button className="btn-ghost btn-sm" onClick={() => setEdit(p)}>Edit</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title="Coupons & discounts">
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Code</th><th>Discount</th><th>Cycles</th><th>Uses</th><th>Expires</th><th>Active</th></tr></thead>
            <tbody>
              {s.coupons.map((c) => (
                <tr key={c.code}><td className="font-mono font-medium">{c.code}<div className="font-sans text-xs text-slate-500">{c.note}</div></td><td>{c.pct}%</td><td>{c.cycles}</td><td>{c.uses}/{c.maxUses}</td><td>{fmtDate(c.expiresAt)}</td><td><Toggle checked={c.active} onChange={(v) => act(adminApi.upsertCoupon({ ...c, active: v }))} /></td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-7">
          <input className="input uppercase" placeholder="CODE" value={coupon.code} onChange={(e) => setCoupon({ ...coupon, code: e.target.value })} />
          <label className="text-xs">% off<input type="number" className="input" value={coupon.pct} onChange={(e) => setCoupon({ ...coupon, pct: Number(e.target.value) })} /></label>
          <label className="text-xs">Cycles<input type="number" className="input" value={coupon.cycles} onChange={(e) => setCoupon({ ...coupon, cycles: Number(e.target.value) })} /></label>
          <label className="text-xs">Max uses<input type="number" className="input" value={coupon.maxUses} onChange={(e) => setCoupon({ ...coupon, maxUses: Number(e.target.value) })} /></label>
          <label className="text-xs">Valid days<input type="number" className="input" value={coupon.days} onChange={(e) => setCoupon({ ...coupon, days: Number(e.target.value) })} /></label>
          <input className="input" placeholder="Note" value={coupon.note} onChange={(e) => setCoupon({ ...coupon, note: e.target.value })} />
          <button className="btn-primary" onClick={() => act(adminApi.upsertCoupon({ code: coupon.code, pct: coupon.pct, cycles: coupon.cycles, maxUses: coupon.maxUses, expiresAt: s.clock.processedTo + coupon.days * DAY, active: true, note: coupon.note }), 'Coupon saved')}>Save coupon</button>
        </div>
      </Card>
      {edit && <PlanModal plan={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

function PlanModal({ plan, onClose }: { plan: Partial<Plan>; onClose: () => void }) {
  const [p, setP] = useState<Partial<Plan>>({
    limits: { locations: 1, barbers: 3, monthlyTickets: 1000, bookingDaysAhead: 7, smsPerMonth: 0 },
    features: { whatsapp: true, push: true, sms: false, tv: true, bookings: true, analytics: false }, active: true, public: true, description: '', ...plan,
  });
  const lim = p.limits!;
  const feat = p.features!;
  return (
    <Modal wide open onClose={onClose} title={plan.id ? `Edit ${plan.name}` : 'New plan'} footer={<button className="btn-primary" onClick={async () => { if (await act(adminApi.upsertPlan(p as Plan).then(() => true), 'Plan saved')) onClose(); }}>Save plan</button>}>
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label="Name" className="sm:col-span-2"><input className="input" value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} /></Field>
        <Field label="Price (GHS)"><input type="number" className="input" value={p.price} onChange={(e) => setP({ ...p, price: Number(e.target.value) })} /></Field>
        <Field label="Billing period (days)"><input type="number" className="input" value={p.billingDays} onChange={(e) => setP({ ...p, billingDays: Number(e.target.value) })} /></Field>
        <Field label="Description" className="sm:col-span-3"><input className="input" value={p.description} onChange={(e) => setP({ ...p, description: e.target.value })} /></Field>
        <Field label="Trial days"><input type="number" className="input" value={p.trialDays} onChange={(e) => setP({ ...p, trialDays: Number(e.target.value) })} /></Field>
        {(Object.keys(lim) as (keyof typeof lim)[]).map((k) => (
          <Field key={k} label={k.replace(/([A-Z])/g, ' $1').toLowerCase()}><input type="number" className="input" value={lim[k]} onChange={(e) => setP({ ...p, limits: { ...lim, [k]: Number(e.target.value) } })} /></Field>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap gap-4">
        {(Object.keys(feat) as (keyof typeof feat)[]).map((k) => <Toggle key={k} checked={feat[k]} onChange={(v) => setP({ ...p, features: { ...feat, [k]: v } })} label={k} />)}
        <Toggle checked={!!p.active} onChange={(v) => setP({ ...p, active: v })} label="Active" />
        <Toggle checked={!!p.public} onChange={(v) => setP({ ...p, public: v })} label="Shown on signup" />
      </div>
    </Modal>
  );
}

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ Payments â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
export function PaymentsPage() {
  const s = useSim();
  const now = useNow(5000);
  const [tab, setTab] = useState<'all' | 'success' | 'failed' | 'pending' | 'refunded'>('all');
  const [refund, setRefund] = useState<string | null>(null);
  const list = s.payments.filter((p) => tab === 'all' || p.status === tab).sort((a, b) => b.createdAt - a.createdAt);
  const last30 = s.payments.filter((p) => p.createdAt > now - 30 * DAY);
  const ok = last30.filter((p) => p.status === 'success');
  const failed = last30.filter((p) => p.status === 'failed');
  const reasons = Object.entries(failed.reduce<Record<string, number>>((a, p) => ({ ...a, [p.failureReason ?? 'Unknown']: (a[p.failureReason ?? 'Unknown'] ?? 0) + 1 }), {}));
  const byNet = (['MTN', 'Telecel', 'AT'] as const).map((n, i) => ({ label: n, value: ok.filter((p) => p.network === n).length, color: ['#facc15', '#ef4444', '#3b82f6'][i] }));
  return (
    <div className="space-y-4">
      <PageHeader title="Payments" sub="Simulated Mobile Money collections" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Collected (30d)" value={money(ok.reduce((a, p) => a + p.amount, 0))} tone="green" />
        <Stat label="Success rate (30d)" value={`${last30.length ? Math.round((ok.length / last30.length) * 100) : 0}%`} />
        <Stat label="Failed (30d)" value={failed.length} tone={failed.length ? 'red' : undefined} />
        <Stat label="Refunded" value={money(s.payments.filter((p) => p.status === 'refunded').reduce((a, p) => a + p.amount, 0))} />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Successful payments by network"><SplitBar parts={byNet} /></Card>
        <Card title="Failure reasons (30d)"><ul className="space-y-1 text-sm">{reasons.map(([r, n]) => <li key={r} className="flex justify-between"><span>{r}</span><b>{n}</b></li>)}{!reasons.length && <li className="text-xs text-slate-500">No failures</li>}</ul></Card>
      </div>
      <Tabs tabs={(['all', 'success', 'failed', 'pending', 'refunded'] as const).map((t) => ({ id: t, label: t }))} value={tab} onChange={setTab} />
      <Card pad={false}>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Date</th><th>Business</th><th>Reference</th><th>Plan</th><th>Amount</th><th>Wallet</th><th>Status</th><th /></tr></thead>
            <tbody>
              {list.slice(0, 150).map((p) => (
                <tr key={p.id}>
                  <td className="whitespace-nowrap text-xs">{fmtDateTime(p.createdAt)}</td>
                  <td><Link className="hover:underline" to={`/admin/businesses/${p.businessId}`}>{s.businesses.find((b) => b.id === p.businessId)?.name}</Link></td>
                  <td className="font-mono text-xs">{p.reference}</td>
                  <td className="text-xs">{s.plans.find((x) => x.id === p.planId)?.name} Â· {p.kind}{p.auto ? ' (auto)' : ''}</td>
                  <td>{money(p.amount)}{p.discount > 0 && <div className="text-[11px] text-slate-500">âˆ’{money(p.discount)}</div>}</td>
                  <td className="text-xs">{p.network} {maskPhone(p.phone)}</td>
                  <td><Badge tone={p.status === 'success' ? 'green' : p.status === 'failed' ? 'red' : p.status === 'refunded' ? 'violet' : 'amber'}>{p.status}</Badge>{p.failureReason && <div className="text-[11px] text-slate-500">{p.failureReason}</div>}</td>
                  <td>{p.status === 'success' && <button className="btn-ghost btn-sm" onClick={() => setRefund(p.id)}>Refund</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!list.length && <Empty>No payments</Empty>}
        </div>
      </Card>
      <Confirm open={!!refund} onClose={() => setRefund(null)} title="Refund payment?" body="Marks the payment refunded and notifies the owner. Subscription dates are not changed automatically." needReason="Refund reason" danger confirmLabel="Refund" onConfirm={(r) => refund && act(adminApi.refund(refund, r), 'Refunded')} />
    </div>
  );
}

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ Monitoring & health â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
export function MonitoringPage() {
  const s = useSim();
  const now = useNow(5000);
  const n24 = s.notifications.filter((n) => n.at > now - DAY && n.channel !== 'in_app');
  const ch = (c: string) => {
    const list = n24.filter((n) => n.channel === c);
    const failed = list.filter((n) => n.status === 'failed').length;
    return { sent: list.length, failed, rate: list.length ? (failed / list.length) * 100 : 0 };
  };
  const channels = [{ id: 'whatsapp', name: 'WhatsApp Cloud API', cost: 'Free (24h window)' }, { id: 'push', name: 'Web Push (FCM / APNs)', cost: 'Free' }, { id: 'sms', name: 'SMS gateway', cost: 'â‰ˆ GHS 0.03 / SMS' }];
  const hourly = Array.from({ length: 12 }, (_, i) => {
    const end = now - (11 - i) * HOUR;
    const list = s.notifications.filter((n) => n.channel !== 'in_app' && n.at > end - HOUR && n.at <= end);
    return { label: fmtTime(end - HOUR), value: list.length, secondary: list.filter((n) => n.status === 'failed').length };
  });
  const services = [
    { name: 'API / web app', ok: !s.settings.maintenance.enabled, note: s.settings.maintenance.enabled ? 'Maintenance mode' : 'p95 120 ms' },
    { name: 'PostgreSQL', ok: true, note: 'Connections 12/100' },
    { name: 'Queue worker (pg-boss)', ok: true, note: `Clock ${s.clock.running ? `running ${s.clock.speed}Ã—` : 'paused'}` },
    ...channels.map((c) => ({ name: c.name, ok: !s.sim.outages[c.id as 'push'] && ch(c.id).rate < 15, note: s.sim.outages[c.id as 'push'] ? 'OUTAGE' : `${ch(c.id).rate.toFixed(1)}% failures (24h)` })),
    { name: 'MoMo collections', ok: s.sim.renewalSuccessRate > 0.6, note: `${Math.round(s.sim.renewalSuccessRate * 100)}% renewal success` },
  ];
  const failures = s.notifications.filter((n) => n.status === 'failed').slice(0, 25);
  const key = new Date(now).toISOString().slice(0, 10);
  return (
    <div className="space-y-4">
      <PageHeader title="Monitoring & system health" />
      <Card title="Services">
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {services.map((x) => (
            <div key={x.name} className="flex items-start gap-2 rounded-lg border border-slate-200 p-3">
              {x.ok ? <CheckCircle2 size={16} className="mt-0.5 text-emerald-600" /> : <XCircle size={16} className="mt-0.5 text-rose-600" />}
              <div><div className="text-sm font-medium">{x.name}</div><div className="text-xs text-slate-500">{x.note}</div></div>
            </div>
          ))}
        </div>
      </Card>
      <div className="grid gap-4 lg:grid-cols-3">
        {channels.map((c) => { const st = ch(c.id); return <Stat key={c.id} label={c.name} value={`${st.sent} sent`} sub={`${st.failed} failed (${st.rate.toFixed(1)}%) Â· ${c.cost}`} tone={st.rate > 10 ? 'red' : undefined} />; })}
      </div>
      <Card title="Notifications per hour (amber = failed)"><BarChart data={hourly} height={110} /></Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Incidents" pad={false}>
          <ul className="divide-y divide-slate-100">
            {s.incidents.slice(0, 12).map((i) => (
              <li key={i.id} className="flex items-start justify-between gap-2 px-4 py-2 text-sm">
                <div><div className="font-medium">{i.service} <Badge tone={i.resolvedAt ? 'green' : 'red'}>{i.resolvedAt ? 'resolved' : i.severity}</Badge></div><div className="text-xs text-slate-500">{i.text} Â· {fmtDateTime(i.at)}{i.resolvedAt ? ` â†’ ${fmtTime(i.resolvedAt)}` : ''}</div></div>
                {!i.resolvedAt && <button className="btn-secondary btn-sm" onClick={() => act(adminApi.resolveIncident(i.id), 'Marked resolved')}>Resolve</button>}
              </li>
            ))}
            {!s.incidents.length && <li><Empty>No incidents</Empty></li>}
          </ul>
        </Card>
        <Card title="Recent delivery failures" pad={false}>
          <ul className="max-h-80 divide-y divide-slate-100 overflow-y-auto">
            {failures.map((n) => <li key={n.id} className="px-4 py-2 text-xs"><span className="text-slate-400">{fmtTime(n.at)}</span> <b>{n.channel}</b> Â· {s.businesses.find((b) => b.id === n.businessId)?.name ?? 'â€”'} Â· {n.kind} â€” <span className="text-rose-600">{n.error}</span>{n.fallback && ' (fallback)'}</li>)}
            {!failures.length && <li><Empty>No failures</Empty></li>}
          </ul>
        </Card>
      </div>
      <Card title="Business activity today" pad={false}>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Business</th><th>Tickets</th><th>Served</th><th>Waiting</th><th>Notifications</th><th>Shops online</th></tr></thead>
            <tbody>
              {s.businesses.map((b) => {
                const t = s.tickets.filter((x) => x.businessId === b.id && x.date === key);
                const locs = s.locations.filter((l) => l.businessId === b.id && l.status === 'active');
                return <tr key={b.id}><td>{b.name}</td><td>{t.length}</td><td>{t.filter((x) => x.status === 'done').length}</td><td>{t.filter((x) => x.status === 'waiting').length}</td><td>{s.notifications.filter((n) => n.businessId === b.id && n.at > now - DAY && n.channel !== 'in_app').length}</td><td>{locs.filter((l) => !l.outage).length}/{locs.length}</td></tr>;
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ Support â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
export function SupportPage() {
  const s = useSim();
  const now = useNow(5000);
  const nav = useNavigate();
  const session = useSession();
  const isOwner = useIsOwner();
  const [filter, setFilter] = useState<'open' | 'pending' | 'resolved' | 'all'>('open');
  const [sel, setSel] = useState<string | null>(null);
  const [reply, setReply] = useState('');
  const [newSess, setNewSess] = useState(false);
  const [q, setQ] = useState('');
  const [reveal, setReveal] = useState<string | null>(null);
  const tickets = s.supportTickets.filter((t) => filter === 'all' || t.status === filter).sort((a, b) => b.updatedAt - a.updatedAt);
  const t = s.supportTickets.find((x) => x.id === sel) ?? tickets[0];
  const active = s.supportSessions.filter((x) => !x.endedAt && x.expiresAt > now);
  const results = useMemo(() => (q.length >= 3 ? s.tickets.filter((x) => x.code.toLowerCase() === q.toLowerCase() || x.phone?.includes(q) || x.name.toLowerCase().includes(q.toLowerCase())).slice(0, 10) : []), [q, s.tickets]);
  const hasSession = (bizId: string) => active.some((x) => x.businessId === bizId && x.adminId === session.adminId);
  return (
    <div className="space-y-4">
      <PageHeader title="Customer & business support" actions={<button className="btn-primary" onClick={() => setNewSess(true)}><ShieldCheck size={16} />New support session</button>} />
      <Card title={`Active support sessions (${active.length})`}>
        <ul className="space-y-2 text-sm">
          {active.map((x) => (
            <li key={x.id} className="flex flex-wrap items-center justify-between gap-2">
              <span><b>{x.adminName}</b> â†’ {s.businesses.find((b) => b.id === x.businessId)?.name} Â· <Badge tone={x.scope === 'write' ? 'red' : 'blue'}>{x.scope}</Badge> until {fmtTime(x.expiresAt)} â€” â€œ{x.reason}â€</span>
              <span className="flex gap-1">
                {x.adminId === session.adminId && <button className="btn-secondary btn-sm" onClick={() => { session.set({ supportSessionId: x.id }); nav(`/owner/${x.businessId}?support=${x.id}`); }}>Open</button>}
                {(isOwner || x.adminId === session.adminId) && <button className="btn-ghost btn-sm" onClick={() => act(adminApi.endSupport(x.id), 'Session ended')}>End</button>}
              </span>
            </li>
          ))}
          {!active.length && <li className="text-xs text-slate-500">No active sessions. Access to business data requires a reason, is time-boxed and shown to the owner.</li>}
        </ul>
      </Card>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Inbox" pad={false} actions={<select className="input py-1 text-xs" value={filter} onChange={(e) => setFilter(e.target.value as 'open')}>{['open', 'pending', 'resolved', 'all'].map((x) => <option key={x}>{x}</option>)}</select>}>
          <ul className="divide-y divide-slate-100">
            {tickets.map((x) => (
              <li key={x.id}><button onClick={() => setSel(x.id)} className={cx('w-full px-4 py-2 text-left', t?.id === x.id && 'bg-brand-50')}>
                <div className="flex items-center justify-between text-sm font-medium">{x.subject}{x.priority === 'high' && <Badge tone="red">high</Badge>}</div>
                <div className="text-xs text-slate-500">{s.businesses.find((b) => b.id === x.businessId)?.name} Â· {x.category} Â· {fmtDateTime(x.updatedAt)}</div>
              </button></li>
            ))}
            {!tickets.length && <li><Empty>Inbox zero</Empty></li>}
          </ul>
        </Card>
        <Card title={t ? t.subject : 'Conversation'} className="lg:col-span-2">
          {t ? (
            <div className="space-y-2">
              <div className="text-xs text-slate-500"><Link className="text-brand-700 hover:underline" to={`/admin/businesses/${t.businessId}`}>{s.businesses.find((b) => b.id === t.businessId)?.name}</Link> Â· {t.category} Â· <Badge tone={t.status === 'resolved' ? 'green' : t.status === 'pending' ? 'amber' : 'blue'}>{t.status}</Badge></div>
              {t.messages.map((m, i) => <div key={i} className={cx('rounded-lg p-2 text-sm', m.from === 'admin' ? 'ml-8 bg-brand-50' : 'mr-8 bg-slate-100')}><div className="text-[11px] text-slate-500">{m.name} Â· {fmtDateTime(m.at)}</div>{m.text}</div>)}
              <textarea className="input" rows={3} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Reply to the business ownerâ€¦" />
              <div className="flex flex-wrap gap-2">
                <button className="btn-primary" onClick={async () => { if (await act(adminApi.replySupport(t.id, reply, 'pending').then(() => true), 'Reply sent')) setReply(''); }}>Reply (await owner)</button>
                <button className="btn-secondary" onClick={async () => { if (await act(adminApi.replySupport(t.id, reply, 'resolved').then(() => true), 'Resolved')) setReply(''); }}>Reply & resolve</button>
                {!hasSession(t.businessId) && <button className="btn-ghost" onClick={() => setNewSess(true)}>Open support sessionâ€¦</button>}
              </div>
            </div>
          ) : <Empty>Select a conversation</Empty>}
        </Card>
      </div>
      <Card title="Customer lookup (masked)">
        <div className="relative"><Search size={14} className="absolute left-2.5 top-2.5 text-slate-400" /><input className="input pl-8" placeholder="Ticket code, phone or name (min 3 chars)" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <ul className="mt-2 divide-y divide-slate-100 text-sm">
          {results.map((x) => {
            const ok = isOwner || hasSession(x.businessId);
            return (
              <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span><b>{x.code}</b> Â· {s.businesses.find((b) => b.id === x.businessId)?.name} Â· {reveal === x.id && ok ? `${x.name} ${x.phone ?? ''}` : `${x.name.split(' ')[0]} Â· ${maskPhone(x.phone)}`} Â· {x.status}</span>
                {ok ? <button className="btn-ghost btn-sm" onClick={() => { setReveal(x.id); void adminApi.viewSensitive(x.businessId, `Revealed customer ${x.code}`); }}>Reveal (audited)</button> : <span className="text-xs text-slate-400">needs support session</span>}
              </li>
            );
          })}
        </ul>
      </Card>
      {newSess && <SupportSessionModal bizId={t?.businessId} onClose={() => setNewSess(false)} />}
    </div>
  );
}

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ Announcements â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
export function AnnouncementsPage() {
  const s = useSim();
  const [f, setF] = useState<Partial<Announcement> & { title: string; body: string }>({ title: '', body: '', audience: 'owners', severity: 'info', active: true });
  return (
    <div className="space-y-4">
      <PageHeader title="Announcements" sub="Banners shown inside the business, barber or customer apps." />
      <Card title={f.id ? 'Edit announcement' : 'New announcement'}>
        <div className="grid gap-3 md:grid-cols-4">
          <Field label="Title" className="md:col-span-2"><input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
          <Field label="Audience"><select className="input" value={f.audience} onChange={(e) => setF({ ...f, audience: e.target.value as 'all' })}>{['all', 'owners', 'barbers', 'customers'].map((x) => <option key={x}>{x}</option>)}</select></Field>
          <Field label="Severity"><select className="input" value={f.severity} onChange={(e) => setF({ ...f, severity: e.target.value as 'info' })}>{['info', 'warning', 'critical'].map((x) => <option key={x}>{x}</option>)}</select></Field>
          <Field label="Message" className="md:col-span-4"><textarea className="input" rows={2} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field>
        </div>
        <div className="mt-3 flex gap-2">
          <button className="btn-primary" onClick={async () => { if (await act(adminApi.announcement(f).then(() => true), 'Published')) setF({ title: '', body: '', audience: 'owners', severity: 'info', active: true }); }}>{f.id ? 'Save' : 'Publish'}</button>
          {f.id && <button className="btn-secondary" onClick={() => setF({ title: '', body: '', audience: 'owners', severity: 'info', active: true })}>Cancel edit</button>}
        </div>
      </Card>
      <Card pad={false}>
        <table className="tbl">
          <thead><tr><th>Title</th><th>Audience</th><th>Severity</th><th>Created</th><th>Active</th><th /></tr></thead>
          <tbody>
            {s.announcements.map((a) => (
              <tr key={a.id}><td><div className="font-medium">{a.title}</div><div className="text-xs text-slate-500">{a.body}</div></td><td>{a.audience}</td><td><Badge tone={a.severity === 'critical' ? 'red' : a.severity === 'warning' ? 'amber' : 'blue'}>{a.severity}</Badge></td><td className="text-xs">{fmtDate(a.createdAt)} Â· {a.by}</td><td><Toggle checked={a.active} onChange={(v) => act(adminApi.announcement({ ...a, active: v }))} /></td><td><button className="btn-ghost btn-sm" onClick={() => setF(a)}>Edit</button></td></tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ Platform settings â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
export function SettingsPage() {
  const s = useSim();
  const [f, setF] = useState(s.settings);
  const PERMS = [
    ['View overview & businesses', true, true], ['Support inbox & replies', true, true], ['Read-only support sessions', true, true], ['Write support sessions', true, false],
    ['Suspend / reactivate', true, false], ['Plans, pricing & coupons', true, false], ['Adjust subscriptions', true, false], ['Refunds', true, false], ['Announcements & settings', true, false], ['Audit log', true, true],
  ] as const;
  return (
    <div className="space-y-4">
      <PageHeader title="Platform settings" />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Branding">
          <div className="space-y-3">
            <Field label="Platform name"><input className="input" value={f.brandName} onChange={(e) => setF({ ...f, brandName: e.target.value })} /></Field>
            <Field label="Tagline"><input className="input" value={f.tagline} onChange={(e) => setF({ ...f, tagline: e.target.value })} /></Field>
            <Field label="Primary colour"><input type="color" className="h-10 w-20 rounded border" value={f.primaryColor} onChange={(e) => setF({ ...f, primaryColor: e.target.value })} /></Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Support phone"><input className="input" value={f.supportPhone} onChange={(e) => setF({ ...f, supportPhone: e.target.value })} /></Field>
              <Field label="Support WhatsApp"><input className="input" value={f.supportWhatsapp} onChange={(e) => setF({ ...f, supportWhatsapp: e.target.value })} /></Field>
            </div>
          </div>
        </Card>
        <Card title="Billing rules & signups">
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-2">
              <Field label="Default trial (days)"><input type="number" className="input" value={f.defaultTrialDays} onChange={(e) => setF({ ...f, defaultTrialDays: Number(e.target.value) })} /></Field>
              <Field label="Grace period (days)"><input type="number" className="input" value={f.graceDays} onChange={(e) => setF({ ...f, graceDays: Number(e.target.value) })} /></Field>
              <Field label="Reminder (days before)"><input type="number" className="input" value={f.reminderDays} onChange={(e) => setF({ ...f, reminderDays: Number(e.target.value) })} /></Field>
            </div>
            <Toggle checked={f.signupsOpen} onChange={(v) => setF({ ...f, signupsOpen: v })} label="Public signups open" />
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
              <Toggle checked={f.maintenance.enabled} onChange={(v) => setF({ ...f, maintenance: { ...f.maintenance, enabled: v } })} label={<b>Maintenance mode</b>} />
              <Field label="Message shown to businesses & customers" className="mt-2"><input className="input" value={f.maintenance.message} onChange={(e) => setF({ ...f, maintenance: { ...f.maintenance, message: e.target.value } })} /></Field>
            </div>
          </div>
        </Card>
      </div>
      <button className="btn-primary" onClick={() => act(adminApi.settings(f), 'Settings saved')}>Save settings</button>
      <Card title="Admin roles & permissions" pad={false}>
        <table className="tbl">
          <thead><tr><th>Permission</th><th>Platform Owner</th><th>Support Agent</th></tr></thead>
          <tbody>{PERMS.map(([p, o, a]) => <tr key={p}><td>{p}</td><td>{o ? 'âœ…' : 'â€”'}</td><td>{a ? 'âœ…' : 'â€”'}</td></tr>)}</tbody>
        </table>
        <div className="px-3 py-2 text-xs text-slate-500">Admins: {s.admins.map((a) => `${a.name} (${a.role.replace('_', ' ')})`).join(', ')}. Business owners and barbers can only ever access their own business â€” enforced in every API command.</div>
      </Card>
    </div>
  );
}

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ Audit â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
export function AuditPage() {
  const s = useSim();
  const [q, setQ] = useState('');
  const [denied, setDenied] = useState(false);
  const list = s.audit.filter((a) => (!denied || a.denied) && (!q || `${a.actor} ${a.action} ${a.detail} ${a.target}`.toLowerCase().includes(q.toLowerCase())));
  return (
    <div className="space-y-4">
      <PageHeader title="Audit log" sub="Immutable record of admin actions, support access and denied access attempts." actions={<Toggle checked={denied} onChange={setDenied} label="Denied only" />} />
      <input className="input" placeholder="Filterâ€¦" value={q} onChange={(e) => setQ(e.target.value)} />
      <Card pad={false}>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Business</th><th>Detail</th></tr></thead>
            <tbody>
              {list.slice(0, 300).map((a) => (
                <tr key={a.id} className={cx(a.denied && 'bg-rose-50')}>
                  <td className="whitespace-nowrap text-xs">{fmtDateTime(a.at)}</td>
                  <td>{a.actor}<div className="text-[11px] text-slate-500">{a.role.replace('_', ' ')}</div></td>
                  <td className="font-mono text-xs">{a.action}{a.denied && <Badge tone="red" className="ml-1">denied</Badge>}</td>
                  <td className="text-xs">{s.businesses.find((b) => b.id === a.businessId)?.name ?? 'â€”'}</td>
                  <td className="text-xs">{a.target && <b>{a.target} </b>}{a.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!list.length && <Empty>No entries</Empty>}
        </div>
      </Card>
    </div>
  );
}

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api/client';
import { useApi } from '../../lib/hooks';
import { fmtDate, fmtDateTime, money } from '../../lib/util';
import { useAuth } from '../../store/auth';
import { usePlatform } from '../../store/platform';
import { Badge, Card, Confirm, Empty, Field, Modal, PageHeader, Stat, Tabs, Toggle, act, cx } from '../../components/ui/ui';
import { P, SupportSessionModal, useIsOwner } from './AdminApp';

export interface Plan {
  id: string; name: string; description: string; price: number; billingDays: number; trialDays: number; active: boolean; public: boolean;
  limits: { locations: number; barbers: number; monthlyTickets: number; bookingDaysAhead: number; smsPerMonth: number };
  features: { whatsapp: boolean; push: boolean; sms: boolean; tv: boolean; bookings: boolean; analytics: boolean };
  _count?: { subscriptions: number };
}
interface Coupon { code: string; pct: number; cycles: number; maxUses: number; uses: number; expiresAt: string; active: boolean; note: string | null }
const ts = (s: string) => fmtDateTime(Date.parse(s));
const payTone = (s: string) => (s === 'success' ? 'green' : s === 'pending' ? 'amber' : s === 'refunded' ? 'slate' : 'red');

// ───────────── plans & coupons ─────────────
export function PlansPage() {
  const isOwner = useIsOwner();
  const plans = useApi<Plan[]>(`${P}/plans`);
  const coupons = useApi<Coupon[]>(`${P}/coupons`);
  const [edit, setEdit] = useState<Plan | 'new' | null>(null);
  const [coupon, setCoupon] = useState(false);
  return (
    <div className="space-y-4">
      <PageHeader title="Plans & coupons" actions={isOwner && <><button className="btn-secondary" onClick={() => setCoupon(true)}>New coupon</button><button className="btn-primary" onClick={() => setEdit('new')}>New plan</button></>} />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {(plans.data ?? []).map((p) => (
          <Card key={p.id} title={<span className="flex items-center gap-2">{p.name}{!p.active && <Badge>inactive</Badge>}{!p.public && <Badge tone="violet">hidden</Badge>}</span>} actions={isOwner && <button className="btn-ghost btn-sm" onClick={() => setEdit(p)}>Edit</button>}>
            <div className="text-2xl font-bold">{money(p.price)}<span className="text-sm font-normal text-slate-500"> / {p.billingDays} days</span></div>
            <p className="text-sm text-slate-500">{p.description}</p>
            <ul className="mt-2 space-y-0.5 text-xs text-slate-600">
              <li>{p.limits.locations} location(s) · {p.limits.barbers} barbers · {p.limits.monthlyTickets} tickets/mo</li>
              <li>Bookings {p.limits.bookingDaysAhead} days ahead · {p.limits.smsPerMonth} SMS/mo · {p.trialDays}-day trial</li>
              <li>{Object.entries(p.features).filter(([, v]) => v).map(([k]) => k).join(', ')}</li>
            </ul>
            <div className="mt-2 text-xs text-slate-400">{p._count?.subscriptions ?? 0} subscription(s)</div>
          </Card>
        ))}
      </div>
      <Card title="Coupons" pad={false}>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Code</th><th>Discount</th><th>Uses</th><th>Expires</th><th>Status</th><th>Note</th></tr></thead>
            <tbody>{(coupons.data ?? []).map((c) => <tr key={c.code}><td className="font-mono font-semibold">{c.code}</td><td>{c.pct}% × {c.cycles} cycle(s)</td><td>{c.uses}/{c.maxUses}</td><td className="text-xs">{fmtDate(Date.parse(c.expiresAt))}</td><td><Badge tone={c.active && Date.parse(c.expiresAt) > Date.now() ? 'green' : 'slate'}>{c.active ? (Date.parse(c.expiresAt) > Date.now() ? 'active' : 'expired') : 'off'}</Badge></td><td className="text-xs">{c.note}</td></tr>)}</tbody>
          </table>
          {coupons.data && !coupons.data.length && <Empty>No coupons</Empty>}
        </div>
      </Card>
      {edit && <PlanModal plan={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onDone={plans.reload} />}
      <CouponModal open={coupon} onClose={() => setCoupon(false)} onDone={coupons.reload} />
    </div>
  );
}

function PlanModal({ plan, onClose, onDone }: { plan: Plan | null; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState<Omit<Plan, 'id' | '_count'>>(plan ? { name: plan.name, description: plan.description, price: plan.price, billingDays: plan.billingDays, trialDays: plan.trialDays, active: plan.active, public: plan.public, limits: { ...plan.limits }, features: { ...plan.features } } : {
    name: '', description: '', price: 100, billingDays: 30, trialDays: 14, active: true, public: true,
    limits: { locations: 1, barbers: 5, monthlyTickets: 2000, bookingDaysAhead: 7, smsPerMonth: 100 },
    features: { whatsapp: true, push: true, sms: true, tv: false, bookings: true, analytics: false },
  });
  const num = (v: string) => Number(v) || 0;
  return (
    <Modal open onClose={onClose} wide title={plan ? `Edit ${plan.name}` : 'New plan'} footer={<button className="btn-primary" onClick={async () => {
      const ok = await act((plan ? api.patch(`${P}/plans/${plan.id}`, f) : api.post(`${P}/plans`, f)).then(() => true), 'Plan saved');
      if (ok) { onDone(); onClose(); }
    }}>Save</button>}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Price (GHS)"><input type="number" className="input" value={f.price} onChange={(e) => setF({ ...f, price: num(e.target.value) })} /></Field>
        <Field label="Billing days"><input type="number" className="input" value={f.billingDays} onChange={(e) => setF({ ...f, billingDays: num(e.target.value) })} /></Field>
        <Field label="Description" className="sm:col-span-2"><input className="input" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <Field label="Trial days"><input type="number" className="input" value={f.trialDays} onChange={(e) => setF({ ...f, trialDays: num(e.target.value) })} /></Field>
        {(Object.keys(f.limits) as (keyof Plan['limits'])[]).map((k) => <Field key={k} label={k}><input type="number" className="input" value={f.limits[k]} onChange={(e) => setF({ ...f, limits: { ...f.limits, [k]: num(e.target.value) } })} /></Field>)}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {(Object.keys(f.features) as (keyof Plan['features'])[]).map((k) => <Toggle key={k} checked={f.features[k]} onChange={(v) => setF({ ...f, features: { ...f.features, [k]: v } })} label={k} />)}
        <Toggle checked={f.active} onChange={(v) => setF({ ...f, active: v })} label="active" />
        <Toggle checked={f.public} onChange={(v) => setF({ ...f, public: v })} label="public" />
      </div>
    </Modal>
  );
}

function CouponModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ code: '', pct: 20, cycles: 1, maxUses: 100, expiresAt: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10), note: '' });
  return (
    <Modal open={open} onClose={onClose} title="Coupon" footer={<button className="btn-primary" onClick={async () => { if (await act(api.post(`${P}/coupons`, f).then(() => true), 'Coupon saved')) { onDone(); onClose(); } }}>Save</button>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Code"><input className="input uppercase" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></Field>
        <Field label="Discount %"><input type="number" className="input" value={f.pct} onChange={(e) => setF({ ...f, pct: Number(e.target.value) })} /></Field>
        <Field label="Billing cycles"><input type="number" className="input" value={f.cycles} onChange={(e) => setF({ ...f, cycles: Number(e.target.value) })} /></Field>
        <Field label="Max uses"><input type="number" className="input" value={f.maxUses} onChange={(e) => setF({ ...f, maxUses: Number(e.target.value) })} /></Field>
        <Field label="Expires"><input type="date" className="input" value={f.expiresAt} onChange={(e) => setF({ ...f, expiresAt: e.target.value })} /></Field>
        <Field label="Note"><input className="input" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

// ───────────── payments ─────────────
interface PayRow { id: string; reference: string; businessId: string; business: { name: string }; plan: { name: string }; amount: number; discount: number; network: string; phone: string; status: string; kind: string; auto: boolean; failureReason: string | null; createdAt: string }
export function PaymentsPage() {
  const isOwner = useIsOwner();
  const [status, setStatus] = useState('');
  const { data, reload } = useApi<PayRow[]>(`${P}/payments${status ? `?status=${status}` : ''}`);
  const [refund, setRefund] = useState<PayRow | null>(null);
  const ok = (data ?? []).filter((p) => p.status === 'success');
  return (
    <div className="space-y-4">
      <PageHeader title="Payments" actions={<select className="input w-40" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option>{['success', 'pending', 'failed', 'refunded'].map((s) => <option key={s}>{s}</option>)}</select>} />
      <div className="grid grid-cols-3 gap-3"><Stat label="Shown" value={data?.length ?? 0} /><Stat label="Collected" value={money(ok.reduce((a, p) => a + p.amount, 0))} tone="green" /><Stat label="Failed" value={(data ?? []).filter((p) => p.status === 'failed').length} /></div>
      <Card pad={false}>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>When</th><th>Business</th><th>Reference</th><th>Amount</th><th>MoMo</th><th>Status</th><th /></tr></thead>
            <tbody>{(data ?? []).map((p) => (
              <tr key={p.id}>
                <td className="text-xs">{ts(p.createdAt)}</td>
                <td><Link className="text-brand-700 hover:underline" to={`/admin/businesses/${p.businessId}`}>{p.business.name}</Link><div className="text-xs text-slate-500">{p.plan.name} · {p.kind}{p.auto ? ' · auto' : ''}</div></td>
                <td className="font-mono text-xs">{p.reference}</td>
                <td>{money(p.amount)}{p.discount > 0 && <div className="text-xs text-slate-500">−{money(p.discount)}</div>}</td>
                <td className="text-xs">{p.network} {p.phone}</td>
                <td><Badge tone={payTone(p.status)}>{p.status}</Badge>{p.failureReason && <div className="text-xs text-slate-500">{p.failureReason}</div>}</td>
                <td>{isOwner && p.status === 'success' && <button className="btn-ghost btn-sm text-rose-600" onClick={() => setRefund(p)}>Refund</button>}</td>
              </tr>
            ))}</tbody>
          </table>
          {data && !data.length && <Empty>No payments</Empty>}
        </div>
      </Card>
      <Confirm open={!!refund} onClose={() => setRefund(null)} title={`Refund ${refund?.reference}?`} body={refund && `${money(refund.amount)} to ${refund.business.name}. This is simulated — no money moves.`} needReason="Reason" danger confirmLabel="Refund" onConfirm={async (r) => { if (refund && await act(api.post(`${P}/payments/${refund.id}/refund`, { reason: r }).then(() => true), 'Refunded')) reload(); }} />
    </div>
  );
}

// ───────────── monitoring ─────────────
interface Monitoring {
  byChannel: { channel: string; status: string; _count: number }[];
  failures: { at: string; channel: string; kind: string; error: string | null; businessId: string | null; phone: string }[];
  incidents: { id: string; service: string; text: string; severity: string; at: string; resolvedAt: string | null }[];
  errors: { id: string; at: string; text: string; kind: string }[];
  lastQueueEvent: string | null;
}
export function MonitoringPage() {
  const { data: m, reload } = useApi<Monitoring>(`${P}/monitoring`);
  const [inc, setInc] = useState({ service: 'whatsapp', text: '', severity: 'minor' });
  const [open, setOpen] = useState(false);
  useEffect(() => { const iv = setInterval(reload, 30_000); return () => clearInterval(iv); }, [reload]);
  if (!m) return <Empty>Loading…</Empty>;
  const chans = ['push', 'whatsapp', 'sms'];
  const count = (c: string, s?: string) => m.byChannel.filter((x) => x.channel === c && (!s || x.status === s)).reduce((a, x) => a + x._count, 0);
  return (
    <div className="space-y-4">
      <PageHeader title="Monitoring" sub={`Last queue event: ${m.lastQueueEvent ? ts(m.lastQueueEvent) : 'none'}`} actions={<button className="btn-secondary" onClick={() => setOpen(true)}>Log incident</button>} />
      <div className="grid grid-cols-3 gap-3">
        {chans.map((c) => { const t = count(c); const f = count(c, 'failed'); return <Stat key={c} label={`${c} (24h)`} value={t} sub={`${f} failed${t ? ` · ${((f / t) * 100).toFixed(1)}%` : ''}`} tone={t && f / t > 0.05 ? 'red' : undefined} />; })}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Incidents">
          <ul className="space-y-2 text-sm">
            {m.incidents.map((i) => (
              <li key={i.id} className="flex items-start justify-between gap-2">
                <div><Badge tone={i.resolvedAt ? 'green' : i.severity === 'major' ? 'red' : 'amber'}>{i.resolvedAt ? 'resolved' : i.severity}</Badge> <b>{i.service}</b> — {i.text}<div className="text-xs text-slate-400">{ts(i.at)}</div></div>
                {!i.resolvedAt && <button className="btn-secondary btn-sm" onClick={async () => { if (await act(api.post(`${P}/incidents/${i.id}/resolve`).then(() => true), 'Resolved')) reload(); }}>Resolve</button>}
              </li>
            ))}
            {!m.incidents.length && <li className="text-xs text-slate-500">No incidents</li>}
          </ul>
        </Card>
        <Card title="Errors (24h)">
          <ul className="max-h-80 space-y-1 overflow-y-auto text-xs">{m.errors.map((e) => <li key={e.id} className="text-rose-700"><span className="text-slate-400">{ts(e.at)}</span> [{e.kind}] {e.text}</li>)}{!m.errors.length && <li className="text-slate-500">No errors</li>}</ul>
        </Card>
      </div>
      <Card title="Failed notifications (24h)" pad={false}>
        <div className="table-wrap">
          <table className="tbl"><tbody>{m.failures.map((f, i) => <tr key={i}><td className="text-xs">{ts(f.at)}</td><td>{f.channel}</td><td>{f.kind}</td><td className="text-xs">{f.phone}</td><td className="text-xs text-rose-700">{f.error}</td></tr>)}</tbody></table>
          {!m.failures.length && <Empty>No failures</Empty>}
        </div>
      </Card>
      <Modal open={open} onClose={() => setOpen(false)} title="Log incident" footer={<button className="btn-primary" onClick={async () => { if (await act(api.post(`${P}/incidents`, inc).then(() => true), 'Incident logged')) { setOpen(false); reload(); } }}>Save</button>}>
        <div className="space-y-3">
          <Field label="Service"><input className="input" value={inc.service} onChange={(e) => setInc({ ...inc, service: e.target.value })} /></Field>
          <Field label="What's happening"><textarea className="input" rows={3} value={inc.text} onChange={(e) => setInc({ ...inc, text: e.target.value })} /></Field>
          <Field label="Severity"><select className="input" value={inc.severity} onChange={(e) => setInc({ ...inc, severity: e.target.value })}><option>minor</option><option>major</option></select></Field>
        </div>
      </Modal>
    </div>
  );
}

// ───────────── support (requests + sessions) ─────────────
interface SupportTicket { id: string; businessId: string; business: { name: string }; subject: string; category: string; status: string; priority: string; messages: { at: string; from: string; name: string; text: string }[]; updatedAt: string }
interface Session { id: string; businessId: string; business: { name: string }; admin: { name: string }; adminId: string; reason: string; scope: string; startedAt: string; expiresAt: string; endedAt: string | null }
interface BizLite { id: string; name: string; slug: string; city: string }

export function SupportPage() {
  const [tab, setTab] = useState<'requests' | 'sessions'>('requests');
  return (
    <div className="space-y-4">
      <PageHeader title="Support" actions={<Tabs tabs={[{ id: 'requests', label: 'Requests' }, { id: 'sessions', label: 'Support sessions' }]} value={tab} onChange={setTab} />} />
      {tab === 'requests' ? <Requests /> : <Sessions />}
    </div>
  );
}

function Requests() {
  const [status, setStatus] = useState('open');
  const { data, reload } = useApi<SupportTicket[]>(`${P}/support-tickets${status ? `?status=${status}` : ''}`);
  const [sel, setSel] = useState<string | null>(null);
  const [text, setText] = useState('');
  const t = (data ?? []).find((x) => x.id === sel);
  const reply = async (st: string) => { if (t && await act(api.post(`${P}/support-tickets/${t.id}/reply`, { text, status: st }).then(() => true), 'Sent')) { setText(''); reload(); } };
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card title={<select className="input" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option><option value="open">Open</option><option value="pending">Pending</option><option value="resolved">Resolved</option></select>} pad={false}>
        <ul className="divide-y">
          {(data ?? []).map((x) => (
            <li key={x.id}><button onClick={() => setSel(x.id)} className={cx('w-full px-4 py-2 text-left text-sm', sel === x.id && 'bg-brand-50')}>
              <div className="flex items-center gap-1 font-medium">{x.priority === 'high' && <Badge tone="red">high</Badge>}{x.subject}</div>
              <div className="text-xs text-slate-500">{x.business.name} · {x.category} · {ts(x.updatedAt)}</div>
            </button></li>
          ))}
        </ul>
        {data && !data.length && <Empty>No requests</Empty>}
      </Card>
      <Card className="lg:col-span-2" title={t ? <span>{t.subject} <Badge>{t.status}</Badge></span> : 'Select a request'}>
        {t && (
          <div className="space-y-3">
            <Link className="text-sm text-brand-700 hover:underline" to={`/admin/businesses/${t.businessId}`}>{t.business.name} →</Link>
            <ul className="space-y-2">{t.messages.map((m, i) => <li key={i} className={cx('rounded-lg p-2 text-sm', m.from === 'admin' ? 'ml-8 bg-brand-50' : 'mr-8 bg-slate-100')}><div className="text-xs text-slate-500">{m.name} · {ts(m.at)}</div>{m.text}</li>)}</ul>
            <textarea className="input" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="Reply to the owner" />
            <div className="flex flex-wrap gap-2">
              <button className="btn-primary" onClick={() => reply('pending')}>Reply (pending)</button>
              <button className="btn-secondary" onClick={() => reply('resolved')}>Reply & resolve</button>
              {t.status === 'resolved' && <button className="btn-ghost" onClick={() => reply('open')}>Reopen</button>}
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}

function Sessions() {
  const me = useAuth((s) => s.user);
  const { supportSessionId, supportBusinessId, setSupport } = useAuth();
  const { data, reload } = useApi<Session[]>(`${P}/support-sessions`);
  const [q, setQ] = useState('');
  const biz = useApi<BizLite[]>(q.length > 1 ? `${P}/businesses?q=${encodeURIComponent(q)}` : null);
  const [start, setStart] = useState<BizLite | null>(null);
  const now = Date.now();
  const live = (s: Session) => !s.endedAt && Date.parse(s.expiresAt) > now;
  return (
    <div className="space-y-4">
      <Card title="Open a support session">
        <input className="input" placeholder="Find a business…" value={q} onChange={(e) => setQ(e.target.value)} />
        <ul className="mt-2 space-y-1">{(biz.data ?? []).slice(0, 8).map((b) => <li key={b.id} className="flex items-center justify-between text-sm"><span>{b.name} <span className="text-xs text-slate-500">{b.slug} · {b.city}</span></span><button className="btn-secondary btn-sm" onClick={() => setStart(b)}>Start</button></li>)}</ul>
      </Card>
      <Card title="Sessions" pad={false}>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Business</th><th>Admin</th><th>Scope</th><th>Reason</th><th>Started</th><th>Status</th><th /></tr></thead>
            <tbody>{(data ?? []).map((s) => (
              <tr key={s.id}>
                <td>{s.business.name}</td><td>{s.admin.name}</td><td><Badge tone={s.scope === 'write' ? 'amber' : 'blue'}>{s.scope}</Badge></td>
                <td className="text-xs">{s.reason}</td><td className="text-xs">{ts(s.startedAt)}</td>
                <td>{live(s) ? <Badge tone="green">until {fmtDateTime(Date.parse(s.expiresAt))}</Badge> : <Badge>ended</Badge>}</td>
                <td className="whitespace-nowrap">{live(s) && s.adminId === me?.id && <>
                  <button className="btn-secondary btn-sm" onClick={() => { setSupport(s.id, s.businessId); location.assign(`/owner/${s.businessId}`); }}>{supportSessionId === s.id && supportBusinessId === s.businessId ? 'Resume' : 'Enter'}</button>
                  <button className="btn-ghost btn-sm text-rose-600" onClick={async () => { if (await act(api.post(`${P}/support-sessions/${s.id}/end`).then(() => true), 'Session ended')) { if (supportSessionId === s.id) setSupport(); reload(); } }}>End</button>
                </>}</td>
              </tr>
            ))}</tbody>
          </table>
          {data && !data.length && <Empty>No sessions yet</Empty>}
        </div>
      </Card>
      {start && <SupportSessionModal open bizId={start.id} bizName={start.name} onClose={() => { setStart(null); reload(); }} />}
    </div>
  );
}

// ───────────── announcements ─────────────
interface Ann { id: string; title: string; body: string; audience: string; severity: string; active: boolean; by: string; createdAt: string }
export function AnnouncementsPage() {
  const isOwner = useIsOwner();
  const { data, reload } = useApi<Ann[]>(`${P}/announcements`);
  const reloadPlatform = usePlatform((p) => p.load);
  const [f, setF] = useState({ title: '', body: '', audience: 'all', severity: 'info' });
  const done = () => { reload(); reloadPlatform(); };
  return (
    <div className="space-y-4">
      <PageHeader title="Announcements" sub="Shown as a banner to the chosen audience" />
      {isOwner && (
        <Card title="New announcement">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Title"><input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Audience"><select className="input" value={f.audience} onChange={(e) => setF({ ...f, audience: e.target.value })}>{['all', 'owners', 'barbers', 'customers'].map((x) => <option key={x}>{x}</option>)}</select></Field>
              <Field label="Severity"><select className="input" value={f.severity} onChange={(e) => setF({ ...f, severity: e.target.value })}>{['info', 'warning', 'critical'].map((x) => <option key={x}>{x}</option>)}</select></Field>
            </div>
            <Field label="Body" className="sm:col-span-2"><textarea className="input" rows={2} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field>
          </div>
          <button className="btn-primary mt-3" onClick={async () => { if (await act(api.post(`${P}/announcements`, f).then(() => true), 'Published')) { setF({ ...f, title: '', body: '' }); done(); } }}>Publish</button>
        </Card>
      )}
      <Card pad={false}>
        <ul className="divide-y">
          {(data ?? []).map((a) => (
            <li key={a.id} className="flex items-start justify-between gap-3 px-4 py-3">
              <div className="text-sm"><div className="font-medium"><Badge tone={a.severity === 'critical' ? 'red' : a.severity === 'warning' ? 'amber' : 'blue'}>{a.severity}</Badge> {a.title} <span className="text-xs text-slate-400">→ {a.audience}</span></div><div className="text-slate-600">{a.body}</div><div className="text-xs text-slate-400">{a.by} · {ts(a.createdAt)}</div></div>
              {isOwner && <Toggle checked={a.active} onChange={async (v) => { if (await act(api.patch(`${P}/announcements/${a.id}`, { active: v }).then(() => true))) done(); }} label={a.active ? 'live' : 'off'} />}
            </li>
          ))}
        </ul>
        {data && !data.length && <Empty>No announcements</Empty>}
      </Card>
    </div>
  );
}

// ───────────── platform settings (owner) ─────────────
interface Settings {
  brandName: string; tagline: string; primaryColor: string; supportPhone: string; supportWhatsapp: string;
  defaultTrialDays: number; graceDays: number; reminderDays: number; signupsOpen: boolean;
  maintenance: { enabled: boolean; message: string };
  providerSim: { failureRates: { push: number; whatsapp: number; sms: number }; outages: { push: boolean; whatsapp: boolean; sms: boolean }; renewalSuccessRate: number };
}
interface AdminRow { id: string; name: string; email: string; role: string; active: boolean; lastLoginAt: string | null }

export function SettingsPage() {
  const { data, reload } = useApi<Settings>(`${P}/settings`);
  const reloadPlatform = usePlatform((p) => p.load);
  const [s, setS] = useState<Settings | null>(null);
  useEffect(() => { if (data) setS(data); }, [data]);
  if (!s) return <Empty>Loading…</Empty>;
  const save = async (patch: Partial<Settings>, msg = 'Saved') => { if (await act(api.patch(`${P}/settings`, patch).then(() => true), msg)) { reload(); reloadPlatform(); } };
  const ch = ['push', 'whatsapp', 'sms'] as const;
  return (
    <div className="space-y-4">
      <PageHeader title="Platform settings" />
      <Card title="Maintenance mode">
        <Toggle checked={s.maintenance.enabled} onChange={(v) => { const m = { ...s.maintenance, enabled: v }; setS({ ...s, maintenance: m }); save({ maintenance: m }, v ? 'Maintenance ON' : 'Maintenance off'); }} label="Block all owners, barbers and customers (admins still get in)" />
        <Field label="Message" className="mt-2"><input className="input" value={s.maintenance.message} onChange={(e) => setS({ ...s, maintenance: { ...s.maintenance, message: e.target.value } })} onBlur={() => save({ maintenance: s.maintenance })} /></Field>
      </Card>
      <Card title="Brand & business rules">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Brand name"><input className="input" value={s.brandName} onChange={(e) => setS({ ...s, brandName: e.target.value })} /></Field>
          <Field label="Tagline" className="sm:col-span-2"><input className="input" value={s.tagline} onChange={(e) => setS({ ...s, tagline: e.target.value })} /></Field>
          <Field label="Primary colour"><input type="color" className="input h-10" value={s.primaryColor} onChange={(e) => setS({ ...s, primaryColor: e.target.value })} /></Field>
          <Field label="Support phone"><input className="input" value={s.supportPhone} onChange={(e) => setS({ ...s, supportPhone: e.target.value })} /></Field>
          <Field label="Support WhatsApp"><input className="input" value={s.supportWhatsapp} onChange={(e) => setS({ ...s, supportWhatsapp: e.target.value })} /></Field>
          <Field label="Default trial days"><input type="number" className="input" value={s.defaultTrialDays} onChange={(e) => setS({ ...s, defaultTrialDays: Number(e.target.value) })} /></Field>
          <Field label="Grace days after failed renewal"><input type="number" className="input" value={s.graceDays} onChange={(e) => setS({ ...s, graceDays: Number(e.target.value) })} /></Field>
          <Field label="Renewal reminder days"><input type="number" className="input" value={s.reminderDays} onChange={(e) => setS({ ...s, reminderDays: Number(e.target.value) })} /></Field>
        </div>
        <div className="mt-3"><Toggle checked={s.signupsOpen} onChange={(v) => setS({ ...s, signupsOpen: v })} label="Public sign-ups open" /></div>
        <button className="btn-primary mt-3" onClick={() => save({ brandName: s.brandName, tagline: s.tagline, primaryColor: s.primaryColor, supportPhone: s.supportPhone, supportWhatsapp: s.supportWhatsapp, defaultTrialDays: s.defaultTrialDays, graceDays: s.graceDays, reminderDays: s.reminderDays, signupsOpen: s.signupsOpen })}>Save</button>
      </Card>
      <Card title="Provider simulation" actions={<span className="text-xs text-slate-500">WhatsApp, SMS and MoMo are simulated</span>}>
        <div className="grid gap-3 sm:grid-cols-3">
          {ch.map((c) => (
            <div key={c} className="space-y-2 rounded-lg border p-3">
              <div className="font-medium">{c}</div>
              <Field label={`Failure rate ${(s.providerSim.failureRates[c] * 100).toFixed(0)}%`}><input type="range" min={0} max={1} step={0.05} value={s.providerSim.failureRates[c]} onChange={(e) => setS({ ...s, providerSim: { ...s.providerSim, failureRates: { ...s.providerSim.failureRates, [c]: Number(e.target.value) } } })} /></Field>
              <Toggle checked={s.providerSim.outages[c]} onChange={(v) => setS({ ...s, providerSim: { ...s.providerSim, outages: { ...s.providerSim.outages, [c]: v } } })} label="Outage" />
            </div>
          ))}
        </div>
        <Field label={`Auto-renewal success rate ${(s.providerSim.renewalSuccessRate * 100).toFixed(0)}%`} className="mt-3"><input type="range" min={0} max={1} step={0.05} value={s.providerSim.renewalSuccessRate} onChange={(e) => setS({ ...s, providerSim: { ...s.providerSim, renewalSuccessRate: Number(e.target.value) } })} /></Field>
        <button className="btn-primary mt-3" onClick={() => save({ providerSim: s.providerSim })}>Save simulation</button>
      </Card>
      <AdminsCard />
    </div>
  );
}

function AdminsCard() {
  const me = useAuth((s) => s.user);
  const { data, reload } = useApi<AdminRow[]>(`${P}/admins`);
  const [f, setF] = useState({ name: '', email: '', role: 'support_agent', password: '' });
  const [open, setOpen] = useState(false);
  return (
    <Card title="Admin accounts" actions={<button className="btn-secondary btn-sm" onClick={() => setOpen(true)}>Add admin</button>} pad={false}>
      <table className="tbl"><tbody>{(data ?? []).map((a) => (
        <tr key={a.id}>
          <td className="font-medium">{a.name}<div className="text-xs text-slate-500">{a.email}</div></td>
          <td>{a.id === me?.id ? <Badge>{a.role.replace('_', ' ')}</Badge> : <select className="input" value={a.role} onChange={async (e) => { if (await act(api.patch(`${P}/admins/${a.id}`, { role: e.target.value }).then(() => true), 'Role changed')) reload(); }}><option value="support_agent">support agent</option><option value="platform_owner">platform owner</option></select>}</td>
          <td className="text-xs text-slate-500">{a.lastLoginAt ? ts(a.lastLoginAt) : 'never'}</td>
          <td>{a.id !== me?.id && <Toggle checked={a.active} onChange={async (v) => { if (await act(api.patch(`${P}/admins/${a.id}`, { active: v }).then(() => true), v ? 'Enabled' : 'Disabled')) reload(); }} label={a.active ? 'active' : 'disabled'} />}</td>
        </tr>
      ))}</tbody></table>
      <Modal open={open} onClose={() => setOpen(false)} title="Add admin" footer={<button className="btn-primary" onClick={async () => { if (await act(api.post(`${P}/admins`, f).then(() => true), 'Admin added')) { setOpen(false); setF({ name: '', email: '', role: 'support_agent', password: '' }); reload(); } }}>Add</button>}>
        <div className="space-y-3">
          <Field label="Name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Email"><input className="input" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
          <Field label="Role"><select className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}><option value="support_agent">Support agent</option><option value="platform_owner">Platform owner</option></select></Field>
          <Field label="Temporary password"><input type="password" className="input" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
        </div>
      </Modal>
    </Card>
  );
}

// ───────────── provider sandbox ─────────────
interface Sandbox {
  whatsapp: { id: string; phone: string; at: string; dir: string; text: string; status: string | null }[];
  sms: { id: string; phone: string; at: string; title: string; body: string; status: string; error: string | null }[];
  pendingPayments: (PayRow & { ageMin: number })[];
  promptTimeoutMin: number;
}
export function SandboxPage() {
  const isOwner = useIsOwner();
  const { data, reload } = useApi<Sandbox>(`${P}/sandbox`);
  const [tab, setTab] = useState<'momo' | 'whatsapp' | 'sms'>('momo');
  useEffect(() => { const iv = setInterval(reload, 10_000); return () => clearInterval(iv); }, [reload]);
  if (!data) return <Empty>Loading…</Empty>;
  return (
    <div className="space-y-4">
      <PageHeader title="Provider sandbox" sub="Everything the simulated WhatsApp, SMS and MoMo providers did" actions={<Tabs tabs={[{ id: 'momo', label: `MoMo (${data.pendingPayments.length})` }, { id: 'whatsapp', label: 'WhatsApp' }, { id: 'sms', label: 'SMS' }]} value={tab} onChange={setTab} />} />
      {tab === 'momo' && (
        <Card title="Pending MoMo prompts" pad={false}>
          <p className="px-4 pt-3 text-xs text-slate-500">Prompts time out after {data.promptTimeoutMin} min. {isOwner ? 'You can answer on the customer\'s behalf for testing.' : ''}</p>
          <div className="table-wrap">
            <table className="tbl"><tbody>{data.pendingPayments.map((p) => (
              <tr key={p.id}>
                <td>{p.business.name}<div className="text-xs text-slate-500">{p.plan.name} · {p.network} {p.phone}</div></td>
                <td>{money(p.amount)}</td><td className="text-xs">{p.ageMin} min ago</td>
                <td className="whitespace-nowrap">{isOwner && (['success', 'declined', 'insufficient', 'wrong_pin', 'timeout'] as const).map((o) => <button key={o} className={cx('btn-sm', o === 'success' ? 'btn-primary' : 'btn-ghost')} onClick={async () => { if (await act(api.post(`${P}/sandbox/payments/${p.id}/resolve`, { outcome: o }).then(() => true), `Marked ${o}`)) reload(); }}>{o.replace('_', ' ')}</button>)}</td>
              </tr>
            ))}</tbody></table>
            {!data.pendingPayments.length && <Empty>No pending prompts</Empty>}
          </div>
        </Card>
      )}
      {tab === 'whatsapp' && (
        <Card title="WhatsApp messages" pad={false}>
          <table className="tbl"><tbody>{data.whatsapp.map((m) => <tr key={m.id}><td className="text-xs">{ts(m.at)}</td><td className="text-xs">{m.phone}</td><td><Badge tone={m.dir === 'in' ? 'violet' : 'blue'}>{m.dir}</Badge></td><td className="text-sm">{m.text}</td><td>{m.status === 'failed' && <Badge tone="red">failed</Badge>}</td></tr>)}</tbody></table>
          {!data.whatsapp.length && <Empty>No messages</Empty>}
        </Card>
      )}
      {tab === 'sms' && (
        <Card title="SMS" pad={false}>
          <table className="tbl"><tbody>{data.sms.map((m) => <tr key={m.id}><td className="text-xs">{ts(m.at)}</td><td className="text-xs">{m.phone}</td><td className="text-sm"><b>{m.title}</b> {m.body}</td><td><Badge tone={m.status === 'failed' ? 'red' : 'green'}>{m.status}</Badge>{m.error && <div className="text-xs text-rose-700">{m.error}</div>}</td></tr>)}</tbody></table>
          {!data.sms.length && <Empty>No SMS</Empty>}
        </Card>
      )}
    </div>
  );
}

// ───────────── audit (owner) ─────────────
interface Audit { id: string; at: string; actor: string; role: string; action: string; businessId: string | null; target: string | null; detail: string | null; denied: boolean; ip: string | null }
export function AuditPage() {
  const [denied, setDenied] = useState(false);
  const [q, setQ] = useState('');
  const { data } = useApi<Audit[]>(`${P}/audit${denied ? '?denied=1' : ''}`);
  const rows = (data ?? []).filter((a) => !q || `${a.actor} ${a.action} ${a.target} ${a.detail}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="space-y-4">
      <PageHeader title="Audit log" actions={<><input className="input w-48" placeholder="Filter" value={q} onChange={(e) => setQ(e.target.value)} /><Toggle checked={denied} onChange={setDenied} label="Denied only" /></>} />
      <Card pad={false}>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Target</th><th>Detail</th></tr></thead>
            <tbody>{rows.map((a) => (
              <tr key={a.id} className={cx(a.denied && 'bg-rose-50')}>
                <td className="text-xs">{ts(a.at)}</td>
                <td>{a.actor}<div className="text-xs text-slate-500">{a.role}</div></td>
                <td className="font-mono text-xs">{a.action}{a.denied && <Badge tone="red" className="ml-1">denied</Badge>}</td>
                <td className="text-xs">{a.businessId ? <Link className="text-brand-700 hover:underline" to={`/admin/businesses/${a.businessId}`}>{a.target ?? 'business'}</Link> : a.target}</td>
                <td className="text-xs">{a.detail}</td>
              </tr>
            ))}</tbody>
          </table>
          {data && !rows.length && <Empty>No entries</Empty>}
        </div>
      </Card>
    </div>
  );
}

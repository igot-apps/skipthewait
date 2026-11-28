// Landing, sign-in (staff + platform), invite acceptance and business sign-up.
import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { CheckCircle2, LogIn, Scissors, Store } from 'lucide-react';
import toast from 'react-hot-toast';
import { api } from '../api/client';
import { useApi } from '../lib/hooks';
import { money } from '../lib/util';
import { useAuth, type User } from '../store/auth';
import { usePlatform } from '../store/platform';
import { MaintenanceGate } from '../components/layout/Banners';
import { Field, Tabs, act, cx } from '../components/ui/ui';

type LoginResult = { accessToken: string; refreshToken: string; user: User } | { chooseBusiness: { id: string; name: string; role: string }[] };

/** Where a signed-in user belongs. */
export function homeFor(u?: User) {
  if (!u) return '/login';
  if (u.kind === 'admin') return '/admin';
  return u.role === 'owner' ? `/owner/${u.businessId}` : '/barber';
}

export default function Home() {
  const s = usePlatform((p) => p.settings);
  const user = useAuth((a) => a.user);
  if (user) return <Navigate to={homeFor(user)} replace />;
  return (
    <div className="min-h-screen bg-gradient-to-b from-brand-50 to-white">
      <div className="mx-auto max-w-4xl px-4 py-10 md:py-16">
        <div className="flex items-center gap-2 text-brand-700"><Scissors /><span className="text-lg font-semibold">{s.brandName}</span></div>
        <h1 className="mt-6 text-3xl font-bold text-slate-900 md:text-4xl">{s.tagline}.</h1>
        <p className="mt-3 max-w-xl text-slate-600">Customers join your queue from home with a QR code or link, get WhatsApp and push alerts when it is time to leave, and arrive just before their turn.</p>
        <div className="mt-6 flex flex-wrap gap-3">
          {s.signupsOpen && <Link to="/signup" className="btn-primary btn-lg"><Store size={18} />Start free trial</Link>}
          <Link to="/login" className="btn-secondary btn-lg"><LogIn size={18} />Sign in</Link>
        </div>
        <div className="mt-10 grid gap-3 sm:grid-cols-3">
          {[
            ['For customers', 'No app, no account. Scan, join, and wait wherever you like.'],
            ['For barbers', 'One tap to call, start and finish. Shared queue, fair order.'],
            ['For owners', 'Live queue, bookings, reports. Pay monthly with Mobile Money.'],
          ].map(([t, d]) => <div key={t} className="card p-4"><div className="font-semibold">{t}</div><div className="mt-1 text-sm text-slate-600">{d}</div></div>)}
        </div>
      </div>
    </div>
  );
}

export function Login() {
  const nav = useNavigate();
  const login = useAuth((a) => a.login);
  const [tab, setTab] = useState<'staff' | 'invite' | 'platform'>(new URLSearchParams(location.search).get('invite') ? 'invite' : 'staff');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState(new URLSearchParams(location.search).get('invite') ?? '');
  const [choices, setChoices] = useState<{ id: string; name: string; role: string }[] | null>(null);
  const [busy, setBusy] = useState(false);

  const finish = (r: LoginResult) => {
    if ('chooseBusiness' in r) { setChoices(r.chooseBusiness); return; }
    login(r);
    toast.success(`Welcome, ${r.user.name.split(' ')[0]}`);
    nav(homeFor(r.user), { replace: true });
  };
  const submit = async (businessId?: string) => {
    setBusy(true);
    const p = tab === 'platform' ? api.post<LoginResult>('/api/auth/platform/login', { email, password })
      : tab === 'invite' ? api.post<LoginResult>('/api/auth/invite/accept', { phone, code, password })
      : api.post<LoginResult>('/api/auth/login', { phone, password, businessId });
    const r = await act(p);
    setBusy(false);
    if (r) finish(r);
  };

  return (
    <MaintenanceGate>
      <div className="grid min-h-screen place-items-center bg-slate-50 p-4">
        <div className="card w-full max-w-sm p-5">
          <Link to="/" className="mb-4 flex items-center gap-2 font-semibold text-brand-700"><Scissors size={18} />{usePlatform.getState().settings.brandName}</Link>
          <Tabs tabs={[{ id: 'staff', label: 'Shop staff' }, { id: 'invite', label: 'I have an invite' }, { id: 'platform', label: 'Platform' }]} value={tab} onChange={(t) => { setTab(t); setChoices(null); }} />
          {choices ? (
            <div className="mt-4 space-y-2">
              <div className="text-sm text-slate-600">You work at more than one business. Choose one:</div>
              {choices.map((c) => <button key={c.id} className="btn-secondary w-full justify-between" onClick={() => submit(c.id)}>{c.name}<span className="text-xs text-slate-500">{c.role}</span></button>)}
            </div>
          ) : (
            <form className="mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
              {tab === 'platform'
                ? <Field label="Email"><input className="input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
                : <Field label="Phone number"><input className="input" inputMode="tel" autoComplete="username" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0241234567" /></Field>}
              {tab === 'invite' && <Field label="6-digit invite code" hint="Your shop owner gave you this code."><input className="input" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} /></Field>}
              <Field label={tab === 'invite' ? 'Choose a password (8+ characters)' : 'Password'}><input className="input" type="password" autoComplete={tab === 'invite' ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
              <button className="btn-primary w-full" disabled={busy}>{tab === 'invite' ? 'Join my shop' : 'Sign in'}</button>
            </form>
          )}
        </div>
      </div>
    </MaintenanceGate>
  );
}

interface Plan { id: string; name: string; price: number; billingDays: number; trialDays: number; limits: { locations: number; barbers: number } }

export function Signup() {
  const s = usePlatform((p) => p.settings);
  const nav = useNavigate();
  const login = useAuth((a) => a.login);
  const { data: plans } = useApi<Plan[]>('/api/public/plans');
  const [f, setF] = useState({ name: '', ownerName: '', ownerPhone: '', email: '', city: 'Accra', locationName: 'Main shop', address: '', planId: 'plan_starter', password: '' });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const [busy, setBusy] = useState(false);
  if (!s.signupsOpen) return <div className="p-8 text-center text-slate-600">New sign-ups are paused right now. Please check back soon.</div>;
  const submit = async () => {
    setBusy(true);
    const r = await act(api.post('/api/public/signup', f), 'Business created — your free trial has started');
    if (r) {
      const l = await act(api.post<{ accessToken: string; refreshToken: string; user: User }>('/api/auth/login', { phone: f.ownerPhone, password: f.password }));
      if (l && 'user' in l) { login(l); nav(homeFor(l.user)); }
    }
    setBusy(false);
  };
  return (
    <MaintenanceGate>
      <div className="mx-auto max-w-2xl p-4 md:p-8">
        <Link to="/" className="text-sm text-brand-700">← {s.brandName}</Link>
        <h1 className="mt-2 text-2xl font-semibold">Start your free trial</h1>
        <p className="text-slate-600">No card needed — pay with Mobile Money when you're ready.</p>
        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          {(plans ?? []).filter((p) => p.billingDays <= 31).map((p) => (
            <button key={p.id} onClick={() => setF({ ...f, planId: p.id })} className={cx('card p-3 text-left', f.planId === p.id && 'ring-2 ring-brand-500')}>
              <div className="font-semibold">{p.name}</div>
              <div className="text-lg font-semibold text-brand-700">{money(p.price)}<span className="text-xs font-normal text-slate-500">/month</span></div>
              <div className="text-xs text-slate-500">{p.limits.locations} location(s) · {p.limits.barbers} barbers · {p.trialDays}-day trial</div>
            </button>
          ))}
        </div>
        <form className="card mt-4 grid gap-3 p-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <Field label="Business name"><input className="input" value={f.name} onChange={set('name')} placeholder="e.g. Sharp Cuts" /></Field>
          <Field label="Your name"><input className="input" value={f.ownerName} onChange={set('ownerName')} autoComplete="name" /></Field>
          <Field label="Phone (MoMo / WhatsApp)" hint="You sign in with this number."><input className="input" inputMode="tel" value={f.ownerPhone} onChange={set('ownerPhone')} placeholder="0241234567" autoComplete="tel" /></Field>
          <Field label="Password (8+ characters)"><input className="input" type="password" value={f.password} onChange={set('password')} autoComplete="new-password" /></Field>
          <Field label="Email (optional)"><input className="input" type="email" value={f.email} onChange={set('email')} /></Field>
          <Field label="City"><input className="input" value={f.city} onChange={set('city')} /></Field>
          <Field label="First location name"><input className="input" value={f.locationName} onChange={set('locationName')} /></Field>
          <Field label="Address / landmark"><input className="input" value={f.address} onChange={set('address')} /></Field>
          <div className="sm:col-span-2"><button className="btn-primary w-full" disabled={busy}><CheckCircle2 size={16} />Create my business</button></div>
        </form>
      </div>
    </MaintenanceGate>
  );
}

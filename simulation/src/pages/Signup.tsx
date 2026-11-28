import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2 } from 'lucide-react';
import { adminApi } from '../api';
import { useSim } from '../engine/store';
import { money } from '../engine/util';
import { Field, act, cx } from '../components/ui/ui';
import { MaintenanceGate } from '../components/layout/Banners';

export default function Signup() {
  const s = useSim();
  const nav = useNavigate();
  const plans = s.plans.filter((p) => p.active && p.public && p.billingDays <= 31);
  const [f, setF] = useState({ name: '', ownerName: '', ownerPhone: '', email: '', city: 'Accra', locationName: 'Main shop', address: '', planId: 'plan_starter' });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <MaintenanceGate>
      <div className="mx-auto max-w-2xl p-4 md:p-8">
        <h1 className="text-2xl font-semibold">Start your free trial</h1>
        <p className="text-slate-600">{s.settings.tagline}. No card needed — pay with Mobile Money when you're ready.</p>
        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          {plans.map((p) => (
            <button key={p.id} onClick={() => setF({ ...f, planId: p.id })} className={cx('card p-3 text-left', f.planId === p.id && 'ring-2 ring-brand-500')}>
              <div className="font-semibold">{p.name}</div>
              <div className="text-lg font-semibold text-brand-700">{money(p.price)}<span className="text-xs font-normal text-slate-500">/month</span></div>
              <div className="text-xs text-slate-500">{p.limits.locations} location(s) · {p.limits.barbers} barbers · {p.trialDays}-day trial</div>
            </button>
          ))}
        </div>
        <div className="card mt-4 grid gap-3 p-4 sm:grid-cols-2">
          <Field label="Business name"><input className="input" value={f.name} onChange={set('name')} placeholder="e.g. Sharp Cuts" /></Field>
          <Field label="Your name"><input className="input" value={f.ownerName} onChange={set('ownerName')} /></Field>
          <Field label="Phone (MoMo / WhatsApp)"><input className="input" value={f.ownerPhone} onChange={set('ownerPhone')} placeholder="0241234567" /></Field>
          <Field label="Email (optional)"><input className="input" value={f.email} onChange={set('email')} /></Field>
          <Field label="City"><input className="input" value={f.city} onChange={set('city')} /></Field>
          <Field label="First location name"><input className="input" value={f.locationName} onChange={set('locationName')} /></Field>
          <Field label="Address / landmark" className="sm:col-span-2"><input className="input" value={f.address} onChange={set('address')} /></Field>
          <div className="sm:col-span-2">
            <button className="btn-primary w-full" onClick={async () => {
              const b = await act(adminApi.publicSignup(f), 'Business created — trial started');
              if (b) nav(`/owner/${b.id}`);
            }}><CheckCircle2 size={16} />Create my business</button>
          </div>
        </div>
      </div>
    </MaintenanceGate>
  );
}

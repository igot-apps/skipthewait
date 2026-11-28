import { Link } from 'react-router-dom';
import { Crown, ExternalLink, Headset, Monitor, Scissors, Smartphone, Store, UserPlus } from 'lucide-react';
import { useSim } from '../engine/store';
import { InfoNote } from '../components/layout/Banners';

const STEPS = [
  'Register a new business (or run the “New business lifecycle” scenario) — it starts on a free trial.',
  'As Business Owner: finish onboarding — services, hours, queue policy, invite a barber.',
  'As Barber: accept the invite code, clock in, then call / start / complete customers.',
  'As Customer: open the shop link, join remotely, enable WhatsApp or push, watch your ticket move.',
  'As Business Owner: subscribe with simulated Mobile Money (approve, decline, insufficient funds…).',
  'Advance time 30 days: watch auto-renewal, a failed debit, the grace period, expiry and reactivation.',
  'As Platform Owner: see revenue, MRR, failures and audits; suspend, support and announce.',
];

export default function Home() {
  const s = useSim();
  const osu = s.locations.find((l) => l.slug === 'osu');
  const fadez = s.businesses.find((b) => b.slug === 'fadez');
  const cards = [
    { to: '/admin?as=owner', icon: <Crown />, title: 'Platform Owner', desc: 'Revenue, businesses, plans, payments, health, support & audit' },
    { to: '/admin?as=support', icon: <Headset />, title: 'Support Agent', desc: 'Limited role — audited, time-boxed access to businesses' },
    { to: fadez ? `/owner/${fadez.id}` : '/', icon: <Store />, title: 'Business Owner', desc: 'Fadez Barbering Lounge — 2 locations, Pro plan' },
    { to: osu ? `/barber/${osu.id}` : '/', icon: <Scissors />, title: 'Barber', desc: 'Fadez Osu shared queue — call, start, complete' },
    { to: fadez ? `/s/${fadez.slug}` : '/', icon: <Smartphone />, title: 'Customer', desc: 'What a customer sees after scanning the QR code' },
    { to: osu ? `/tv/${osu.id}` : '/', icon: <Monitor />, title: 'TV display', desc: '“Now serving” screen for the shop wall' },
    { to: '/signup', icon: <UserPlus />, title: 'Register a business', desc: 'Public signup that starts a free trial' },
  ];
  return (
    <div className="mx-auto max-w-5xl p-4 md:p-8">
      <h1 className="text-2xl font-semibold">SkipTheWait — full SaaS simulation</h1>
      <p className="mt-1 text-slate-600">Every interface below runs on one shared engine. Open several in separate tabs — they stay in sync live.</p>
      <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((c) => (
          <div key={c.title} className="card flex items-start gap-3 p-4">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-700">{c.icon}</div>
            <div className="min-w-0 flex-1">
              <Link to={c.to} className="font-semibold hover:text-brand-700">{c.title}</Link>
              <div className="text-xs text-slate-500">{c.desc}</div>
            </div>
            <a href={c.to} target="_blank" rel="noreferrer" title="Open in new tab" className="btn-ghost btn-sm"><ExternalLink size={14} /></a>
          </div>
        ))}
      </div>
      <div className="card mt-6 p-4">
        <div className="mb-2 font-semibold">Suggested walkthrough</div>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-700">
          {STEPS.map((x) => <li key={x}>{x}</li>)}
        </ol>
      </div>
      <div className="mt-4 space-y-2">
        <InfoNote>Time is simulated (Africa/Accra). Use the clock controls in the top bar or the <b>Control panel</b> to change speed, jump ahead, run scenarios and inject failures. The green dot shows which tab is driving the clock.</InfoNote>
        <InfoNote>Test number <b>0241112222</b> has two recent no-shows — remote joining and booking are blocked for it. Nothing here calls real payment, WhatsApp or SMS services.</InfoNote>
      </div>
    </div>
  );
}

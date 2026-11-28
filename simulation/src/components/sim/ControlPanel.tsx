import { useMemo, useState } from 'react';
import { Download, Play, RotateCcw, ShieldCheck, Upload } from 'lucide-react';
import toast from 'react-hot-toast';
import { simApi, errMsg } from '../../api';
import { exportState, importState, resetSimulation, setClock, useNow, useSim } from '../../engine/store';
import { SCENARIOS } from '../../engine/cmdSim';
import { DAY, HOUR, MIN, addDays, atTime, dayKey, fmtDateLong, fmtTime } from '../../engine/util';
import { useSession } from '../../store/session';
import { Badge, Drawer, Toggle, act, cx } from '../ui/ui';
import { ActivityLog } from './ActivityLog';

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <div className="border-b border-slate-100 px-4 py-4">
    <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">{title}</div>
    {children}
  </div>
);

export function ControlPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const s = useSim();
  const now = useNow();
  const session = useSession();
  const [locId, setLocId] = useState('loc_fadez_osu');
  const [bizId, setBizId] = useState('biz_kings-cut');
  const [probe, setProbe] = useState('biz_gents-den');
  const l = s.locations.find((x) => x.id === locId) ?? s.locations[0];
  const grouped = useMemo(() => s.businesses.map((b) => ({ b, locs: s.locations.filter((x) => x.businessId === b.id && x.status === 'active') })), [s.businesses, s.locations]);

  const nextOpening = () => {
    const tomorrow = addDays(dayKey(now), 1);
    const target = now < atTime(dayKey(now), '08:00') ? atTime(dayKey(now), '08:00') : atTime(tomorrow, '08:00');
    return target - now;
  };

  return (
    <Drawer open={open} onClose={onClose} title="Simulation control panel" width="max-w-xl">
      <Section title="Clock">
        <div className="mb-2 text-sm"><b>{fmtDateLong(now)}</b> · {fmtTime(now)} <Badge tone={s.clock.running ? 'green' : 'amber'}>{s.clock.running ? `running ${s.clock.speed}×` : 'paused'}</Badge></div>
        <div className="flex flex-wrap gap-1.5">
          <button className="btn-secondary btn-sm" onClick={() => setClock({ running: !s.clock.running })}>{s.clock.running ? 'Pause' : 'Resume'}</button>
          {[1, 5, 20, 60, 300].map((x) => <button key={x} className={cx('btn-sm', s.clock.speed === x ? 'btn-primary' : 'btn-secondary')} onClick={() => setClock({ speed: x })}>{x}×</button>)}
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {[['+5m', 5 * MIN], ['+15m', 15 * MIN], ['+1h', HOUR], ['+3h', 3 * HOUR], ['+1 day', DAY], ['+7 days', 7 * DAY], ['+30 days', 30 * DAY]].map(([label, ms]) => (
            <button key={label as string} className="btn-secondary btn-sm" onClick={() => act(setClock({ advanceMs: ms as number }), `Advanced ${label}`)}>{label}</button>
          ))}
          <button className="btn-secondary btn-sm" onClick={() => act(setClock({ advanceMs: nextOpening() }), 'Jumped to 08:00')}>Next 08:00</button>
        </div>
        <p className="mt-2 text-[11px] text-slate-500">Advancing processes every minute in order: timers, arrivals, notifications, renewals and day rollovers. Large jumps take a moment.</p>
      </Section>

      <Section title="Scenario presets">
        <div className="grid gap-2 sm:grid-cols-2">
          {SCENARIOS.map((sc) => (
            <button key={sc.id} className="rounded-lg border border-slate-200 p-2.5 text-left hover:border-brand-500 hover:bg-brand-50" onClick={() => act(simApi.scenario(sc.id), `Scenario: ${sc.title}`)}>
              <div className="flex items-center gap-1 text-sm font-medium"><Play size={12} />{sc.title}</div>
              <div className="mt-0.5 text-[11px] leading-snug text-slate-500">{sc.desc}</div>
            </button>
          ))}
        </div>
      </Section>

      <Section title="Location tools">
        <select className="input mb-3" value={locId} onChange={(e) => setLocId(e.target.value)}>
          {grouped.map(({ b, locs }) => (
            <optgroup key={b.id} label={b.name}>
              {locs.map((x) => <option key={x.id} value={x.id}>{x.name}{x.autopilot.customers ? ' · autopilot' : ''}{x.outage ? ' · OFFLINE' : ''}</option>)}
            </optgroup>
          ))}
        </select>
        {l && (
          <>
            <div className="mb-3 grid gap-2 rounded-lg bg-slate-50 p-3 sm:grid-cols-2">
              <Toggle checked={l.autopilot.customers} onChange={(v) => simApi.autopilot(l.id, { customers: v })} label="Autopilot customers" />
              <Toggle checked={l.autopilot.barbers} onChange={(v) => simApi.autopilot(l.id, { barbers: v })} label="Autopilot barbers" />
              <label className="col-span-full flex items-center gap-2 text-xs text-slate-600">
                Demand {l.autopilot.intensity.toFixed(1)}×
                <input type="range" min={0.3} max={3} step={0.1} value={l.autopilot.intensity} onChange={(e) => simApi.autopilot(l.id, { intensity: Number(e.target.value) })} className="flex-1" />
              </label>
              <p className="col-span-full text-[11px] text-slate-500">Turn off autopilot barbers to run the barber app yourself while simulated customers keep arriving.</p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button className="btn-secondary btn-sm" onClick={() => act(simApi.customers(l.id, 1, 'remote'), (r) => `${r.ok} remote customer joined${r.errors.length ? ` · ${r.errors[0]}` : ''}`)}>+1 remote</button>
              <button className="btn-secondary btn-sm" onClick={() => act(simApi.customers(l.id, 1, 'onsite'), (r) => `${r.ok} walk-in joined${r.errors.length ? ` · ${r.errors[0]}` : ''}`)}>+1 walk-in</button>
              <button className="btn-secondary btn-sm" onClick={() => act(simApi.customers(l.id, 5, 'mixed'), (r) => `${r.ok}/5 joined`)}>+5 mixed</button>
              <button className="btn-secondary btn-sm" onClick={() => act(simApi.busyDay(l.id), 'Busy day started (1.8× demand)')}>Busy day</button>
              <button className="btn-secondary btn-sm" onClick={() => act(simApi.bookings(l.id, 5, 7), (n) => `${n} bookings created`)}>+5 future bookings</button>
              <button className="btn-secondary btn-sm" onClick={() => act(simApi.late(l.id), 'Next remote customers will be late')}>Late arrivals</button>
              <button className="btn-secondary btn-sm" onClick={() => act(simApi.absent(l.id), 'Next 2 remote customers will not show')}>Absent customers</button>
              <button className="btn-secondary btn-sm" onClick={() => act(simApi.sick(l.id), (n) => `${n} called in sick`)}>Barber calls in sick</button>
              <button className="btn-secondary btn-sm" onClick={() => act(simApi.extraBarber(l.id, addDays(dayKey(now), 1)), 'Extra barber scheduled tomorrow')}>Extra barber tomorrow</button>
              <button className={l.outage ? 'btn-danger btn-sm' : 'btn-secondary btn-sm'} onClick={() => act(simApi.outage(l.id, !l.outage), l.outage ? 'Back online — outbox synced' : 'Shop internet down')}>{l.outage ? `Restore internet (${l.outbox.length} queued)` : 'Shop internet outage'}</button>
              <button className="btn-secondary btn-sm" onClick={() => act(simApi.simultaneous(l.id), (r) => r.join(' · '))}>Simultaneous “Call next”</button>
              <button className="btn-secondary btn-sm" onClick={() => act(simApi.fakeBookings(l.id), 'Fake booking attack simulated — see activity log')}>Fake booking attack</button>
            </div>
          </>
        )}
      </Section>

      <Section title="Notification gateways">
        <div className="space-y-2">
          {(['whatsapp', 'push', 'sms'] as const).map((ch) => (
            <div key={ch} className="flex items-center gap-3">
              <div className="w-24 text-sm capitalize">{ch === 'whatsapp' ? 'WhatsApp' : ch === 'push' ? 'Web Push' : 'SMS'}</div>
              <Toggle checked={s.sim.outages[ch]} onChange={(v) => act(simApi.gateway(ch, v))} label={<span className="text-xs">Outage</span>} />
              <label className="flex flex-1 items-center gap-2 text-xs text-slate-500">
                fail {Math.round(s.sim.failureRates[ch] * 100)}%
                <input type="range" min={0} max={0.6} step={0.01} className="flex-1" value={s.sim.failureRates[ch]} onChange={(e) => simApi.config({ failureRates: { ...s.sim.failureRates, [ch]: Number(e.target.value) } })} />
              </label>
            </div>
          ))}
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {([['renewalSuccessRate', 'MoMo renewal success'], ['noShowRate', 'Customer no-show rate'], ['lateRate', 'Late arrival rate'], ['waOptInRate', 'WhatsApp opt-in rate']] as const).map(([k, label]) => (
            <label key={k} className="text-xs text-slate-600">
              {label}: <b>{Math.round(s.sim[k] * 100)}%</b>
              <input type="range" min={0} max={1} step={0.01} className="w-full" value={s.sim[k]} onChange={(e) => simApi.config({ [k]: Number(e.target.value) })} />
            </label>
          ))}
        </div>
      </Section>

      <Section title="Subscription events">
        <select className="input mb-2" value={bizId} onChange={(e) => setBizId(e.target.value)}>
          {s.businesses.map((b) => <option key={b.id} value={b.id}>{b.name} · {b.subscription.status}</option>)}
        </select>
        <div className="flex flex-wrap gap-1.5">
          <button className="btn-secondary btn-sm" onClick={() => act(simApi.subscription(bizId, 'trial_tomorrow'), 'Trial now ends in 24h')}>Trial ends tomorrow</button>
          <button className="btn-secondary btn-sm" onClick={() => act(simApi.subscription(bizId, 'renew_now'), 'Renewal due in 2 min')}>Renewal due now</button>
          <button className="btn-secondary btn-sm" onClick={() => act(simApi.subscription(bizId, 'fail_next'), 'Next MoMo renewal will fail')}>Fail next renewal</button>
          <button className="btn-secondary btn-sm" onClick={() => act(simApi.subscription(bizId, 'grace_end'), 'Grace ends in 2 min')}>End grace period</button>
          <button className="btn-danger btn-sm" onClick={() => act(simApi.subscription(bizId, 'expire'), 'Subscription expired')}>Force expire</button>
        </div>
      </Section>

      <Section title="Data isolation check">
        <p className="mb-2 text-xs text-slate-500">Attempts to read another business as your current role (<b>{session.role.replace('_', ' ')}</b>). Denials are written to the audit log.</p>
        <div className="flex gap-2">
          <select className="input" value={probe} onChange={(e) => setProbe(e.target.value)}>
            {s.businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          <button className="btn-secondary" onClick={async () => {
            try {
              await simApi.crossTenantProbe(probe);
              toast.success('Allowed for this role');
            } catch (e) {
              toast.error(errMsg(e));
            }
          }}><ShieldCheck size={14} />Probe</button>
        </div>
      </Section>

      <Section title="Data">
        <div className="flex flex-wrap gap-2">
          <button className="btn-danger btn-sm" onClick={() => { if (confirm('Reset the whole simulation to the starting data? All tabs will reset.')) void resetSimulation().then(() => toast.success('Simulation reset')); }}><RotateCcw size={14} />Reset simulation</button>
          <button className="btn-secondary btn-sm" onClick={() => {
            const blob = new Blob([exportState()], { type: 'application/json' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = `skipthewait-sim-${dayKey(now)}.json`;
            a.click();
          }}><Download size={14} />Export state</button>
          <label className="btn-secondary btn-sm cursor-pointer"><Upload size={14} />Import
            <input type="file" accept="application/json" className="hidden" onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) await act(importState(await f.text()), 'State imported');
            }} />
          </label>
        </div>
      </Section>

      <div className="px-4 py-4">
        <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Live activity</div>
        <ActivityLog limit={80} />
      </div>
    </Drawer>
  );
}

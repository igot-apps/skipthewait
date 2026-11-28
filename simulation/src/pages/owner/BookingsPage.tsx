import { useMemo, useState } from 'react';
import { CalendarPlus, TrendingUp } from 'lucide-react';
import { ownerApi } from '../../api';
import { useNow } from '../../engine/store';
import { hoursFor, reservationSlots, shiftFor } from '../../engine/queue';
import { addDays, dayKey, fmtDate, fmtTime, keyToMs } from '../../engine/util';
import { useBiz } from './OwnerApp';
import { useLocPicker } from './LivePage';
import { Badge, Card, Empty, Field, Modal, PageHeader, STATUS_TONE, act, cx, statusLabel } from '../../components/ui/ui';
import { BarChart } from '../../components/ui/charts';

export default function BookingsPage() {
  const { s, b, plan } = useBiz();
  const now = useNow();
  const { l, picker } = useLocPicker(b.id);
  const [date, setDate] = useState(addDays(dayKey(now), 1));
  const [extra, setExtra] = useState(false);
  const days = Array.from({ length: 14 }, (_, i) => addDays(dayKey(now), i));

  const forecast = useMemo(() => {
    if (!l) return () => 0;
    return (d: string) => {
      const wd = new Date(keyToMs(d)).getUTCDay();
      const hist = s.dailyStats.filter((x) => x.locationId === l.id && new Date(keyToMs(x.date)).getUTCDay() === wd).slice(-4);
      return hist.length ? Math.round(hist.reduce((a, x) => a + x.served + x.noShows, 0) / hist.length) : 0;
    };
  }, [s.dailyStats, l]);

  if (!l) return <Empty>No locations</Empty>;
  const staff = s.staff.filter((x) => x.businessId === b.id && x.status === 'active' && x.role === 'barber');
  const scheduled = (d: string) => staff.filter((x) => shiftFor(x, l.id, d));
  const resv = (d: string) => s.tickets.filter((t) => t.locationId === l.id && t.date === d && t.type === 'reservation' && t.status !== 'cancelled').sort((a, c) => a.scheduledStart! - c.scheduledStart!);
  const avgSvc = 35;
  const need = (d: string) => {
    const h = hoursFor(l, d);
    if (!h) return 0;
    const hrs = (h.close - h.open) / 3_600_000;
    return Math.ceil(((forecast(d) + resv(d).length * 0.3) * avgSvc) / (Math.min(9, hrs) * 60 * 0.85));
  };
  const slots = reservationSlots(s, l, date, 30, now);
  const list = resv(date);

  return (
    <div className="space-y-4">
      <PageHeader title="Bookings & expected demand" sub={`Advance bookings up to ${plan.limits.bookingDaysAhead} days · ${l.policy.reservationSharePct}% of barber capacity bookable`} actions={picker} />
      <Card title={<span className="flex items-center gap-1"><TrendingUp size={16} />Next 14 days</span>}>
        <BarChart data={days.map((d) => ({ label: fmtDate(keyToMs(d)).split(' ').slice(0, 2).join(' '), value: forecast(d), secondary: resv(d).length }))} format={(v) => String(v)} />
        <p className="mt-2 text-xs text-slate-500">Teal = expected customers (average of the last 4 same weekdays). Amber = confirmed bookings.</p>
        <div className="mt-3 flex gap-1.5 overflow-x-auto pb-1">
          {days.map((d) => {
            const short = scheduled(d).length < need(d);
            return (
              <button key={d} onClick={() => setDate(d)} className={cx('shrink-0 rounded-lg border px-2.5 py-1.5 text-left text-xs', date === d ? 'border-brand-600 bg-brand-50' : 'border-slate-200 bg-white')}>
                <div className="font-medium">{fmtDate(keyToMs(d))}</div>
                <div className="text-slate-500">{resv(d).length} booked · {scheduled(d).length}/{need(d)} barbers</div>
                {short && hoursFor(l, d) && <div className="font-medium text-rose-600">understaffed</div>}
                {!hoursFor(l, d) && <div className="text-slate-400">closed</div>}
              </button>
            );
          })}
        </div>
      </Card>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title={`${fmtDate(keyToMs(date))} — bookings`} className="lg:col-span-2" pad={false}>
          <table className="tbl">
            <thead><tr><th>Time</th><th>Ticket</th><th>Customer</th><th>Service</th><th>Status</th></tr></thead>
            <tbody>
              {list.map((t) => (
                <tr key={t.id}>
                  <td>{fmtTime(t.scheduledStart!)}</td>
                  <td className="font-semibold">{t.code}</td>
                  <td>{t.name}<div className="text-xs text-slate-500">{t.phone}</div></td>
                  <td className="text-xs">{s.services.filter((x) => t.serviceIds.includes(x.id)).map((x) => x.name).join(', ')}</td>
                  <td><Badge tone={STATUS_TONE[t.status]}>{statusLabel(t.status)}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
          {!list.length && <Empty>No bookings for this date</Empty>}
        </Card>
        <div className="space-y-4">
          <Card title="Staffing" actions={<button className="btn-secondary btn-sm" onClick={() => setExtra(true)}><CalendarPlus size={14} />Add barber</button>}>
            <div className="mb-2 text-sm">Expected ≈ <b>{forecast(date)}</b> customers · recommended <b>{need(date)}</b> barbers</div>
            <ul className="space-y-1 text-sm">
              {scheduled(date).map((x) => { const sh = shiftFor(x, l.id, date)!; return <li key={x.id} className="flex justify-between"><span>{x.name}</span><span className="text-xs text-slate-500">{fmtTime(sh.start)}–{fmtTime(sh.end)}{x.extraShifts.some((e) => e.date === date) ? ' · extra' : ''}</span></li>; })}
              {!scheduled(date).length && <li className="text-xs text-slate-500">No barbers scheduled</li>}
            </ul>
          </Card>
          <Card title="Booking capacity">
            <div className="grid grid-cols-4 gap-1">
              {slots.map((x) => <div key={x.start} title={`${x.booked}/${x.capacity} booked`} className={cx('rounded py-1 text-center text-[11px]', x.capacity === 0 ? 'bg-slate-100 text-slate-400' : x.available ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-700')}>{x.label}<div className="text-[9px]">{x.booked}/{x.capacity}</div></div>)}
              {!slots.length && <div className="col-span-4 text-xs text-slate-500">Closed</div>}
            </div>
          </Card>
        </div>
      </div>
      <ExtraShiftModal open={extra} onClose={() => setExtra(false)} date={date} locationId={l.id} bizId={b.id} />
    </div>
  );
}

export function ExtraShiftModal({ open, onClose, date, locationId, bizId, staffId }: { open: boolean; onClose: () => void; date: string; locationId: string; bizId: string; staffId?: string }) {
  const { s } = useBiz();
  const staff = s.staff.filter((x) => x.businessId === bizId && x.status === 'active');
  const [who, setWho] = useState(staffId ?? staff.find((x) => x.role === 'barber')?.id ?? '');
  const [d, setD] = useState(date);
  const [start, setStart] = useState('10:00');
  const [end, setEnd] = useState('19:00');
  return (
    <Modal open={open} onClose={onClose} title="Schedule an extra shift" footer={<button className="btn-primary" onClick={async () => { if (await act(ownerApi.addExtraShift(who, { date: d, locationId, start, end }) .then(() => true), 'Shift scheduled')) onClose(); }}>Schedule</button>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Barber" className="sm:col-span-2"><select className="input" value={who} onChange={(e) => setWho(e.target.value)}>{staff.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
        <Field label="Date"><input type="date" className="input" value={d} onChange={(e) => setD(e.target.value)} /></Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Start"><input type="time" className="input" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
          <Field label="End"><input type="time" className="input" value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
        </div>
      </div>
    </Modal>
  );
}

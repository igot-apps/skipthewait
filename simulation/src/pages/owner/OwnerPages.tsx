import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { CalendarPlus, Copy, CreditCard, Monitor, Plus, Printer, Receipt, Send, Smartphone, UserMinus, UserPlus } from 'lucide-react';
import toast from 'react-hot-toast';
import { ownerApi } from '../../api';
import { useNow } from '../../engine/store';
import { planOf, ticketsThisMonth } from '../../engine/ctx';
import { quote } from '../../engine/billing';
import { shiftFor } from '../../engine/queue';
import { DAY, MIN, addDays, dayKey, fmtDate, fmtDateTime, fmtTime, keyToMs, money } from '../../engine/util';
import type { DayHours, Location, Network, Payment, QueuePolicy, Shift, Staff } from '../../engine/types';
import { useBiz } from './OwnerApp';
import { ExtraShiftModal } from './BookingsPage';
import { Badge, Card, Empty, Field, Modal, PageHeader, Progress, Stat, SUB_TONE, Toggle, act, cx } from '../../components/ui/ui';
import { BarChart, SplitBar } from '../../components/ui/charts';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// ───────────── Team ─────────────
export function TeamPage() {
  const { s, b, plan } = useBiz();
  const now = useNow();
  const [invite, setInvite] = useState(false);
  const [edit, setEdit] = useState<Staff | null>(null);
  const [extraFor, setExtraFor] = useState<Staff | null>(null);
  const [absentFor, setAbsentFor] = useState<Staff | null>(null);
  const staff = s.staff.filter((x) => x.businessId === b.id);
  const locs = s.locations.filter((l) => l.businessId === b.id && l.status === 'active');
  const barbers = staff.filter((x) => x.role === 'barber' && x.status !== 'disabled').length;
  const key = dayKey(now);
  return (
    <div className="space-y-4">
      <PageHeader title="Team & shifts" sub={`${barbers} of ${plan.limits.barbers} barbers on your ${plan.name} plan`} actions={<button className="btn-primary" onClick={() => setInvite(true)}><UserPlus size={16} />Invite barber</button>} />
      <Card pad={false}>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Name</th><th>Status</th><th>Location</th><th>Today</th><th>Weekly days</th><th>Served</th><th>Pace</th><th /></tr></thead>
            <tbody>
              {staff.map((x) => {
                const loc = locs.find((l) => l.id === x.locationIds[0]);
                const sh = loc ? shiftFor(x, loc.id, key) : null;
                const absent = x.absences.find((a) => a.date === key);
                return (
                  <tr key={x.id}>
                    <td><div className="font-medium">{x.name}</div><div className="text-xs text-slate-500">{x.role} · {x.phone}</div></td>
                    <td><Badge tone={x.status === 'active' ? 'green' : x.status === 'invited' ? 'amber' : 'slate'}>{x.status}</Badge>{x.status === 'invited' && <div className="text-[10px] text-slate-400">code {x.inviteCode}</div>}</td>
                    <td className="text-xs">{x.locationIds.map((id) => locs.find((l) => l.id === id)?.name).join(', ') || '—'}</td>
                    <td className="text-xs">{absent ? <Badge tone="red">absent</Badge> : sh ? `${fmtTime(sh.start)}–${fmtTime(sh.end)}` : '—'}</td>
                    <td className="text-xs">{x.shifts.map((y) => DAYS[y.day]).join(' ') || '—'}</td>
                    <td>{x.served}</td>
                    <td className="text-xs">{x.served ? `${Math.round(x.learned * 100)}% of std` : '—'}</td>
                    <td className="whitespace-nowrap">
                      {x.role === 'barber' && x.status !== 'invited' && <>
                        <button className="btn-ghost btn-sm" onClick={() => setEdit(x)}>Shifts</button>
                        <button className="btn-ghost btn-sm" title="Extra shift" onClick={() => setExtraFor(x)}><CalendarPlus size={14} /></button>
                        <button className="btn-ghost btn-sm" title="Mark absent" onClick={() => setAbsentFor(x)}><UserMinus size={14} /></button>
                        <button className="btn-ghost btn-sm" onClick={() => act(ownerApi.updateStaff(x.id, { status: x.status === 'active' ? 'disabled' : 'active' }), x.status === 'active' ? 'Disabled' : 'Re-enabled')}>{x.status === 'active' ? 'Disable' : 'Enable'}</button>
                      </>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title="Upcoming extra shifts & absences">
        <ul className="space-y-1 text-sm">
          {staff.flatMap((x) => x.extraShifts.filter((e) => e.date >= key).map((e) => (
            <li key={e.id} className="flex items-center justify-between"><span><b>{x.name}</b> extra shift {fmtDate(keyToMs(e.date))} {e.start}–{e.end} at {locs.find((l) => l.id === e.locationId)?.name}</span><button className="btn-ghost btn-sm" onClick={() => act(ownerApi.removeExtraShift(x.id, e.id), 'Removed')}>Remove</button></li>
          )))}
          {staff.flatMap((x) => x.absences.filter((a) => a.date >= key).map((a) => (
            <li key={x.id + a.date} className="flex items-center justify-between"><span><b>{x.name}</b> absent {fmtDate(keyToMs(a.date))} — {a.reason}</span><button className="btn-ghost btn-sm" onClick={() => act(ownerApi.removeAbsence(x.id, a.date), 'Removed')}>Remove</button></li>
          )))}
          {!staff.some((x) => x.extraShifts.some((e) => e.date >= key) || x.absences.some((a) => a.date >= key)) && <li className="text-xs text-slate-500">None scheduled</li>}
        </ul>
      </Card>
      <InviteModal open={invite} onClose={() => setInvite(false)} />
      {edit && <ShiftsModal staff={edit} onClose={() => setEdit(null)} />}
      {extraFor && <ExtraShiftModal open onClose={() => setExtraFor(null)} date={addDays(key, 1)} locationId={extraFor.locationIds[0]} bizId={b.id} staffId={extraFor.id} />}
      {absentFor && <AbsentModal staff={absentFor} onClose={() => setAbsentFor(null)} />}
    </div>
  );
}

function InviteModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { s, b } = useBiz();
  const locs = s.locations.filter((l) => l.businessId === b.id && l.status === 'active');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [loc, setLoc] = useState(locs[0]?.id ?? '');
  return (
    <Modal open={open} onClose={onClose} title="Invite a barber" footer={<button className="btn-primary" onClick={async () => { const st = await act(ownerApi.inviteStaff(b.id, { name, phone, locationIds: [loc] }), (r) => `Invite sent — code ${r.inviteCode}`); if (st) { setName(''); setPhone(''); onClose(); } }}><Send size={14} />Send SMS invite</button>}>
      <div className="space-y-3">
        <Field label="Name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Phone"><input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0241234567" /></Field>
        <Field label="Home location"><select className="input" value={loc} onChange={(e) => setLoc(e.target.value)}>{locs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>
        <p className="text-xs text-slate-500">They receive a 6-digit code and enter it in the barber app. Default shifts Mon–Sat 08:00–18:00 — edit after they join.</p>
      </div>
    </Modal>
  );
}

function ShiftsModal({ staff, onClose }: { staff: Staff; onClose: () => void }) {
  const [rows, setRows] = useState<(Shift | null)[]>(DAYS.map((_, d) => staff.shifts.find((x) => x.day === d) ?? null));
  return (
    <Modal open onClose={onClose} title={`${staff.name} — weekly shifts`} footer={<button className="btn-primary" onClick={async () => { if (await act(ownerApi.updateStaff(staff.id, { shifts: rows.filter(Boolean) as Shift[] }).then(() => true), 'Shifts saved')) onClose(); }}>Save</button>}>
      <div className="space-y-2">
        {rows.map((r, d) => (
          <div key={d} className="flex items-center gap-2 text-sm">
            <div className="w-10">{DAYS[d]}</div>
            <Toggle checked={!!r} onChange={(v) => setRows(rows.map((x, i) => (i === d ? (v ? { day: d, start: '08:00', end: '18:00' } : null) : x)))} />
            {r && <>
              <input type="time" className="input w-28" value={r.start} onChange={(e) => setRows(rows.map((x, i) => (i === d ? { ...r, start: e.target.value } : x)))} />
              <input type="time" className="input w-28" value={r.end} onChange={(e) => setRows(rows.map((x, i) => (i === d ? { ...r, end: e.target.value } : x)))} />
            </>}
            {!r && <span className="text-xs text-slate-400">Off</span>}
          </div>
        ))}
      </div>
    </Modal>
  );
}

function AbsentModal({ staff, onClose }: { staff: Staff; onClose: () => void }) {
  const now = useNow();
  const [date, setDate] = useState(dayKey(now));
  const [reason, setReason] = useState('Sick');
  return (
    <Modal open onClose={onClose} title={`Mark ${staff.name} absent`} footer={<button className="btn-danger" onClick={async () => { if (await act(ownerApi.markAbsent(staff.id, date, reason).then(() => true), 'Marked absent — wait times recalculated')) onClose(); }}>Mark absent</button>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Date"><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Reason"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </div>
      <p className="mt-2 text-xs text-slate-500">If they're on duty now, their called customer returns to the front of the queue. Customers who may not be reached today get an at-risk alert.</p>
    </Modal>
  );
}

// ───────────── Services ─────────────
export function ServicesPage() {
  const { s, b } = useBiz();
  const services = s.services.filter((x) => x.businessId === b.id);
  const [draft, setDraft] = useState({ name: '', durationMin: 30, price: 40, active: true });
  return (
    <div className="space-y-4">
      <PageHeader title="Services & prices" sub="Durations drive wait-time estimates; each barber's real pace is learned automatically." />
      <Card pad={false}>
        <table className="tbl">
          <thead><tr><th>Service</th><th>Duration (min)</th><th>Price (GHS)</th><th>Active</th></tr></thead>
          <tbody>
            {services.map((x) => (
              <tr key={x.id}>
                <td><input className="input" defaultValue={x.name} onBlur={(e) => e.target.value !== x.name && act(ownerApi.upsertService(b.id, { ...x, name: e.target.value }), 'Saved')} /></td>
                <td><input type="number" className="input w-24" defaultValue={x.durationMin} onBlur={(e) => Number(e.target.value) !== x.durationMin && act(ownerApi.upsertService(b.id, { ...x, durationMin: Number(e.target.value) }), 'Saved')} /></td>
                <td><input type="number" className="input w-24" defaultValue={x.price} onBlur={(e) => Number(e.target.value) !== x.price && act(ownerApi.upsertService(b.id, { ...x, price: Number(e.target.value) }), 'Saved')} /></td>
                <td><Toggle checked={x.active} onChange={(v) => act(ownerApi.upsertService(b.id, { ...x, active: v }))} /></td>
              </tr>
            ))}
            <tr>
              <td><input className="input" placeholder="New service" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></td>
              <td><input type="number" className="input w-24" value={draft.durationMin} onChange={(e) => setDraft({ ...draft, durationMin: Number(e.target.value) })} /></td>
              <td><input type="number" className="input w-24" value={draft.price} onChange={(e) => setDraft({ ...draft, price: Number(e.target.value) })} /></td>
              <td><button className="btn-primary btn-sm" onClick={async () => { if (await act(ownerApi.upsertService(b.id, draft).then(() => true), 'Service added')) setDraft({ name: '', durationMin: 30, price: 40, active: true }); }}><Plus size={14} />Add</button></td>
            </tr>
          </tbody>
        </table>
      </Card>
    </div>
  );
}

// ───────────── Locations & policies ─────────────
const POLICY_FIELDS: { k: keyof QueuePolicy; label: string; hint: string; unit?: string }[] = [
  { k: 'graceMinutes', label: 'Grace period', hint: 'Time a summoned customer has to arrive before losing their turn', unit: 'min' },
  { k: 'maxRequeues', label: 'Requeues allowed', hint: 'Missed turns moved back before the ticket becomes a no-show' },
  { k: 'requeueOffset', label: 'Move back by', hint: 'Places a missed / delayed customer moves back', unit: 'places' },
  { k: 'notifyAtPeopleAhead', label: '“Almost your turn” at', hint: 'Notify when this many people are ahead', unit: 'people' },
  { k: 'defaultLeadMinutes', label: 'Default “leave now” lead', hint: 'Used when the customer doesn’t pick a travel time', unit: 'min' },
  { k: 'remoteJoinCutoffMin', label: 'Remote join cut-off', hint: 'Stop remote joins if the est. start is this close to closing', unit: 'min' },
  { k: 'maxQueueLength', label: 'Max queue length', hint: 'Hard cap on waiting customers' },
  { k: 'slotMinutes', label: 'Booking window size', hint: 'Length of each bookable time window', unit: 'min' },
  { k: 'reservationSharePct', label: 'Bookable capacity', hint: 'Share of on-duty barbers that can be reserved per window', unit: '%' },
  { k: 'reservationLateToleranceMin', label: 'Booking late tolerance', hint: 'Booked customers later than this lose priority', unit: 'min' },
  { k: 'reservationNoShowMin', label: 'Booking no-show after', hint: 'Unarrived bookings become no-shows', unit: 'min' },
  { k: 'bookingConfirmMinutes', label: 'Booking confirmation window', hint: 'Unconfirmed bookings are released (anti-fake)', unit: 'min' },
  { k: 'maxTicketsPerDevicePerDay', label: 'Tickets per device per day', hint: 'Limits spam joining' },
  { k: 'noShowStrikeLimit', label: 'No-show strike limit', hint: 'Numbers with this many no-shows in 30 days must join on-site' },
];

export function LocationsPage() {
  const { s, b, plan } = useBiz();
  const locs = s.locations.filter((l) => l.businessId === b.id && l.status === 'active');
  const [add, setAdd] = useState(false);
  const [f, setF] = useState({ name: '', address: '', city: b.city });
  return (
    <div className="space-y-4">
      <PageHeader title="Locations & queue policies" sub={`${locs.length} of ${plan.limits.locations} locations on ${plan.name}`} actions={<button className="btn-primary" onClick={() => setAdd(true)}><Plus size={16} />Add location</button>} />
      {locs.map((l) => <LocationCard key={l.id} l={l} />)}
      <Modal open={add} onClose={() => setAdd(false)} title="Add location" footer={<button className="btn-primary" onClick={async () => { if (await act(ownerApi.addLocation(b.id, f), 'Location added')) setAdd(false); }}>Add</button>}>
        <div className="space-y-3">
          <Field label="Name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Address"><input className="input" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
          <Field label="City"><input className="input" value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></Field>
        </div>
      </Modal>
    </div>
  );
}

function LocationCard({ l }: { l: Location }) {
  const [hours, setHours] = useState<DayHours[]>(l.hours);
  const [policy, setPolicy] = useState<QueuePolicy>(l.policy);
  const [info, setInfo] = useState({ name: l.name, address: l.address, city: l.city });
  useEffect(() => { setHours(l.hours); setPolicy(l.policy); }, [l.hours, l.policy]);
  return (
    <Card title={l.name} actions={<button className="btn-ghost btn-sm text-rose-600" onClick={() => confirm(`Archive ${l.name}?`) && act(ownerApi.archiveLocation(l.id), 'Archived')}>Archive</button>}>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-3">
          <div className="text-sm font-medium">Details</div>
          <Field label="Name"><input className="input" value={info.name} onChange={(e) => setInfo({ ...info, name: e.target.value })} /></Field>
          <Field label="Address"><input className="input" value={info.address} onChange={(e) => setInfo({ ...info, address: e.target.value })} /></Field>
          <Field label="City"><input className="input" value={info.city} onChange={(e) => setInfo({ ...info, city: e.target.value })} /></Field>
          <button className="btn-secondary btn-sm" onClick={() => act(ownerApi.updateLocation(l.id, info), 'Saved')}>Save details</button>
        </div>
        <div>
          <div className="mb-2 text-sm font-medium">Opening hours</div>
          <div className="space-y-1.5">
            {hours.map((h, d) => (
              <div key={d} className="flex items-center gap-2 text-sm">
                <span className="w-9">{DAYS[d]}</span>
                <Toggle checked={!h.closed} onChange={(v) => setHours(hours.map((x, i) => (i === d ? { ...x, closed: !v } : x)))} />
                {!h.closed ? <>
                  <input type="time" className="input w-[6.5rem] py-1" value={h.open} onChange={(e) => setHours(hours.map((x, i) => (i === d ? { ...x, open: e.target.value } : x)))} />
                  <input type="time" className="input w-[6.5rem] py-1" value={h.close} onChange={(e) => setHours(hours.map((x, i) => (i === d ? { ...x, close: e.target.value } : x)))} />
                </> : <span className="text-xs text-slate-400">Closed</span>}
              </div>
            ))}
          </div>
          <button className="btn-secondary btn-sm mt-2" onClick={() => act(ownerApi.updateLocation(l.id, { hours }), 'Hours saved')}>Save hours</button>
        </div>
        <div>
          <div className="mb-2 flex items-center justify-between text-sm font-medium">Queue policy <Toggle checked={policy.reservationsEnabled} onChange={(v) => setPolicy({ ...policy, reservationsEnabled: v })} label={<span className="text-xs">Bookings</span>} /></div>
          <div className="grid grid-cols-2 gap-2">
            {POLICY_FIELDS.map((p) => (
              <label key={p.k} title={p.hint} className="text-[11px] text-slate-600">
                {p.label}{p.unit ? ` (${p.unit})` : ''}
                <input type="number" className="input py-1" value={policy[p.k] as number} onChange={(e) => setPolicy({ ...policy, [p.k]: Number(e.target.value) })} />
              </label>
            ))}
          </div>
          <button className="btn-secondary btn-sm mt-2" onClick={() => act(ownerApi.updateLocation(l.id, { policy }), 'Policy saved — applies immediately')}>Save policy</button>
        </div>
      </div>
    </Card>
  );
}

// ───────────── Links, QR & TV ─────────────
export function QR({ text, size = 160 }: { text: string; size?: number }) {
  const [src, setSrc] = useState('');
  useEffect(() => { QRCode.toDataURL(text, { margin: 1, width: size * 2 }).then(setSrc).catch(() => setSrc('')); }, [text, size]);
  return src ? <img src={src} width={size} height={size} alt="QR code" className="rounded" /> : <div style={{ width: size, height: size }} className="rounded bg-slate-100" />;
}

export function LinksPage() {
  const { s, b, plan } = useBiz();
  const locs = s.locations.filter((l) => l.businessId === b.id && l.status === 'active');
  const origin = window.location.origin;
  const [poster, setPoster] = useState<Location | null>(null);
  const copy = (t: string) => { void navigator.clipboard?.writeText(t); toast.success('Copied'); };
  return (
    <div className="space-y-4">
      <PageHeader title="Links, QR codes & TV display" sub="Share on WhatsApp status, Instagram bio and print the QR for your counter and door." />
      <Card title="Business link">
        <div className="flex flex-wrap items-center gap-2">
          <code className="rounded bg-slate-100 px-2 py-1 text-sm">{origin}/s/{b.slug}</code>
          <button className="btn-secondary btn-sm" onClick={() => copy(`${origin}/s/${b.slug}`)}><Copy size={14} />Copy</button>
          <a className="btn-secondary btn-sm" href={`/s/${b.slug}`} target="_blank" rel="noreferrer">Open</a>
        </div>
        <div className="mt-2 text-xs text-slate-500">WhatsApp share text: “Skip the wait at {b.name} — join our queue from your phone: {origin}/s/{b.slug}”</div>
      </Card>
      <div className="grid gap-4 md:grid-cols-2">
        {locs.map((l) => {
          const url = `${origin}/s/${b.slug}/${l.slug}`;
          return (
            <Card key={l.id} title={l.name}>
              <div className="flex gap-4">
                <QR text={url} />
                <div className="min-w-0 flex-1 space-y-2 text-sm">
                  <code className="block truncate rounded bg-slate-100 px-2 py-1 text-xs">{url}</code>
                  <div className="flex flex-wrap gap-2">
                    <button className="btn-secondary btn-sm" onClick={() => copy(url)}><Copy size={14} />Copy</button>
                    <button className="btn-secondary btn-sm" onClick={() => setPoster(l)}><Printer size={14} />Poster</button>
                    {plan.features.tv ? <a className="btn-secondary btn-sm" href={`/tv/${l.id}`} target="_blank" rel="noreferrer"><Monitor size={14} />TV display</a> : <Badge tone="amber">TV display on Pro+</Badge>}
                  </div>
                  <p className="text-xs text-slate-500">Customers scanning at the counter tap “I'm at the shop”; the same code works from home.</p>
                </div>
              </div>
            </Card>
          );
        })}
      </div>
      <Modal open={!!poster} onClose={() => setPoster(null)} title="Counter poster">
        {poster && (
          <div className="mx-auto max-w-xs rounded-xl border-4 p-5 text-center" style={{ borderColor: b.brandColor }}>
            <div className="text-xl font-bold">{b.name}</div>
            <div className="text-sm text-slate-500">{poster.name}</div>
            <div className="my-3 text-lg font-semibold" style={{ color: b.brandColor }}>Don't wait here. Wait anywhere.</div>
            <div className="flex justify-center"><QR text={`${origin}/s/${b.slug}/${poster.slug}`} size={180} /></div>
            <div className="mt-3 text-sm">Scan → join the queue → we'll alert you on WhatsApp when it's nearly your turn.</div>
            <div className="mt-2 text-[11px] text-slate-400">No app. No account. Free.</div>
          </div>
        )}
      </Modal>
    </div>
  );
}

// ───────────── Reports ─────────────
export function ReportsPage() {
  const { s, b, plan } = useBiz();
  const now = useNow();
  const [range, setRange] = useState(plan.features.analytics ? 30 : 7);
  const locs = s.locations.filter((l) => l.businessId === b.id);
  const rows = useMemo(() => {
    const out: { date: string; served: number; noShows: number; cancelled: number; waitTotal: number; revenue: number; remote: number; walkin: number; reservations: number }[] = [];
    for (let i = range - 1; i >= 0; i--) {
      const d = addDays(dayKey(now), -i);
      const hist = s.dailyStats.filter((x) => x.businessId === b.id && x.date === d);
      const live = s.tickets.filter((t) => t.businessId === b.id && t.date === d);
      const done = live.filter((t) => t.status === 'done');
      const useLive = live.length > 0 && !hist.length;
      out.push(useLive ? {
        date: d, served: done.length, noShows: live.filter((t) => t.status === 'no_show').length, cancelled: live.filter((t) => t.status === 'cancelled').length,
        waitTotal: done.reduce((a, t) => a + Math.max(0, ((t.startedAt ?? 0) - (t.arrivedAt ?? t.createdAt)) / MIN), 0), revenue: done.reduce((a, t) => a + t.price, 0),
        remote: live.filter((t) => t.type === 'remote').length, walkin: live.filter((t) => t.type === 'walkin').length, reservations: live.filter((t) => t.type === 'reservation').length,
      } : hist.reduce((a, x) => ({ ...a, served: a.served + x.served, noShows: a.noShows + x.noShows, cancelled: a.cancelled + x.cancelled, waitTotal: a.waitTotal + x.waitTotal, revenue: a.revenue + x.revenue, remote: a.remote + x.remote, walkin: a.walkin + x.walkin, reservations: a.reservations + x.reservations }), { date: d, served: 0, noShows: 0, cancelled: 0, waitTotal: 0, revenue: 0, remote: 0, walkin: 0, reservations: 0 }));
    }
    return out;
  }, [s.dailyStats, s.tickets, b.id, range, now]);
  const tot = rows.reduce((a, r) => ({ served: a.served + r.served, noShows: a.noShows + r.noShows, revenue: a.revenue + r.revenue, wait: a.wait + r.waitTotal, remote: a.remote + r.remote, walkin: a.walkin + r.walkin, res: a.res + r.reservations }), { served: 0, noShows: 0, revenue: 0, wait: 0, remote: 0, walkin: 0, res: 0 });
  const barbers = s.staff.filter((x) => x.businessId === b.id && x.role === 'barber' && x.status === 'active');
  return (
    <div className="space-y-4">
      <PageHeader title="Reports" sub={locs.length > 1 ? `All ${locs.length} locations` : undefined} actions={<div className="flex gap-1">{[7, 30].map((r) => <button key={r} disabled={r === 30 && !plan.features.analytics} className={range === r ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'} onClick={() => setRange(r)}>{r} days</button>)}</div>} />
      {!plan.features.analytics && <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Advanced analytics (30-day history, barber performance, channel mix) are on Pro and above.</div>}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Customers served" value={tot.served} />
        <Stat label="Avg wait in shop" value={`${tot.served ? Math.round(tot.wait / tot.served) : 0}′`} />
        <Stat label="No-show rate" value={`${tot.served ? ((tot.noShows / (tot.served + tot.noShows)) * 100).toFixed(1) : 0}%`} />
        <Stat label="Revenue (est.)" value={money(tot.revenue)} />
      </div>
      <Card title="Customers served per day"><BarChart data={rows.map((r) => ({ label: fmtDate(keyToMs(r.date)).split(',')[1]?.trim() ?? r.date, value: r.served, secondary: r.noShows }))} /></Card>
      {plan.features.analytics && (
        <div className="grid gap-4 md:grid-cols-2">
          <Card title="How customers joined"><SplitBar parts={[{ label: 'Remote', value: tot.remote, color: 'rgb(var(--brand-600))' }, { label: 'Walk-in', value: tot.walkin, color: '#94a3b8' }, { label: 'Booked', value: tot.res, color: '#8b5cf6' }]} /><p className="mt-3 text-xs text-slate-500">Remote joiners are customers who didn't have to wait inside your shop.</p></Card>
          <Card title="Barber performance">
            <table className="tbl"><thead><tr><th>Barber</th><th>Lifetime served</th><th>Pace vs standard</th></tr></thead>
              <tbody>{barbers.map((x) => <tr key={x.id}><td>{x.name}</td><td>{x.served}</td><td><span className={cx(x.learned > 1.1 ? 'text-amber-700' : x.learned < 0.95 ? 'text-emerald-700' : '')}>{Math.round(x.learned * 100)}%</span></td></tr>)}</tbody>
            </table>
          </Card>
        </div>
      )}
    </div>
  );
}

// ───────────── Billing ─────────────
export function BillingPage() {
  const { s, b, plan } = useBiz();
  const now = useNow();
  const [payPlan, setPayPlan] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<Payment | null>(null);
  const sub = b.subscription;
  const q = quote(s, b, plan);
  const payments = s.payments.filter((p) => p.businessId === b.id).sort((a, c) => c.createdAt - a.createdAt);
  const pending = payments.find((p) => p.status === 'pending' && !p.auto);
  const plans = s.plans.filter((p) => p.active && (p.public || p.id === plan.id));
  const usage = [
    { label: 'Locations', used: s.locations.filter((l) => l.businessId === b.id && l.status === 'active').length, max: plan.limits.locations },
    { label: 'Barbers', used: s.staff.filter((x) => x.businessId === b.id && x.role === 'barber' && x.status !== 'disabled').length, max: plan.limits.barbers },
    { label: 'Tickets this month', used: ticketsThisMonth(s, b.id), max: plan.limits.monthlyTickets },
    { label: 'SMS this month', used: b.smsUsed, max: plan.limits.smsPerMonth },
  ];
  return (
    <div className="space-y-4">
      <PageHeader title="Subscription & billing" sub="Pay with MTN MoMo, Telecel Cash or AT Money. No card needed." />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Current plan" className="lg:col-span-2">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-xl font-semibold">{plan.name} <Badge tone={SUB_TONE[sub.status]}>{sub.status.replace('_', ' ')}</Badge></div>
              <div className="text-sm text-slate-600">{money(q.total)} / {plan.billingDays === 365 ? 'year' : `${plan.billingDays} days`}{q.pct ? ` (${q.pct}% off with ${q.code})` : ''}{sub.customPrice ? ' · custom price' : ''}</div>
              <div className="mt-2 text-sm">
                {sub.status === 'trial' && <>Trial ends <b>{fmtDateTime(sub.trialEndsAt!)}</b> ({Math.max(0, Math.ceil((sub.trialEndsAt! - now) / DAY))} days)</>}
                {sub.status === 'active' && <>{sub.autoRenew ? 'Renews' : 'Ends'} <b>{fmtDateTime(sub.periodEnd)}</b></>}
                {sub.status === 'past_due' && <span className="text-amber-700">Renewal failed — grace until <b>{fmtDateTime(sub.graceUntil!)}</b> ({sub.renewAttempts} attempt(s))</span>}
                {sub.status === 'expired' && <span className="text-rose-700">Expired {fmtDate(sub.periodEnd)} — pay to reactivate instantly</span>}
              </div>
            </div>
            <div className="space-y-2 text-sm">
              <Toggle checked={sub.autoRenew} onChange={(v) => act(ownerApi.setAutoRenew(b.id, v), v ? 'Auto-renew on' : 'Auto-renew off')} label="Auto-renew" />
              <div className="text-xs text-slate-500">{sub.momo ? `Wallet: ${sub.momo.network} ${sub.momo.phone}` : 'No saved wallet yet'}</div>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <button className="btn-primary" onClick={() => setPayPlan(plan.id)}><CreditCard size={16} />{sub.status === 'active' ? 'Pay early / renew' : sub.status === 'trial' ? 'Subscribe now' : 'Pay now'}</button>
            {sub.status === 'active' && sub.autoRenew && <button className="btn-secondary" onClick={() => act(ownerApi.cancelSubscription(b.id), 'Renewal cancelled — access continues until period end')}>Cancel renewal</button>}
          </div>
        </Card>
        <Card title="Usage">
          <div className="space-y-3">
            {usage.map((u) => (
              <div key={u.label}>
                <div className="flex justify-between text-xs"><span>{u.label}</span><span>{u.used} / {u.max || '—'}</span></div>
                <Progress value={u.max ? (u.used / u.max) * 100 : 0} tone={u.max && u.used / u.max > 0.9 ? 'bg-rose-500' : 'bg-brand-500'} />
              </div>
            ))}
          </div>
        </Card>
      </div>
      {pending && <MomoPrompt paymentId={pending.id} />}
      <Card title="Plans">
        <div className="grid gap-3 md:grid-cols-4">
          {plans.map((p) => (
            <div key={p.id} className={cx('rounded-xl border p-4', p.id === plan.id ? 'border-brand-600 ring-1 ring-brand-600' : 'border-slate-200')}>
              <div className="font-semibold">{p.name}</div>
              <div className="text-xs text-slate-500">{p.description}</div>
              <div className="mt-2 text-xl font-semibold">{money(p.price)}<span className="text-xs font-normal text-slate-500">/{p.billingDays === 365 ? 'yr' : 'mo'}</span></div>
              <ul className="mt-2 space-y-0.5 text-xs text-slate-600">
                <li>{p.limits.locations} location(s), {p.limits.barbers} barbers</li>
                <li>{p.limits.monthlyTickets.toLocaleString()} tickets/month</li>
                <li>Bookings {p.limits.bookingDaysAhead} days ahead</li>
                <li>{p.features.sms ? `${p.limits.smsPerMonth} SMS fallback/mo` : 'WhatsApp + push only'}</li>
                <li>{p.features.tv ? 'TV display' : 'No TV display'} · {p.features.analytics ? 'Analytics' : 'Basic reports'}</li>
              </ul>
              <button className={p.id === plan.id ? 'btn-secondary btn-sm mt-3 w-full' : 'btn-primary btn-sm mt-3 w-full'} onClick={() => setPayPlan(p.id)}>{p.id === plan.id ? 'Pay for this plan' : 'Switch & pay'}</button>
            </div>
          ))}
        </div>
      </Card>
      <Card title="Payment history" pad={false}>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>Date</th><th>Reference</th><th>Plan</th><th>Amount</th><th>Wallet</th><th>Status</th><th /></tr></thead>
            <tbody>
              {payments.map((p) => (
                <tr key={p.id}>
                  <td className="whitespace-nowrap">{fmtDateTime(p.createdAt)}</td>
                  <td className="font-mono text-xs">{p.reference}</td>
                  <td>{s.plans.find((x) => x.id === p.planId)?.name} <span className="text-xs text-slate-400">{p.kind}{p.auto ? ' · auto' : ''}</span></td>
                  <td>{money(p.amount)}</td>
                  <td className="text-xs">{p.network} {p.phone}</td>
                  <td><Badge tone={p.status === 'success' ? 'green' : p.status === 'failed' ? 'red' : p.status === 'refunded' ? 'violet' : 'amber'}>{p.status}</Badge>{p.failureReason && <div className="text-[11px] text-slate-500">{p.failureReason}</div>}</td>
                  <td>{p.status === 'success' && <button className="btn-ghost btn-sm" onClick={() => setReceipt(p)}><Receipt size={14} /></button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!payments.length && <Empty>No payments yet</Empty>}
        </div>
      </Card>
      {payPlan && <PayModal planId={payPlan} onClose={() => setPayPlan(null)} />}
      <Modal open={!!receipt} onClose={() => setReceipt(null)} title="Receipt">
        {receipt && (
          <div className="space-y-1 text-sm">
            <div className="text-lg font-semibold">{s.settings.brandName}</div>
            <div>Receipt <b>{receipt.reference}</b> · {fmtDateTime(receipt.resolvedAt ?? receipt.createdAt)}</div>
            <div>Billed to: {b.name}</div>
            <div>{s.plans.find((x) => x.id === receipt.planId)?.name} subscription ({receipt.kind})</div>
            {receipt.discount > 0 && <div>Discount: −{money(receipt.discount)}</div>}
            <div className="text-lg font-semibold">Paid {money(receipt.amount)} via {receipt.network} Mobile Money</div>
          </div>
        )}
      </Modal>
    </div>
  );
}

function PayModal({ planId, onClose }: { planId: string; onClose: () => void }) {
  const { s, b } = useBiz();
  const plan = s.plans.find((p) => p.id === planId)!;
  const [network, setNetwork] = useState<Network>(b.subscription.momo?.network ?? 'MTN');
  const [phone, setPhone] = useState(b.subscription.momo?.phone ?? b.ownerPhone);
  const [coupon, setCoupon] = useState('');
  const [paymentId, setPaymentId] = useState<string | null>(null);
  let preview = '';
  try { const q = quote(s, b, plan, coupon || undefined); preview = `${money(q.total)}${q.pct ? ` (${q.pct}% off)` : ''}`; } catch (e) { preview = (e as Error).message; }
  return (
    <Modal open onClose={onClose} title={paymentId ? 'Approve on your phone' : `Pay for ${plan.name}`}>
      {!paymentId ? (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-2">
            {(['MTN', 'Telecel', 'AT'] as Network[]).map((n) => (
              <button key={n} onClick={() => setNetwork(n)} className={cx('rounded-lg border p-2 text-sm font-medium', network === n ? 'border-brand-600 bg-brand-50' : 'border-slate-200')}>{n === 'MTN' ? 'MTN MoMo' : n === 'Telecel' ? 'Telecel Cash' : 'AT Money'}</button>
            ))}
          </div>
          <Field label="Wallet number"><input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
          <Field label="Coupon (optional)"><input className="input uppercase" value={coupon} onChange={(e) => setCoupon(e.target.value)} placeholder="e.g. LAUNCH50" /></Field>
          <div className="rounded-lg bg-slate-50 p-3 text-sm">Total: <b>{preview}</b> for {plan.billingDays === 365 ? '1 year' : `${plan.billingDays} days`}</div>
          <button className="btn-primary w-full" onClick={async () => { const p = await act(ownerApi.pay(b.id, { planId, network, phone, coupon: coupon || undefined }), 'Prompt sent to your phone'); if (p) setPaymentId(p.id); }}><Smartphone size={16} />Send payment prompt</button>
          <p className="text-[11px] text-slate-500">Simulated — no real money moves. You'll choose what happens on the phone next.</p>
        </div>
      ) : <MomoPrompt paymentId={paymentId} onDone={onClose} />}
    </Modal>
  );
}

function MomoPrompt({ paymentId, onDone }: { paymentId: string; onDone?: () => void }) {
  const { s } = useBiz();
  const p = s.payments.find((x) => x.id === paymentId);
  if (!p) return null;
  if (p.status !== 'pending') {
    return (
      <div className={cx('rounded-lg p-4 text-sm', p.status === 'success' ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800')}>
        {p.status === 'success' ? `Payment successful — ${money(p.amount)} received (${p.reference}).` : `Payment failed: ${p.failureReason}. No money was taken.`}
        {onDone && <div className="mt-3"><button className="btn-secondary btn-sm" onClick={onDone}>Close</button></div>}
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-xs rounded-2xl border-8 border-slate-800 bg-slate-900 p-4 text-white shadow-xl">
      <div className="text-[10px] text-slate-400">{p.network} · {p.phone}</div>
      <div className="mt-2 text-sm">Pay <b>{money(p.amount)}</b> to <b>{s.settings.brandName.toUpperCase()}</b>?</div>
      <div className="text-xs text-slate-400">Ref {p.reference}. Enter MoMo PIN to approve.</div>
      <div className="mt-3 grid gap-1.5">
        <button className="btn bg-emerald-500 text-white" onClick={() => act(ownerApi.answerPrompt(p.id, 'success'), 'Approved')}>Enter PIN & approve</button>
        <button className="btn bg-slate-700 text-white" onClick={() => act(ownerApi.answerPrompt(p.id, 'declined'))}>Decline</button>
        <div className="grid grid-cols-3 gap-1.5">
          <button className="btn-sm btn bg-slate-700 text-[11px] text-white" onClick={() => act(ownerApi.answerPrompt(p.id, 'insufficient'))}>Low balance</button>
          <button className="btn-sm btn bg-slate-700 text-[11px] text-white" onClick={() => act(ownerApi.answerPrompt(p.id, 'wrong_pin'))}>Wrong PIN</button>
          <button className="btn-sm btn bg-slate-700 text-[11px] text-white" onClick={() => act(ownerApi.answerPrompt(p.id, 'timeout'))}>Ignore</button>
        </div>
      </div>
    </div>
  );
}

// ───────────── Support ─────────────
export function SupportPage() {
  const { s, b } = useBiz();
  const tickets = s.supportTickets.filter((t) => t.businessId === b.id);
  const sessions = s.supportSessions.filter((x) => x.businessId === b.id);
  const [sel, setSel] = useState<string | null>(tickets[0]?.id ?? null);
  const [reply, setReply] = useState('');
  const [f, setF] = useState({ subject: '', category: 'Billing', text: '', priority: 'normal' as 'low' | 'normal' | 'high' });
  const t = tickets.find((x) => x.id === sel);
  return (
    <div className="space-y-4">
      <PageHeader title="Help & support" sub={`WhatsApp ${s.settings.supportWhatsapp} · Phone ${s.settings.supportPhone}`} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="New request">
          <div className="space-y-2">
            <Field label="Subject"><input className="input" value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} /></Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Category"><select className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{['Billing', 'Technical', 'How-to', 'Account'].map((c) => <option key={c}>{c}</option>)}</select></Field>
              <Field label="Priority"><select className="input" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value as 'low' })}>{['low', 'normal', 'high'].map((c) => <option key={c}>{c}</option>)}</select></Field>
            </div>
            <Field label="Message"><textarea className="input" rows={3} value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} /></Field>
            <button className="btn-primary w-full" onClick={async () => { if (await act(ownerApi.createSupport(b.id, f).then(() => true), 'Request sent')) setF({ ...f, subject: '', text: '' }); }}>Send</button>
          </div>
        </Card>
        <Card title="Your requests" className="lg:col-span-2" pad={false}>
          <div className="grid md:grid-cols-2">
            <ul className="divide-y divide-slate-100 border-r border-slate-100">
              {tickets.map((x) => (
                <li key={x.id}><button onClick={() => setSel(x.id)} className={cx('w-full px-4 py-2 text-left text-sm', sel === x.id && 'bg-brand-50')}><div className="font-medium">{x.subject}</div><div className="flex gap-1 text-xs text-slate-500"><Badge tone={x.status === 'resolved' ? 'green' : x.status === 'pending' ? 'amber' : 'blue'}>{x.status}</Badge>{x.category}</div></button></li>
              ))}
              {!tickets.length && <li><Empty>No requests</Empty></li>}
            </ul>
            <div className="p-4">
              {t ? (
                <div className="space-y-2">
                  {t.messages.map((m, i) => <div key={i} className={cx('rounded-lg p-2 text-sm', m.from === 'admin' ? 'bg-brand-50' : 'bg-slate-100')}><div className="text-[11px] text-slate-500">{m.name} · {fmtDateTime(m.at)}</div>{m.text}</div>)}
                  <div className="flex gap-2"><input className="input" value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Reply…" /><button className="btn-primary" onClick={async () => { if (reply.trim() && (await act(ownerApi.replySupport(t.id, reply).then(() => true)))) setReply(''); }}>Send</button></div>
                </div>
              ) : <Empty>Select a request</Empty>}
            </div>
          </div>
        </Card>
      </div>
      <Card title="Support access log (transparency)">
        <ul className="space-y-1 text-sm">
          {sessions.map((x) => <li key={x.id}><b>{x.adminName}</b> · {x.scope} access · {fmtDateTime(x.startedAt)} → {x.endedAt ? fmtTime(x.endedAt) : fmtTime(x.expiresAt)} — “{x.reason}”</li>)}
          {!sessions.length && <li className="text-xs text-slate-500">{s.settings.brandName} staff have never accessed your account.</li>}
        </ul>
      </Card>
    </div>
  );
}

// ───────────── Settings ─────────────
export function SettingsPage() {
  const { s, b } = useBiz();
  const [f, setF] = useState({ name: b.name, tagline: b.tagline, ownerPhone: b.ownerPhone, email: b.email, brandColor: b.brandColor });
  const notes = s.notifications.filter((n) => n.businessId === b.id && n.audience === 'owner' && n.channel === 'in_app').slice(0, 15);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Business profile">
        <div className="space-y-3">
          <Field label="Business name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Tagline (shown to customers)"><input className="input" value={f.tagline} onChange={(e) => setF({ ...f, tagline: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Owner phone"><input className="input" value={f.ownerPhone} onChange={(e) => setF({ ...f, ownerPhone: e.target.value })} /></Field>
            <Field label="Email"><input className="input" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
          </div>
          <Field label="Brand colour"><input type="color" className="h-10 w-20 rounded border" value={f.brandColor} onChange={(e) => setF({ ...f, brandColor: e.target.value })} /></Field>
          <button className="btn-primary" onClick={() => act(ownerApi.updateBusiness(b.id, f), 'Saved')}>Save</button>
        </div>
      </Card>
      <Card title="Messages from SkipTheWait">
        <ul className="space-y-2 text-sm">
          {notes.map((n) => <li key={n.id}><div className="text-[11px] text-slate-500">{fmtDateTime(n.at)}</div><b>{n.title}</b> — {n.body}</li>)}
          {!notes.length && <li className="text-xs text-slate-500">Nothing yet</li>}
        </ul>
      </Card>
    </div>
  );
}

export { DAYS };

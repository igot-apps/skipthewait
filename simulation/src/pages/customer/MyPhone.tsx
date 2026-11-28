import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { customerApi } from '../../api';
import { useSim } from '../../engine/store';
import { fmtDate, fmtTime } from '../../engine/util';
import { useSession } from '../../store/session';
import { CustomerFrame } from './ShopPages';
import { WhatsAppChat, useCustomerRole } from '../../components/customer/Phone';
import { Badge, Field, STATUS_TONE, Tabs, Toggle, act, statusLabel } from '../../components/ui/ui';

export default function MyPhone() {
  const device = useCustomerRole();
  const s = useSim();
  const session = useSession();
  const [tab, setTab] = useState<'tickets' | 'whatsapp' | 'inbox' | 'device'>('tickets');
  const [label, setLabel] = useState('');
  const [platform, setPlatform] = useState<'android' | 'iphone'>('android');
  if (!device) return null;
  const phone = device.phone;
  const tickets = s.tickets.filter((t) => t.deviceId === device.id || (phone && t.phone === phone)).sort((a, b) => b.createdAt - a.createdAt);
  const inbox = s.notifications.filter((n) => n.audience === 'customer' && n.channel !== 'in_app' && n.channel !== 'whatsapp' && (n.deviceId === device.id || (phone && n.phone === phone && n.channel === 'sms'))).slice(0, 40);
  return (
    <CustomerFrame>
      <div className="p-4">
        <div className="text-lg font-semibold">{device.label}</div>
        <div className="text-xs text-slate-500">{device.platform === 'iphone' ? 'iPhone · Safari' : 'Android · Chrome'}{phone ? ` · ${phone}` : ' · no phone number yet'}</div>
      </div>
      <div className="px-4"><Tabs tabs={[{ id: 'tickets', label: 'My tickets' }, { id: 'whatsapp', label: 'WhatsApp' }, { id: 'inbox', label: 'Push & SMS' }, { id: 'device', label: 'Device' }]} value={tab} onChange={setTab} /></div>
      <div className="space-y-2 p-4">
        {tab === 'tickets' && (
          <>
            {tickets.map((t) => {
              const b = s.businesses.find((x) => x.id === t.businessId);
              const l = s.locations.find((x) => x.id === t.locationId);
              return (
                <Link key={t.id} to={`/t/${t.id}`} className="card flex items-center justify-between p-3 hover:ring-2 hover:ring-brand-500">
                  <div>
                    <div className="font-semibold">{t.code} <span className="text-xs font-normal text-slate-500">{b?.name} · {l?.name}</span></div>
                    <div className="text-xs text-slate-500">{t.scheduledStart ? `${fmtDate(t.scheduledStart)} ${fmtTime(t.scheduledStart)}` : `${fmtDate(t.createdAt)} ${fmtTime(t.createdAt)}`}</div>
                  </div>
                  <Badge tone={STATUS_TONE[t.status]}>{statusLabel(t.status)}</Badge>
                </Link>
              );
            })}
            {!tickets.length && <div className="py-6 text-center text-sm text-slate-500">No tickets yet. <Link className="text-brand-700" to="/s/fadez">Try Fadez →</Link></div>}
          </>
        )}
        {tab === 'whatsapp' && (phone ? <WhatsAppChat phone={phone} /> : <div className="text-sm text-slate-500">Join a queue with a phone number first.</div>)}
        {tab === 'inbox' && (
          <ul className="space-y-2">
            {inbox.map((n) => (
              <li key={n.id} className="card p-3 text-sm">
                <div className="flex items-center justify-between text-xs text-slate-500"><span>{n.channel === 'push' ? '🔔 Push' : '✉️ SMS'}</span><span>{fmtTime(n.at)}</span></div>
                <div className="font-medium">{n.title}</div>
                <div className="text-slate-600">{n.body}</div>
                {n.status === 'failed' && <div className="mt-1 text-xs text-rose-600">Not delivered: {n.error}</div>}
              </li>
            ))}
            {!inbox.length && <li className="py-6 text-center text-sm text-slate-500">Nothing yet</li>}
          </ul>
        )}
        {tab === 'device' && (
          <div className="space-y-4">
            <div className="card space-y-3 p-3">
              <div className="text-sm font-medium">This device</div>
              <div className="flex gap-2">
                {(['android', 'iphone'] as const).map((p) => <button key={p} className={device.platform === p ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'} onClick={() => customerApi.updateDevice(device.id, { platform: p })}>{p === 'iphone' ? 'iPhone' : 'Android'}</button>)}
              </div>
              <div className="text-sm">Notification permission: <b>{device.push}</b></div>
              <div className="flex gap-2">
                <button className="btn-secondary btn-sm" onClick={() => customerApi.updateDevice(device.id, { push: 'default' })}>Reset permission</button>
                <button className="btn-secondary btn-sm" onClick={() => customerApi.updateDevice(device.id, { push: 'denied' })}>Block</button>
              </div>
              <Toggle checked={device.installed} onChange={(v) => customerApi.updateDevice(device.id, { installed: v })} label="Added to Home Screen (PWA)" />
            </div>
            <div className="card space-y-2 p-3">
              <div className="text-sm font-medium">Simulate another phone</div>
              <Field label="Label"><input className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Friend's iPhone" /></Field>
              <div className="flex gap-2">
                <select className="input" value={platform} onChange={(e) => setPlatform(e.target.value as 'android' | 'iphone')}><option value="android">Android</option><option value="iphone">iPhone</option></select>
                <button className="btn-primary" disabled={!label.trim()} onClick={async () => { const id = await act(customerApi.createDevice(label, platform), 'Device added'); if (id) { session.set({ deviceId: id }); setLabel(''); } }}><Plus size={14} />Add</button>
              </div>
              <p className="text-[11px] text-slate-500">Each browser tab can use a different phone — handy for testing duplicate tickets and group bookings.</p>
            </div>
          </div>
        )}
      </div>
    </CustomerFrame>
  );
}

// Customer-side device simulation: device picker, push permission prompt, WhatsApp chat, notification toasts.
import { useEffect, useRef, useState } from 'react';
import { BellRing, MessageCircle, Send, Smartphone } from 'lucide-react';
import toast from 'react-hot-toast';
import { customerApi } from '../../api';
import { useSim } from '../../engine/store';
import { fmtTime } from '../../engine/util';
import { useSession } from '../../store/session';
import { Modal, act, cx } from '../ui/ui';

export function useCustomerRole() {
  const session = useSession();
  useEffect(() => {
    if (session.role !== 'customer') session.set({ role: 'customer' });
  }, [session]);
  const s = useSim();
  const device = s.devices.find((d) => d.id === session.deviceId) ?? s.devices.find((d) => !d.id.startsWith('simdev'));
  return device;
}

export function DeviceBar() {
  const s = useSim();
  const session = useSession();
  const device = s.devices.find((d) => d.id === session.deviceId);
  const mine = s.devices.filter((d) => !d.id.startsWith('simdev'));
  return (
    <div className="flex items-center gap-2 border-b border-slate-200 bg-white px-3 py-2 text-xs">
      <Smartphone size={14} className="text-slate-400" />
      <span className="text-slate-500">Simulated phone:</span>
      <select className="rounded border border-slate-200 px-1.5 py-1" value={session.deviceId} onChange={(e) => session.set({ deviceId: e.target.value })}>
        {mine.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
      </select>
      {device && <span className="hidden text-slate-400 sm:inline">{device.platform === 'iphone' ? 'iOS Safari' : 'Android Chrome'} · push {device.push}{device.installed ? ' · installed' : ''}</span>}
      <a href="/me" className="ml-auto font-medium text-brand-700">My phone →</a>
    </div>
  );
}

/** Shows incoming push / WhatsApp / SMS on this simulated device as toasts. */
export function PhoneNotifier() {
  const s = useSim();
  const session = useSession();
  const device = s.devices.find((d) => d.id === session.deviceId);
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!device) return;
    const mineTicketPhones = new Set(s.tickets.filter((t) => t.deviceId === device.id && t.phone).map((t) => t.phone));
    if (device.phone) mineTicketPhones.add(device.phone);
    const mine = s.notifications.filter((n) => n.audience === 'customer' && n.status === 'delivered' && n.channel !== 'in_app' && (n.deviceId === device.id || (n.phone && mineTicketPhones.has(n.phone))) && (n.channel !== 'push' || n.deviceId === device.id));
    if (!seen.current) {
      seen.current = new Set(mine.map((n) => n.id));
      return;
    }
    for (const n of mine.slice(0, 5).reverse()) {
      if (seen.current.has(n.id)) continue;
      seen.current.add(n.id);
      const icon = n.channel === 'whatsapp' ? '💬' : n.channel === 'push' ? '🔔' : '✉️';
      toast(`${n.channel === 'whatsapp' ? 'WhatsApp' : n.channel === 'push' ? 'Push' : 'SMS'} · ${n.title}\n${n.body}`, { icon, duration: 6000, style: { whiteSpace: 'pre-line' } });
    }
  }, [s.notifications, device, s.tickets]);
  return null;
}

export function PushPrompt({ open, onClose, deviceId, site }: { open: boolean; onClose: () => void; deviceId: string; site: string }) {
  const s = useSim();
  const d = s.devices.find((x) => x.id === deviceId);
  if (!d) return null;
  const iosBlocked = d.platform === 'iphone' && !d.installed;
  return (
    <Modal open={open} onClose={onClose} title={iosBlocked ? 'iPhone: install required for push' : 'Browser permission'}>
      {iosBlocked ? (
        <div className="space-y-3 text-sm">
          <p>Safari on iPhone only allows web push for sites <b>added to the Home Screen</b> (iOS 16.4+). Most customers won't do this from a QR scan — that's why WhatsApp updates are offered as the main iPhone channel.</p>
          <div className="flex gap-2">
            <button className="btn-primary" onClick={() => act(customerApi.updateDevice(d.id, { installed: true }), 'Added to Home Screen (simulated)')}>Simulate “Add to Home Screen”</button>
            <button className="btn-secondary" onClick={onClose}>Use WhatsApp instead</button>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="flex items-center gap-2 text-sm"><BellRing size={16} /><b>{site}</b> wants to</div>
          <div className="mt-1 text-sm text-slate-600">Show notifications</div>
          <div className="mt-4 flex justify-end gap-2">
            <button className="btn-secondary" onClick={() => { void customerApi.updateDevice(d.id, { push: 'denied' }); onClose(); }}>Block</button>
            <button className="btn-primary" onClick={() => { void customerApi.updateDevice(d.id, { push: 'granted' }); toast.success('Notifications allowed'); onClose(); }}>Allow</button>
          </div>
        </div>
      )}
    </Modal>
  );
}

export function WhatsAppChat({ phone, prefill, onSent, compact }: { phone: string; prefill?: string; onSent?: () => void; compact?: boolean }) {
  const s = useSim();
  const [text, setText] = useState(prefill ?? '');
  useEffect(() => {
    setText(prefill ?? '');
  }, [prefill]);
  const msgs = s.wa.filter((m) => m.phone === phone).slice(-40);
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    void endRef.current?.scrollIntoView({ block: 'end' });
  }, [msgs.length]);
  return (
    <div className="overflow-hidden rounded-xl border border-slate-200">
      <div className="flex items-center gap-2 bg-[#075e54] px-3 py-2 text-white">
        <MessageCircle size={16} />
        <div className="text-sm font-medium">{s.settings.brandName} <span className="text-[11px] opacity-75">· verified business</span></div>
      </div>
      <div className={cx('space-y-1.5 overflow-y-auto bg-[#ece5dd] p-3', compact ? 'h-56' : 'h-80')}>
        {!msgs.length && <div className="rounded bg-amber-50 p-2 text-center text-[11px] text-amber-900">Messages are free inside the 24-hour window opened when <b>you</b> message first.</div>}
        {msgs.map((m) => (
          <div key={m.id} className={cx('flex', m.dir === 'in' ? 'justify-end' : 'justify-start')}>
            <div className={cx('max-w-[85%] whitespace-pre-line rounded-lg px-2.5 py-1.5 text-[13px] shadow-sm', m.dir === 'in' ? 'bg-[#dcf8c6]' : 'bg-white', m.status === 'failed' && 'opacity-50')}>
              {m.text.replace(/\*/g, '')}
              <div className="mt-0.5 text-right text-[10px] text-slate-500">{fmtTime(m.at)}{m.status === 'failed' ? ' · not delivered' : ''}</div>
            </div>
          </div>
        ))}
        <div ref={endRef} />
      </div>
      <div className="flex gap-2 bg-slate-50 p-2">
        <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Message (STATUS, LATE 10, CANCEL, YES…)" onKeyDown={(e) => e.key === 'Enter' && text.trim() && (void customerApi.whatsapp(phone, text).then(() => { setText(''); onSent?.(); }))} />
        <button className="btn bg-[#25d366] text-white hover:bg-[#1ebe5b]" disabled={!text.trim()} onClick={() => act(customerApi.whatsapp(phone, text)).then(() => { setText(''); onSent?.(); })}><Send size={16} /></button>
      </div>
      <div className="bg-slate-50 px-3 pb-2 text-[11px] text-slate-500">Sending from {phone} · window {s.waWindows[phone] && s.waWindows[phone] > s.clock.processedTo ? `open until ${fmtTime(s.waWindows[phone])}` : 'closed'}</div>
    </div>
  );
}

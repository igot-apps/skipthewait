import { AlertTriangle, Info, Megaphone, Wrench } from 'lucide-react';
import { useSim } from '../../engine/store';
import type { Announcement } from '../../engine/types';
import { cx } from '../ui/ui';

export function Announcements({ audience }: { audience: Announcement['audience'] }) {
  const s = useSim();
  const list = s.announcements.filter((a) => a.active && (a.audience === 'all' || a.audience === audience));
  if (!list.length) return null;
  return (
    <div className="space-y-px">
      {list.map((a) => (
        <div key={a.id} className={cx('flex items-start gap-2 px-4 py-2 text-sm', a.severity === 'critical' ? 'bg-rose-600 text-white' : a.severity === 'warning' ? 'bg-amber-100 text-amber-900' : 'bg-sky-50 text-sky-900')}>
          {a.severity === 'info' ? <Megaphone size={16} className="mt-0.5 shrink-0" /> : <AlertTriangle size={16} className="mt-0.5 shrink-0" />}
          <div><b>{a.title}</b> — {a.body}</div>
        </div>
      ))}
    </div>
  );
}

export function MaintenanceGate({ children }: { children: React.ReactNode }) {
  const s = useSim();
  if (!s.settings.maintenance.enabled) return <>{children}</>;
  return (
    <div className="grid min-h-[70vh] place-items-center p-6 text-center">
      <div className="max-w-sm">
        <div className="mx-auto mb-3 grid h-14 w-14 place-items-center rounded-full bg-amber-100 text-amber-700"><Wrench /></div>
        <h1 className="text-lg font-semibold">{s.settings.brandName} is under maintenance</h1>
        <p className="mt-1 text-sm text-slate-600">{s.settings.maintenance.message}</p>
        <p className="mt-4 text-xs text-slate-400">Platform Owner view is unaffected — switch roles to turn maintenance off.</p>
      </div>
    </div>
  );
}

export function InfoNote({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2 rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-600">
      <Info size={14} className="mt-0.5 shrink-0" />
      <div>{children}</div>
    </div>
  );
}

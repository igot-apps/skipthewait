import { AlertTriangle, Info, Megaphone, Wrench } from 'lucide-react';
import { usePlatform, type Announcement } from '../../store/platform';
import { useAuth } from '../../store/auth';
import { cx } from '../ui/ui';

export function Announcements({ audience }: { audience: Announcement['audience'] }) {
  const list = usePlatform((p) => p.settings.announcements).filter((a) => a.active && (a.audience === 'all' || a.audience === audience));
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

/** Blocks everyone except platform admins while maintenance mode is on. */
export function MaintenanceGate({ children }: { children: React.ReactNode }) {
  const s = usePlatform((p) => p.settings);
  const isAdmin = useAuth((a) => a.user?.kind === 'admin');
  if (!s.maintenance.enabled || isAdmin) return <>{children}</>;
  return (
    <div className="grid min-h-[70dvh] place-items-center p-6 text-center">
      <div className="max-w-sm">
        <div className="mx-auto mb-3 grid h-14 w-14 place-items-center rounded-full bg-amber-100 text-amber-700"><Wrench /></div>
        <h1 className="text-lg font-semibold">{s.brandName} is under maintenance</h1>
        <p className="mt-1 text-sm text-slate-600">{s.maintenance.message}</p>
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

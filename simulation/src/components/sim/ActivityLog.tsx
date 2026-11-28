import { useState } from 'react';
import { useSim } from '../../engine/store';
import type { EventLog } from '../../engine/types';
import { fmtDate, fmtTime } from '../../engine/util';
import { cx } from '../ui/ui';

const KINDS: (EventLog['kind'] | 'all')[] = ['all', 'queue', 'booking', 'notify', 'billing', 'platform', 'system', 'sim'];
const DOT: Record<string, string> = { info: 'bg-slate-400', success: 'bg-emerald-500', warn: 'bg-amber-500', error: 'bg-rose-500' };

export function ActivityLog({ businessId, locationId, limit = 50, kinds = true }: { businessId?: string; locationId?: string; limit?: number; kinds?: boolean }) {
  const s = useSim();
  const [kind, setKind] = useState<(typeof KINDS)[number]>('all');
  const list = s.events.filter((e) => (!businessId || e.businessId === businessId) && (!locationId || e.locationId === locationId) && (kind === 'all' || e.kind === kind)).slice(0, limit);
  const bizName = (id?: string) => s.businesses.find((b) => b.id === id)?.name;
  return (
    <div>
      {kinds && (
        <div className="mb-2 flex flex-wrap gap-1">
          {KINDS.map((k) => (
            <button key={k} onClick={() => setKind(k)} className={cx('rounded-full px-2 py-0.5 text-[11px] capitalize', kind === k ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-600')}>{k}</button>
          ))}
        </div>
      )}
      <ul className="space-y-1.5">
        {list.map((e) => (
          <li key={e.id} className="flex gap-2 text-xs">
            <span className={cx('mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full', DOT[e.level])} />
            <span className="w-24 shrink-0 tabular-nums text-slate-400">{fmtDate(e.at).split(',')[0]} {fmtTime(e.at)}</span>
            <span className="text-slate-700">
              {!businessId && bizName(e.businessId) && <span className="font-medium text-slate-500">{bizName(e.businessId)} · </span>}
              {e.text}
            </span>
          </li>
        ))}
        {!list.length && <li className="py-4 text-center text-xs text-slate-400">No activity yet</li>}
      </ul>
    </div>
  );
}

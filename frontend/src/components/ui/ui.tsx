import { useEffect, useState, type ReactNode } from 'react';
import { ChevronRight, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import toast from 'react-hot-toast';
import { errMsg } from '../../api/client';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

/** Run an API call with toast feedback. Returns the result or undefined on error. */
export async function act<T>(p: Promise<T>, success?: string | ((r: T) => string | undefined)) {
  try {
    const r = await p;
    const msg = typeof success === 'function' ? success(r) : success;
    if (r && typeof r === 'object' && 'offline' in (r as object)) toast('Shop offline — action queued, will sync when back online', { icon: '📴' });
    else if (msg) toast.success(msg);
    return r;
  } catch (e) {
    toast.error(errMsg(e));
    return undefined;
  }
}

export function Card({ title, actions, children, className, pad = true }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return (
    <div className={cx('card', className)}>
      {(title || actions) && (
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
          <div className="font-semibold text-slate-800 text-sm">{title}</div>
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        </div>
      )}
      <div className={pad ? 'p-4' : ''}>{children}</div>
    </div>
  );
}

const TONES: Record<string, string> = {
  green: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200',
  red: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200',
  amber: 'bg-amber-50 text-amber-800 ring-1 ring-amber-200',
  blue: 'bg-sky-50 text-sky-700 ring-1 ring-sky-200',
  slate: 'bg-slate-100 text-slate-600 ring-1 ring-slate-200',
  violet: 'bg-violet-50 text-violet-700 ring-1 ring-violet-200',
  brand: 'bg-brand-50 text-brand-700 ring-1 ring-brand-100',
};
export function Badge({ tone = 'slate', children, className }: { tone?: keyof typeof TONES | string; children: ReactNode; className?: string }) {
  return <span className={cx('badge', TONES[tone] ?? TONES.slate, className)}>{children}</span>;
}

export const SUB_TONE: Record<string, string> = { trial: 'blue', active: 'green', past_due: 'amber', expired: 'red', cancelled: 'slate', suspended: 'red' };
export const STATUS_TONE: Record<string, string> = { waiting: 'blue', called: 'violet', serving: 'brand', done: 'green', cancelled: 'slate', no_show: 'red', scheduled: 'blue', pending_confirmation: 'amber' };
export const statusLabel = (s: string) => s.replace(/_/g, ' ');

export function Stat({ label, value, sub, tone, icon, onClick }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'green' | 'red' | 'amber'; icon?: ReactNode; onClick?: () => void }) {
  const body = (
    <>
      <div className="flex items-center justify-between text-xs font-medium text-slate-500">
        {label}
        {icon ? <span className="text-slate-400">{icon}</span> : onClick && <ChevronRight size={14} className="text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-brand-600" />}
      </div>
      <div className={cx('mt-1 text-2xl font-semibold', tone === 'green' && 'text-emerald-600', tone === 'red' && 'text-rose-600', tone === 'amber' && 'text-amber-600')}>{value}</div>
      {sub && <div className="mt-0.5 text-xs text-slate-500">{sub}</div>}
    </>
  );
  if (!onClick) return <div className="card p-4">{body}</div>;
  return (
    <button type="button" onClick={onClick} title={`Show ${label.toLowerCase()} details`}
      className="card group flex w-full cursor-pointer flex-col items-stretch justify-start p-4 text-left transition hover:bg-brand-50/40 hover:shadow-md hover:ring-1 hover:ring-brand-500/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 active:scale-[0.98]">
      {body}
    </button>
  );
}

export function Modal({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-end justify-center overscroll-contain bg-slate-900/40 p-0 sm:items-center sm:p-4" onMouseDown={onClose}>
      <div className={cx('card w-full max-h-[calc(100dvh-1.5rem)] overflow-y-auto overscroll-contain rounded-b-none pb-[env(safe-area-inset-bottom)] sm:max-h-[calc(100dvh-2rem)] sm:rounded-xl sm:pb-0', wide ? 'sm:max-w-3xl' : 'sm:max-w-lg')} onMouseDown={(e) => e.stopPropagation()}>
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-100 bg-white px-4 py-3">
          <div className="font-semibold">{title}</div>
          <button className="btn-ghost btn-sm" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>
        <div className="p-4">{children}</div>
        {footer && <div className="sticky bottom-0 flex justify-end gap-2 border-t border-slate-100 bg-white px-4 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function Drawer({ open, onClose, title, children, width = 'max-w-md' }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; width?: string }) {
  if (!open) return null;
  return createPortal(
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-40 flex justify-end overscroll-contain bg-slate-900/30" onMouseDown={onClose}>
      <div className={cx('h-full w-full overflow-y-auto overscroll-contain bg-white pb-[env(safe-area-inset-bottom)] shadow-xl', width)} onMouseDown={(e) => e.stopPropagation()}>
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3">
          <div className="font-semibold">{title}</div>
          <button className="btn-ghost btn-sm" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function Field({ label, children, hint, className }: { label: string; children: ReactNode; hint?: ReactNode; className?: string }) {
  return (
    <label className={cx('block', className)}>
      <span className="label">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-slate-500">{hint}</span>}
    </label>
  );
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; disabled?: boolean }) {
  return (
    <label className={cx('inline-flex cursor-pointer items-center gap-2 text-sm', disabled && 'opacity-50 cursor-not-allowed')}>
      <button type="button" disabled={disabled} onClick={() => onChange(!checked)} className={cx('relative h-5 w-9 shrink-0 rounded-full transition', checked ? 'bg-brand-600' : 'bg-slate-300')}>
        <span className={cx('absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition', checked ? 'left-[18px]' : 'left-0.5')} />
      </button>
      {label}
    </label>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: ReactNode }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="flex gap-1 overflow-x-auto border-b border-slate-200">
      {tabs.map((t) => (
        <button key={t.id} onClick={() => onChange(t.id)} className={cx('whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium', value === t.id ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-700')}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Empty({ children, icon }: { children: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-8 text-center text-sm text-slate-500">
      {icon}
      {children}
    </div>
  );
}

export function Confirm({ open, onClose, title, body, confirmLabel = 'Confirm', danger, onConfirm, needReason }: { open: boolean; onClose: () => void; title: string; body?: ReactNode; confirmLabel?: string; danger?: boolean; onConfirm: (reason: string) => void; needReason?: string }) {
  const [reason, setReason] = useState('');
  return (
    <Modal open={open} onClose={onClose} title={title} footer={<>
      <button className="btn-secondary" onClick={onClose}>Cancel</button>
      <button className={danger ? 'btn-danger' : 'btn-primary'} disabled={!!needReason && !reason.trim()} onClick={() => { onConfirm(reason); setReason(''); onClose(); }}>{confirmLabel}</button>
    </>}>
      {body && <div className="text-sm text-slate-600">{body}</div>}
      {needReason && <Field label={needReason} className="mt-3"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></Field>}
    </Modal>
  );
}

export function PageHeader({ title, sub, actions }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">{title}</h1>
        {sub && <div className="text-sm text-slate-500">{sub}</div>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Progress({ value, tone = 'bg-brand-500' }: { value: number; tone?: string }) {
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
      <div className={cx('h-full rounded-full', tone)} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}

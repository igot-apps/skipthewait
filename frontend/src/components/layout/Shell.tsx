import { useState, type ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { Menu, X } from 'lucide-react';
import { cx } from '../ui/ui';

export interface NavItem { to: string; label: string; icon: ReactNode; end?: boolean; badge?: ReactNode }

/** Sidebar layout used by the Platform and Business Owner consoles. Collapses to a drawer on phones. */
export function Shell({ title, subtitle, nav, children, banner }: { title: ReactNode; subtitle?: ReactNode; nav: NavItem[]; children: ReactNode; banner?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const links = (
    <nav className="flex flex-col gap-0.5 p-2">
      {nav.map((n) => (
        <NavLink key={n.to} to={n.to} end={n.end} onClick={() => setOpen(false)} className={({ isActive }) => cx('flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm', isActive ? 'bg-brand-50 font-medium text-brand-700' : 'text-slate-600 hover:bg-slate-100')}>
          <span className="shrink-0">{n.icon}</span>
          <span className="flex-1">{n.label}</span>
          {n.badge}
        </NavLink>
      ))}
    </nav>
  );
  return (
    <div className="flex min-h-dvh">
      <aside className="hidden w-60 shrink-0 border-r border-slate-200 bg-white lg:block">
        <div className="border-b border-slate-100 px-4 py-3">
          <div className="truncate font-semibold">{title}</div>
          {subtitle && <div className="truncate text-xs text-slate-500">{subtitle}</div>}
        </div>
        {links}
      </aside>
      {open && (
        <div role="dialog" aria-modal="true" aria-label="Menu" className="fixed inset-0 z-40 overscroll-contain bg-slate-900/30 lg:hidden" onClick={() => setOpen(false)}>
          <aside className="h-full w-72 max-w-[85vw] overflow-y-auto overscroll-contain bg-white pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
              <div className="min-w-0">
                <div className="truncate font-semibold">{title}</div>
                {subtitle && <div className="truncate text-xs text-slate-500">{subtitle}</div>}
              </div>
              <button className="btn-ghost btn-sm" onClick={() => setOpen(false)}><X size={16} /></button>
            </div>
            {links}
          </aside>
        </div>
      )}
      <main className="min-w-0 flex-1">
        <div className="sticky top-0 z-30 flex items-center gap-2 border-b border-slate-200 bg-white/95 px-2 pb-1.5 pt-[max(0.375rem,env(safe-area-inset-top))] lg:hidden">
          <button className="btn-ghost min-h-11 min-w-11" onClick={() => setOpen(true)} aria-label="Menu"><Menu size={20} /></button>
          <div className="truncate text-sm font-semibold">{title}</div>
        </div>
        {banner}
        <div className="mx-auto max-w-7xl p-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-4 md:p-6">{children}</div>
      </main>
    </div>
  );
}

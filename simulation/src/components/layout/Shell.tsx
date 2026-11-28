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
    <div className="flex min-h-[calc(100vh-3rem)]">
      <aside className="hidden w-60 shrink-0 border-r border-slate-200 bg-white lg:block">
        <div className="border-b border-slate-100 px-4 py-3">
          <div className="truncate font-semibold">{title}</div>
          {subtitle && <div className="truncate text-xs text-slate-500">{subtitle}</div>}
        </div>
        {links}
      </aside>
      {open && (
        <div className="fixed inset-0 z-40 bg-slate-900/30 lg:hidden" onClick={() => setOpen(false)}>
          <aside className="h-full w-64 bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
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
        <div className="flex items-center gap-2 border-b border-slate-200 bg-white px-4 py-2 lg:hidden">
          <button className="btn-ghost btn-sm" onClick={() => setOpen(true)} aria-label="Menu"><Menu size={18} /></button>
          <div className="truncate text-sm font-semibold">{title}</div>
        </div>
        {banner}
        <div className="mx-auto max-w-7xl p-4 md:p-6">{children}</div>
      </main>
    </div>
  );
}

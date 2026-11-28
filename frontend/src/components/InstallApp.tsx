import { useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, Check, Copy, Download, EllipsisVertical, MonitorDown, PlusSquare, Share, Smartphone, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { dismissInstall, installDismissed, installGuide, isIPad, pinStartUrl, promptInstall, useInstall, type Guide } from '../lib/install';
import { cx } from './ui/ui';

/**
 * "Install app" in one tap where the browser allows it; a short visual guide everywhere else.
 * variant="banner": dismissible card (hidden once installed or dismissed). variant="button": compact button.
 */
export function InstallApp({ variant = 'banner', title = 'Install the app', text = 'Get alerts when it’s your turn and open your ticket in one tap.', className }: {
  variant?: 'banner' | 'button'; title?: string; text?: string; className?: string;
}) {
  const st = useInstall();
  const guide = installGuide();
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(installDismissed());

  if (st.installed) {
    return st.justInstalled && variant === 'banner'
      ? <div className={cx('flex items-center gap-2 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800', className)}><Check size={16} />Installed — open SkipTheWait from your home screen.</div>
      : null;
  }
  // Desktop browsers without an install dialog: no nagging banner, the button still offers the guide.
  if (variant === 'banner' && (hidden || (guide === 'desktop' && !st.canPrompt))) return null;

  const install = async () => {
    const r = await promptInstall();
    if (r === 'accepted') toast.success('Installing… look for SkipTheWait on your home screen');
    else if (r === 'unavailable') {
      if (guide === 'ios-safari' || guide === 'ios-other') pinStartUrl();
      setOpen(true);
    }
  };

  return (
    <>
      {variant === 'button' ? (
        <button className={cx('btn-secondary btn-sm', className)} onClick={install}><Download size={14} />Install app</button>
      ) : (
        <div className={cx('relative flex items-center gap-3 rounded-xl border border-brand-100 bg-brand-50 p-3', className)}>
          <img src="/icon-192.png" alt="" className="h-11 w-11 shrink-0 rounded-xl shadow-sm" />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-slate-900">{title}</div>
            <div className="text-xs text-slate-600">{text}</div>
          </div>
          <button className="btn-primary btn-sm shrink-0" onClick={install}><Download size={14} />Install</button>
          <button aria-label="Not now" className="absolute -right-1.5 -top-1.5 rounded-full bg-white p-0.5 text-slate-400 shadow hover:text-slate-700" onClick={() => { dismissInstall(); setHidden(true); }}><X size={14} /></button>
        </div>
      )}
      {open && createPortal(<InstallGuide guide={guide} onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-3">
      <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand-600 text-xs font-bold text-white">{n}</span>
      <span className="pt-0.5 text-sm text-slate-700">{children}</span>
    </li>
  );
}
const Key = ({ children }: { children: React.ReactNode }) => <span className="mx-0.5 inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-1.5 py-0.5 align-middle text-xs font-medium text-slate-800 shadow-sm">{children}</span>;

function InstallGuide({ guide, onClose }: { guide: Guide; onClose: () => void }) {
  const ipad = isIPad();
  const pointDown = guide === 'ios-safari' && !ipad; // iPhone Safari's Share button sits in the bottom bar
  const copy = async () => { try { await navigator.clipboard.writeText(location.href); toast.success('Link copied'); } catch { toast('Copy the link from the address bar'); } };

  return (
    <div role="dialog" aria-modal="true" aria-label="Install SkipTheWait" className="fixed inset-0 z-50 flex flex-col justify-end overscroll-contain bg-slate-900/50 sm:items-center sm:justify-center" onClick={onClose}>
      {guide === 'ios-safari' && ipad && <ArrowUp className="absolute right-24 top-2 animate-bounce text-white drop-shadow" size={40} />}
      <div className={cx('mx-auto max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto overscroll-contain rounded-t-2xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-xl sm:rounded-2xl', pointDown && 'mb-16 max-h-[calc(100dvh-6rem)] rounded-2xl')} onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center gap-3">
          <img src="/icon-192.png" alt="" className="h-10 w-10 rounded-xl" />
          <div className="flex-1">
            <div className="font-semibold">Add SkipTheWait to your home screen</div>
            <div className="text-xs text-slate-500">Takes 10 seconds · no app store needed</div>
          </div>
          <button aria-label="Close" onClick={onClose} className="text-slate-400 hover:text-slate-700"><X size={18} /></button>
        </div>

        {guide === 'ios-safari' && (
          <ol className="space-y-3">
            <Step n={1}>Tap <Key><Share size={13} />Share</Key> {ipad ? 'at the top of Safari' : 'in the bar at the bottom of Safari'}.</Step>
            <Step n={2}>Scroll down and tap <Key><PlusSquare size={13} />Add to Home Screen</Key>.</Step>
            <Step n={3}>Tap <Key>Add</Key>. Then open SkipTheWait from your home screen and turn on notifications.</Step>
          </ol>
        )}
        {guide === 'ios-other' && (
          <ol className="space-y-3">
            <Step n={1}>Tap <Key><Share size={13} />Share</Key> next to the address bar.</Step>
            <Step n={2}>Tap <Key><PlusSquare size={13} />Add to Home Screen</Key>, then <Key>Add</Key>.</Step>
            <Step n={3}>Don’t see it? Open this page in <b>Safari</b> and try again.</Step>
          </ol>
        )}
        {guide === 'android' && (
          <ol className="space-y-3">
            <Step n={1}>Tap the menu <Key><EllipsisVertical size={13} /></Key> at the top right of your browser.</Step>
            <Step n={2}>Tap <Key><Smartphone size={13} />Install app</Key> or <Key><PlusSquare size={13} />Add to Home screen</Key>.</Step>
            <Step n={3}>Tap <Key>Install</Key>. SkipTheWait appears with your other apps.</Step>
          </ol>
        )}
        {guide === 'in-app' && (
          <ol className="space-y-3">
            <Step n={1}>This page is open inside another app. Tap <Key><EllipsisVertical size={13} /></Key> or <Key>…</Key> and choose <b>Open in browser</b> (Chrome or Safari).</Step>
            <Step n={2}>Then tap <b>Install</b> again on this page.</Step>
            <li><button className="btn-secondary btn-sm" onClick={copy}><Copy size={14} />Copy link instead</button></li>
          </ol>
        )}
        {guide === 'desktop' && (
          <ol className="space-y-3">
            <Step n={1}>Click the install icon <Key><MonitorDown size={13} /></Key> at the right end of the address bar.</Step>
            <Step n={2}>Or open the browser menu and choose <b>Install SkipTheWait</b> / <b>Apps → Install</b>.</Step>
          </ol>
        )}
        <button className="btn-primary mt-4 w-full" onClick={onClose}>Got it</button>
      </div>
      {pointDown && (
        <div className="pointer-events-none absolute bottom-1 left-1/2 flex -translate-x-1/2 flex-col items-center text-white drop-shadow">
          <span className="text-xs font-medium">Share is down here</span>
          <ArrowDown className="animate-bounce" size={36} />
        </div>
      )}
    </div>
  );
}

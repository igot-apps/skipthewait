// Staff show a customer's ticket QR so they can get it back on a new phone (or after clearing their browser).
import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { Modal } from './ui/ui';
import { QR } from './ui/QR';

export function TicketQRModal({ url, code, onClose }: { url: string | null; code: string; onClose: () => void }) {
  const [link, setLink] = useState<{ token: string; name: string } | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    setLink(null); setErr('');
    if (!url) return;
    api.get<{ accessToken: string; name: string }>(url).then((r) => setLink({ token: r.accessToken, name: r.name })).catch((e: Error) => setErr(e.message));
  }, [url]);

  return (
    <Modal open={!!url} onClose={onClose} title={`Give ${code} back to the customer`}>
      <div className="flex flex-col items-center gap-3 text-center">
        {err ? <p className="text-sm text-rose-600">{err}</p>
          : link ? <>
            <div className="text-sm">Ask <b>{link.name}</b> to scan this with their phone camera.</div>
            <QR text={`${location.origin}/t/${link.token}`} size={220} />
            <p className="text-xs text-slate-500">Their ticket opens and is saved on that phone. Only show it to the ticket owner — anyone who scans it can manage this ticket.</p>
          </>
          : <div className="h-[220px] w-[220px] animate-pulse rounded bg-slate-100" />}
      </div>
    </Modal>
  );
}

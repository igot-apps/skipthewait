import { Link } from 'react-router-dom';
import { Ticket } from 'lucide-react';
import { myTickets } from '../../lib/tickets';
import { fmtDay } from '../../lib/util';
import { CustomerFrame } from './ShopPages';
import { Empty } from '../../components/ui/ui';
import { InstallApp } from '../../components/InstallApp';

/** Tickets opened on this browser (kept locally; customers have no account). */
export default function MyTickets() {
  const list = myTickets();
  return (
    <CustomerFrame>
      <div className="bg-brand-600 px-4 py-5 text-white"><div className="text-lg font-semibold">My tickets</div><div className="text-xs opacity-80">Saved on this phone</div></div>
      <div className="space-y-2 p-4">
        <InstallApp className="mb-2" text="Keep your tickets one tap away and get alerts when it’s your turn." />
        {list.map((t) => (
          <Link key={t.token} to={`/t/${t.token}`} className="card flex items-center justify-between p-3 hover:ring-2 hover:ring-brand-500">
            <div><div className="font-semibold">{t.code}</div><div className="text-xs text-slate-500">{t.shop}</div></div>
            <div className="text-xs text-slate-500">{fmtDay(t.date)}</div>
          </Link>
        ))}
        {!list.length && <Empty icon={<Ticket className="text-slate-300" />}>No tickets on this phone yet. Scan a shop's QR code to join.</Empty>}
      </div>
    </CustomerFrame>
  );
}

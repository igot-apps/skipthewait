import { lazy, Suspense, useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ErrorBoundary } from './components/layout/ErrorBoundary';
import { usePlatform } from './store/platform';
import { useAuth } from './store/auth';
import Home, { Login, Signup } from './pages/Public';
import { LocationPage, ShopPage } from './pages/customer/ShopPages';
import TicketPage from './pages/customer/TicketPage';
import MyTickets from './pages/customer/MyTickets';
import TvDisplay from './pages/TvDisplay';

const OwnerApp = lazy(() => import('./pages/owner/OwnerApp'));
const BarberApp = lazy(() => import('./pages/barber/BarberApp'));
const AdminApp = lazy(() => import('./pages/admin/AdminApp'));

function hexToRgb(hex: string) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const mix = (c: number[], t: number[], p: number) => c.map((v, i) => Math.round(v + (t[i] - v) * p)).join(' ');

function useBrand() {
  const color = usePlatform((p) => p.settings.primaryColor);
  const load = usePlatform((p) => p.load);
  useEffect(() => {
    void load();
    const iv = setInterval(() => void load(), 5 * 60_000);
    return () => clearInterval(iv);
  }, [load]);
  useEffect(() => {
    const c = hexToRgb(/^#[0-9a-f]{3,6}$/i.test(color) ? color : '#0f766e');
    const r = document.documentElement.style;
    r.setProperty('--brand-600', c.join(' '));
    r.setProperty('--brand-700', mix(c, [0, 0, 0], 0.18));
    r.setProperty('--brand-500', mix(c, [255, 255, 255], 0.18));
    r.setProperty('--brand-100', mix(c, [255, 255, 255], 0.82));
    r.setProperty('--brand-50', mix(c, [255, 255, 255], 0.93));
  }, [color]);
}

/** Requires a signed-in user of the given kind. */
export function RequireAuth({ kind, children }: { kind: 'staff' | 'admin' | 'any'; children: React.ReactNode }) {
  const user = useAuth((a) => a.user);
  const loc = useLocation();
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname)}`} replace />;
  if (kind !== 'any' && user.kind !== kind) return <Navigate to="/" replace />;
  return <>{children}</>;
}

const Loading = () => <div className="grid min-h-screen place-items-center text-sm text-slate-400">Loading…</div>;

export default function App() {
  useBrand();
  const loc = useLocation();
  return (
    <ErrorBoundary resetKey={loc.pathname}>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/login" element={<Login />} />
          <Route path="/signup" element={<Signup />} />
          <Route path="/admin/*" element={<RequireAuth kind="admin"><AdminApp /></RequireAuth>} />
          <Route path="/owner/:bizId/*" element={<RequireAuth kind="any"><OwnerApp /></RequireAuth>} />
          <Route path="/barber" element={<RequireAuth kind="staff"><BarberApp /></RequireAuth>} />
          <Route path="/barber/:locId" element={<RequireAuth kind="staff"><BarberApp /></RequireAuth>} />
          <Route path="/s/:slug" element={<ShopPage />} />
          <Route path="/s/:slug/:locSlug" element={<LocationPage />} />
          <Route path="/t/:token" element={<TicketPage />} />
          <Route path="/me" element={<MyTickets />} />
          <Route path="/tv/:slug/:locSlug" element={<TvDisplay />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </ErrorBoundary>
  );
}

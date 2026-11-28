import { useEffect } from 'react';
import { Route, Routes, useLocation } from 'react-router-dom';
import { ErrorBoundary } from './components/layout/ErrorBoundary';
import { SimBar } from './components/layout/SimBar';
import { useSim } from './engine/store';
import Home from './pages/Home';
import Signup from './pages/Signup';
import AdminApp from './pages/admin/AdminApp';
import OwnerApp from './pages/owner/OwnerApp';
import BarberApp from './pages/barber/BarberApp';
import { LocationPage, ShopPage } from './pages/customer/ShopPages';
import TicketPage from './pages/customer/TicketPage';
import MyPhone from './pages/customer/MyPhone';
import TvDisplay from './pages/TvDisplay';

function hexToRgb(hex: string) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const mix = (c: number[], t: number[], p: number) => c.map((v, i) => Math.round(v + (t[i] - v) * p)).join(' ');

function useBrand() {
  const color = useSim().settings.primaryColor;
  useEffect(() => {
    const c = hexToRgb(color || '#0f766e');
    const r = document.documentElement.style;
    r.setProperty('--brand-600', c.join(' '));
    r.setProperty('--brand-700', mix(c, [0, 0, 0], 0.18));
    r.setProperty('--brand-500', mix(c, [255, 255, 255], 0.18));
    r.setProperty('--brand-100', mix(c, [255, 255, 255], 0.82));
    r.setProperty('--brand-50', mix(c, [255, 255, 255], 0.93));
  }, [color]);
}

export default function App() {
  useBrand();
  const loc = useLocation();
  return (
    <>
      <SimBar />
      <ErrorBoundary resetKey={loc.pathname}>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/signup" element={<Signup />} />
        <Route path="/admin/*" element={<AdminApp />} />
        <Route path="/owner/:bizId/*" element={<OwnerApp />} />
        <Route path="/barber/:locId" element={<BarberApp />} />
        <Route path="/s/:slug" element={<ShopPage />} />
        <Route path="/s/:slug/:locSlug" element={<LocationPage />} />
        <Route path="/t/:ticketId" element={<TicketPage />} />
        <Route path="/me" element={<MyPhone />} />
        <Route path="/tv/:locId" element={<TvDisplay />} />
        <Route path="*" element={<Home />} />
      </Routes>
      </ErrorBoundary>
    </>
  );
}

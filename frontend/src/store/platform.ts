// Public platform settings (brand, maintenance, announcements), loaded once and refreshed every few minutes.
import { create } from 'zustand';
import { api } from '../api/client';

export interface Announcement { id: string; title: string; body: string; audience: 'all' | 'owners' | 'customers' | 'barbers'; severity: 'info' | 'warning' | 'critical'; active: boolean }
export interface PublicSettings {
  brandName: string; tagline: string; primaryColor: string; supportPhone: string; supportWhatsapp: string; currency: string; signupsOpen: boolean;
  maintenance: { enabled: boolean; message: string }; announcements: Announcement[];
}

const FALLBACK: PublicSettings = {
  brandName: 'SkipTheWait', tagline: 'Wait from anywhere', primaryColor: '#0f766e', supportPhone: '', supportWhatsapp: '', currency: 'GHS', signupsOpen: true,
  maintenance: { enabled: false, message: '' }, announcements: [],
};

export const usePlatform = create<{ settings: PublicSettings; loaded: boolean; load: () => Promise<void> }>()((set) => ({
  settings: FALLBACK,
  loaded: false,
  load: async () => {
    try {
      const s = await api.get<PublicSettings | null>('/api/public/settings');
      set({ settings: { ...FALLBACK, ...(s ?? {}) }, loaded: true });
    } catch {
      set({ loaded: true });
    }
  },
}));

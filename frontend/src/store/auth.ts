// Signed-in user (staff or platform admin). Tokens persist in localStorage so a barber's tablet stays signed in.
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export type User =
  | { kind: 'admin'; id: string; name: string; email: string; role: 'platform_owner' | 'support_agent' }
  | { kind: 'staff'; id: string; name: string; phone: string; role: 'owner' | 'barber'; businessId: string; locationIds: string[]; business: { id: string; name: string; slug: string } };

interface AuthState {
  accessToken?: string;
  refreshToken?: string;
  user?: User;
  supportSessionId?: string;
  supportBusinessId?: string;
  setTokens: (a: string, r: string) => void;
  login: (d: { accessToken: string; refreshToken: string; user: User }) => void;
  logout: () => void;
  setSupport: (sessionId?: string, businessId?: string) => void;
}

export const useAuth = create<AuthState>()(
  persist(
    (set) => ({
      setTokens: (accessToken, refreshToken) => set({ accessToken, refreshToken }),
      login: (d) => set({ accessToken: d.accessToken, refreshToken: d.refreshToken, user: d.user, supportSessionId: undefined, supportBusinessId: undefined }),
      logout: () => set({ accessToken: undefined, refreshToken: undefined, user: undefined, supportSessionId: undefined, supportBusinessId: undefined }),
      setSupport: (supportSessionId, supportBusinessId) => set({ supportSessionId, supportBusinessId }),
    }),
    { name: 'stw-auth', storage: createJSONStorage(() => localStorage) },
  ),
);

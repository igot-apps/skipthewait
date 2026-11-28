// Per-tab identity (each browser tab can be a different role). Persisted in sessionStorage.
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { Actor, Role } from '../engine/types';
import { getState } from '../engine/store';

interface Session {
  role: Role;
  adminId: string;
  businessId?: string;
  staffId?: string;
  deviceId: string;
  supportSessionId?: string;
  set: (p: Partial<Omit<Session, 'set'>>) => void;
}

export const useSession = create<Session>()(
  persist(
    (set) => ({
      role: 'platform_owner',
      adminId: 'adm_owner',
      deviceId: 'dev_android',
      set: (p) => set(p),
    }),
    { name: 'stw-session', storage: createJSONStorage(() => sessionStorage) },
  ),
);

export function currentActor(): Actor {
  const ss = useSession.getState();
  const s = getState();
  switch (ss.role) {
    case 'platform_owner':
    case 'support_agent': {
      const a = s.admins.find((x) => x.id === ss.adminId) ?? s.admins[0];
      return { role: a.role, name: a.name, adminId: a.id, supportSessionId: ss.supportSessionId, businessId: ss.businessId };
    }
    case 'business_owner': {
      const b = s.businesses.find((x) => x.id === ss.businessId);
      if (ss.supportSessionId) {
        const sess = s.supportSessions.find((x) => x.id === ss.supportSessionId);
        return { role: 'business_owner', name: `${sess?.adminName ?? 'Support'} (support)`, businessId: ss.businessId, supportSessionId: ss.supportSessionId };
      }
      return { role: 'business_owner', name: b?.ownerName ?? 'Owner', businessId: ss.businessId };
    }
    case 'barber': {
      const st = s.staff.find((x) => x.id === ss.staffId);
      return { role: 'barber', name: st?.name ?? 'Barber', businessId: st?.businessId ?? ss.businessId, staffId: st?.id };
    }
    case 'customer': {
      const d = s.devices.find((x) => x.id === ss.deviceId);
      return { role: 'customer', name: d?.name ?? 'Customer', deviceId: ss.deviceId };
    }
    default:
      return { role: 'public', name: 'Visitor' };
  }
}

// HTTP client for the SkipTheWait API: bearer token with silent refresh, device id for customers,
// and the support-session header when a platform admin is working inside a business.
import { useAuth } from '../store/auth';

export const API_URL = ((import.meta.env.VITE_API_URL as string | undefined) ?? '').replace(/\/$/, '');

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string, public data?: unknown) {
    super(message);
  }
}

/** A stable random id for this browser (customers have no account). */
export function deviceId() {
  let id = '';
  try { id = localStorage.getItem('stw-device') ?? ''; } catch { /* storage blocked */ }
  if (!/^[A-Za-z0-9_-]{12,64}$/.test(id)) {
    id = 'd' + crypto.randomUUID().replace(/-/g, '');
    try { localStorage.setItem('stw-device', id); } catch { /* ignore */ }
  }
  return id;
}

let refreshing: Promise<boolean> | null = null;
async function refresh(): Promise<boolean> {
  const rt = useAuth.getState().refreshToken;
  if (!rt) return false;
  refreshing ??= fetch(`${API_URL}/api/auth/refresh`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: rt }) })
    .then(async (r) => {
      if (!r.ok) return false;
      const j = await r.json();
      useAuth.getState().setTokens(j.data.accessToken, j.data.refreshToken ?? rt);
      return true;
    })
    .catch(() => false)
    .finally(() => { refreshing = null; });
  return refreshing;
}

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';
export async function http<T = unknown>(method: Method, path: string, body?: unknown, retry = true): Promise<T> {
  const a = useAuth.getState();
  const headers: Record<string, string> = { 'X-Device-Id': deviceId() };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (a.accessToken) headers.Authorization = `Bearer ${a.accessToken}`;
  if (a.supportSessionId) headers['X-Support-Session'] = a.supportSessionId;
  let r: Response;
  try {
    r = await fetch(`${API_URL}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, 'Cannot reach the server. Check your connection.', 'NETWORK');
  }
  if (r.status === 401 && retry && a.refreshToken && !path.startsWith('/api/auth/')) {
    if (await refresh()) return http<T>(method, path, body, false);
    useAuth.getState().logout();
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.success === false) throw new ApiError(r.status, j.message || `Request failed (${r.status})`, j.code, j.data);
  return j.data as T;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export const api = {
  get: <T = any>(p: string) => http<T>('GET', p),
  post: <T = any>(p: string, b: unknown = {}) => http<T>('POST', p, b),
  patch: <T = any>(p: string, b: unknown = {}) => http<T>('PATCH', p, b),
  del: <T = any>(p: string, b?: unknown) => http<T>('DELETE', p, b),
};

export function errMsg(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}

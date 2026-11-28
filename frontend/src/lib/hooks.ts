// Data hooks: load from the API, reload on demand, and stay live via the location's SSE stream.
import { useCallback, useEffect, useRef, useState } from 'react';
import { API_URL, api, errMsg } from '../api/client';

export function useApi<T>(path: string | null) {
  const [data, setData] = useState<T | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [loading, setLoading] = useState(!!path);
  const seq = useRef(0);
  const reload = useCallback(async () => {
    if (!path) return;
    const n = ++seq.current;
    try {
      const d = await api.get<T>(path);
      if (n === seq.current) { setData(d); setError(undefined); }
    } catch (e) {
      if (n === seq.current) setError(errMsg(e));
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    setLoading(!!path);
    void reload();
  }, [reload, path]);
  return { data, error, loading, reload, setData };
}

/** Calls `onChange` whenever the queue at this location changes (plus once a minute as a safety net). */
export function useLive(locationId: string | undefined, onChange: () => void) {
  const cb = useRef(onChange);
  cb.current = onChange;
  useEffect(() => {
    if (!locationId) return;
    let t: ReturnType<typeof setTimeout> | null = null;
    const fire = () => {
      if (t) return;
      t = setTimeout(() => { t = null; cb.current(); }, 150); // coalesce bursts
    };
    const es = new EventSource(`${API_URL}/api/queue/locations/${locationId}/live`);
    es.addEventListener('queue', fire);
    es.addEventListener('hello', fire); // a reconnect may have missed changes
    const iv = setInterval(() => cb.current(), 60_000);
    const vis = () => { if (document.visibilityState === 'visible') cb.current(); };
    document.addEventListener('visibilitychange', vis);
    return () => {
      es.close();
      clearInterval(iv);
      if (t) clearTimeout(t);
      document.removeEventListener('visibilitychange', vis);
    };
  }, [locationId]);
}

/** Server time, advanced locally between loads (the server may run a test clock). Re-renders every 15s. */
export function useNow(serverNow?: number) {
  const base = useRef({ server: serverNow ?? Date.now(), local: Date.now() });
  if (serverNow && serverNow !== base.current.server) base.current = { server: serverNow, local: Date.now() };
  const [, tick] = useState(0);
  useEffect(() => {
    const iv = setInterval(() => tick((x) => x + 1), 15_000);
    return () => clearInterval(iv);
  }, []);
  return base.current.server + (Date.now() - base.current.local);
}

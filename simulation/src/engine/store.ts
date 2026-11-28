// Persistent shared simulation store. One state in localStorage, synchronised across tabs.
// Writes are serialised with the Web Locks API, so simultaneous actions from different tabs never
// overwrite each other (the "two barbers tap Call next at once" case).
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { SimState } from './types';
import { SimError } from './types';
import { createSeed, SCHEMA } from './seed';
import { catchUp } from './tick';
import { MIN } from './util';

const KEY = 'stw-sim-state';
const LOCK = 'stw-sim-write';
let state: SimState = load();
const listeners = new Set<() => void>();
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('stw-sim') : null;

function load(): SimState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SimState;
      if (parsed.schema === SCHEMA) return parsed;
    }
  } catch {
    /* corrupted → reseed */
  }
  const fresh = createSeed();
  persist(fresh);
  return fresh;
}

function persist(s: SimState) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Quota: trim history and retry once
    s.notifications.length = Math.min(s.notifications.length, 600);
    s.events.length = Math.min(s.events.length, 500);
    s.wa = s.wa.slice(-800);
    try {
      localStorage.setItem(KEY, JSON.stringify(s));
    } catch {
      /* give up silently; state stays in memory */
    }
  }
}

function emit() {
  listeners.forEach((l) => l());
}

function refreshFromStorage() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as SimState;
    if (parsed.version > state.version || parsed.schema !== state.schema) {
      state = parsed;
      emit();
    }
  } catch {
    /* ignore */
  }
}

window.addEventListener('storage', (e) => {
  if (e.key === KEY) refreshFromStorage();
});
channel?.addEventListener('message', () => refreshFromStorage());

export const getState = () => state;
export const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export function clockNow(s: SimState = state) {
  const c = s.clock;
  return c.running ? c.simTime + (Date.now() - c.anchorReal) * c.speed : c.simTime;
}

function withLock<T>(fn: () => T): Promise<T> {
  const locks = (navigator as Navigator & { locks?: LockManager }).locks;
  if (!locks) return Promise.resolve().then(fn);
  return locks.request(LOCK, async () => fn()) as Promise<T>;
}

/** Atomic command: read freshest state, catch the clock up, mutate a draft, persist, broadcast. */
export function commit<T>(mutate: (s: SimState) => T): Promise<T> {
  return withLock(() => {
    refreshFromStorage();
    const draft = structuredClone(state);
    catchUp(draft, clockNow(draft));
    let result: T;
    try {
      result = mutate(draft);
    } catch (e) {
      // Commands are atomic: discard the draft, but keep security audit entries (e.g. denied access).
      const added = draft.audit.length - state.audit.length;
      const denied = added > 0 ? draft.audit.slice(0, added).filter((a) => a.denied) : [];
      if (denied.length) {
        const keep = structuredClone(state);
        keep.audit.unshift(...denied);
        keep.version = state.version + 1;
        state = keep;
        persist(state);
        channel?.postMessage(state.version);
        emit();
      }
      throw e;
    }
    draft.version = state.version + 1;
    state = draft;
    persist(state);
    channel?.postMessage(state.version);
    emit();
    return result;
  });
}

export function resetSimulation() {
  return withLock(() => {
    state = createSeed();
    state.version = Date.now();
    persist(state);
    channel?.postMessage(state.version);
    emit();
  });
}

export function setClock(patch: { speed?: number; running?: boolean; advanceMs?: number }) {
  return commit((s) => {
    const cur = clockNow(s);
    s.clock.simTime = cur;
    s.clock.anchorReal = Date.now();
    if (patch.speed !== undefined) s.clock.speed = patch.speed;
    if (patch.running !== undefined) s.clock.running = patch.running;
    if (patch.advanceMs) {
      s.clock.simTime = cur + patch.advanceMs;
      catchUp(s, s.clock.simTime);
    }
  });
}

export function exportState() {
  return JSON.stringify(state, null, 1);
}

export function importState(json: string) {
  const parsed = JSON.parse(json) as SimState;
  if (parsed.schema !== SCHEMA) throw new SimError('Incompatible simulation file');
  return withLock(() => {
    parsed.version = state.version + 1;
    parsed.clock.anchorReal = Date.now();
    state = parsed;
    persist(state);
    channel?.postMessage(state.version);
    emit();
  });
}

// Leader election: exactly one tab drives the clock.
let isLeader = false;
export const leaderStatus = () => isLeader;
export function startTicker() {
  const locks = (navigator as Navigator & { locks?: LockManager }).locks;
  const tick = () => {
    if (!state.clock.running) return;
    if (clockNow() - state.clock.processedTo >= MIN) void commit(() => undefined);
  };
  if (!locks) {
    isLeader = true;
    setInterval(tick, 1000);
    return;
  }
  void locks.request('stw-sim-leader', () => {
    isLeader = true;
    emit();
    setInterval(tick, 1000);
    return new Promise(() => undefined); // hold forever while tab lives
  });
}

// ───────────── React bindings ─────────────

export function useSim(): SimState {
  return useSyncExternalStore(subscribe, getState);
}

/** Smoothly ticking simulated "now" for clocks and countdowns. */
export function useNow(intervalMs = 1000) {
  const s = useSim();
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((x) => x + 1), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return Math.max(clockNow(s), s.clock.processedTo);
}

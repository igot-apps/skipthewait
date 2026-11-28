// Live updates: server-sent events. A change at a location is announced with Postgres NOTIFY so every API
// instance (and the minute ticker) reaches every connected screen; screens then refetch their own view.
import type { Request, Response } from 'express';
import { Client } from 'pg';
import { prisma } from '../../shared/utils/prisma';

const CHANNEL = 'stw_location';
type Sub = { res: Response; locationId: string };
const subs = new Set<Sub>();
let listener: Client | null = null;
let connecting: Promise<void> | null = null;

function fanOut(locationId: string) {
  for (const s of subs) if (s.locationId === locationId) s.res.write(`event: queue\ndata: ${JSON.stringify({ locationId, at: Date.now() })}\n\n`);
}

async function ensureListener() {
  if (listener || connecting) return connecting ?? undefined;
  connecting = (async () => {
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    c.on('notification', (m) => m.payload && fanOut(m.payload));
    c.on('error', (e) => {
      console.error('[live] listener error, reconnecting', e.message);
      listener = null;
      setTimeout(() => void ensureListener(), 2000);
    });
    await c.connect();
    await c.query(`LISTEN ${CHANNEL}`);
    listener = c;
  })().finally(() => {
    connecting = null;
  });
  return connecting;
}

export async function publishLocation(locationId: string) {
  try {
    await prisma.$executeRaw`SELECT pg_notify(${CHANNEL}, ${locationId})`;
  } catch {
    fanOut(locationId); // database notify failed: at least reach screens on this instance
  }
}

/** GET handler: keeps the connection open and sends `queue` events for one location. */
export async function streamLocation(req: Request, res: Response, locationId: string) {
  await ensureListener().catch((e) => console.error('[live] could not listen', e.message));
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write(`retry: 3000\nevent: hello\ndata: ${JSON.stringify({ locationId })}\n\n`);
  const sub: Sub = { res, locationId };
  subs.add(sub);
  const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
  req.on('close', () => {
    clearInterval(ping);
    subs.delete(sub);
  });
}

export async function stopLive() {
  for (const s of subs) s.res.end();
  subs.clear();
  await listener?.end().catch(() => undefined);
  listener = null;
}

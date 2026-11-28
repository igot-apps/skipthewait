// Runs the timed queue rules every minute (grace expiry, reminders, reservation release, ETA alerts, end of day)
// and archives daily stats. Only one API instance runs it: it holds a Postgres advisory lock as leader.
import { Client } from 'pg';
import { prisma } from '../../shared/utils/prisma';
import { nowMs } from '../../shared/utils/clock';
import { logEvent } from '../../shared/audit';
import { withLocation } from './state';
import { processLocation } from './engine/commands';
import { DAY, dayKey } from './engine/time';
import { processSubscriptions } from '../billing/billing.service';

const LEADER_KEY = 794_331_001;
let leaderClient: Client | null = null;
let timer: NodeJS.Timeout | null = null;
let running = false;
let lastRollover = '';

async function becomeLeader(): Promise<boolean> {
  if (leaderClient) return true;
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  c.on('error', () => {
    leaderClient = null; // lost the connection, and with it the lock; try again next minute
  });
  try {
    await c.connect();
    const r = await c.query('SELECT pg_try_advisory_lock($1) AS ok', [LEADER_KEY]);
    if (r.rows[0]?.ok) {
      leaderClient = c;
      return true;
    }
  } catch (e) {
    console.error('[ticker] leader check failed', (e as Error).message);
  }
  await c.end().catch(() => undefined);
  return false;
}

/** One pass over every active location. Exported for tests. */
export async function tickOnce(now = nowMs()) {
  const locations = await prisma.location.findMany({ where: { status: 'active' }, select: { id: true, businessId: true } });
  for (const l of locations) {
    try {
      await withLocation(l.id, processLocation, { now });
    } catch (e) {
      console.error('[ticker] location failed', l.id, e);
      await logEvent({ businessId: l.businessId, locationId: l.id, kind: 'system', level: 'error', text: `Queue processor error: ${(e as Error).message}` });
    }
  }
  await processSubscriptions(now).catch((e) => console.error('[ticker] subscriptions failed', e));
  const today = dayKey(now);
  if (lastRollover !== today) {
    await archiveDailyStats(dayKey(now - DAY));
    await prisma.$executeRaw`UPDATE "Location" SET closure = NULL WHERE closure IS NOT NULL AND closure->>'date' < ${today}`;
    lastRollover = today;
  }
}

/** Daily totals per location (idempotent upsert, so it can be re-run after downtime). */
export async function archiveDailyStats(date: string) {
  const rows = await prisma.$queryRaw<{ locationId: string; businessId: string; served: bigint; noShows: bigint; cancelled: bigint; waitTotal: number | null; revenue: number | null; remote: bigint; walkin: bigint; reservations: bigint }[]>`
    SELECT "locationId", "businessId",
      COUNT(*) FILTER (WHERE status = 'done') AS served,
      COUNT(*) FILTER (WHERE status = 'no_show') AS "noShows",
      COUNT(*) FILTER (WHERE status = 'cancelled') AS cancelled,
      SUM(GREATEST(0, EXTRACT(EPOCH FROM (COALESCE("startedAt", "createdAt") - COALESCE("arrivedAt", "createdAt"))) / 60)) FILTER (WHERE status = 'done') AS "waitTotal",
      SUM(price) FILTER (WHERE status = 'done') AS revenue,
      COUNT(*) FILTER (WHERE type = 'remote') AS remote,
      COUNT(*) FILTER (WHERE type = 'walkin') AS walkin,
      COUNT(*) FILTER (WHERE type = 'reservation') AS reservations
    FROM "Ticket" WHERE date = ${date} GROUP BY "locationId", "businessId"`;
  for (const r of rows) {
    const notifications = await prisma.notification.count({
      where: { businessId: r.businessId, channel: { not: 'in_app' }, at: { gte: new Date(date + 'T00:00:00Z'), lt: new Date(Date.parse(date + 'T00:00:00Z') + DAY) } },
    });
    const data = {
      businessId: r.businessId, served: Number(r.served), noShows: Number(r.noShows), cancelled: Number(r.cancelled), waitTotal: Math.round(Number(r.waitTotal ?? 0)),
      revenue: Number(r.revenue ?? 0), remote: Number(r.remote), walkin: Number(r.walkin), reservations: Number(r.reservations), notifications,
    };
    await prisma.dailyStat.upsert({ where: { locationId_date: { locationId: r.locationId, date } }, create: { locationId: r.locationId, date, ...data }, update: data });
  }
}

async function loop() {
  if (running) return;
  running = true;
  try {
    if (await becomeLeader()) await tickOnce();
  } catch (e) {
    console.error('[ticker] tick failed', e);
  } finally {
    running = false;
  }
}

export function startTicker() {
  if (timer) return;
  // Align to the start of each minute so timers fire close to when they are due.
  const firstIn = 60_000 - (Date.now() % 60_000) + 500;
  setTimeout(() => {
    void loop();
    timer = setInterval(() => void loop(), 60_000);
  }, firstIn);
  void loop();
  console.log('[ticker] queue processor started');
}

export async function stopTicker() {
  if (timer) clearInterval(timer);
  timer = null;
  await leaderClient?.end().catch(() => undefined);
  leaderClient = null;
}

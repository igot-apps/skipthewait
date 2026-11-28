import dotenv from 'dotenv';
dotenv.config({ quiet: true });
import express, { type Express } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { prisma } from './shared/utils/prisma';
import { finalErrorHandler, safeErrorResponses } from './shared/middleware/safe-errors';
import { ensurePlatformDefaults } from './shared/bootstrap';
import authRoutes from './modules/auth/auth.routes';
import publicRoutes from './modules/public/public.routes';
import businessRoutes from './modules/business/business.routes';
import platformRoutes from './modules/platform/platform.routes';
import customerQueueRoutes from './modules/queue/customer.routes';
import staffQueueRoutes from './modules/queue/staff.routes';
import { startTicker } from './modules/queue/ticker';
import ownerRoutes from './modules/owner/owner.routes';
import billingRoutes from './modules/billing/billing.routes';
import { clockOffset, setClockOffset, testClockEnabled } from './shared/utils/clock';

export const app: Express = express();

app.set('trust proxy', 1); // Render sits behind a proxy; needed for real client IPs in rate limits and audit.
app.use(helmet());
const origins = (process.env.FRONTEND_URL || 'http://localhost:5191').split(',').map((s) => s.trim());
app.use(cors({ origin: origins, exposedHeaders: ['Date'] }));
app.use(safeErrorResponses);
app.use(express.json({ limit: '1mb' }));
if (process.env.NODE_ENV === 'development') app.use(morgan('dev'));

app.get('/health', async (_req, res) => {
  let db = 'ok';
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    db = 'down';
  }
  res.status(db === 'ok' ? 200 : 503).json({ status: db === 'ok' ? 'OK' : 'DEGRADED', db, time: new Date().toISOString(), env: process.env.NODE_ENV });
});
app.get('/', (_req, res) => res.json({ name: 'SkipTheWait API', version: '0.1.0' }));

app.use('/api/auth', authRoutes);
app.use('/api/public', publicRoutes);
app.use('/api/queue', customerQueueRoutes);
app.use('/api/businesses/:businessId/locations/:locationId/queue', staffQueueRoutes);
app.use('/api/businesses/:businessId/billing', billingRoutes);
app.use('/api/businesses/:businessId', ownerRoutes);
app.use('/api/businesses', businessRoutes);
app.use('/api/platform', platformRoutes);

// Local testing only (ENABLE_TEST_CLOCK=true, never in production): move the server clock forward.
if (testClockEnabled) {
  app.get('/api/dev/clock', (_req, res) => res.json({ success: true, data: { offsetMs: clockOffset(), now: Date.now() + clockOffset() } }));
  app.post('/api/dev/clock', (req, res) => {
    setClockOffset(Number(req.body?.offsetMs) || 0);
    res.json({ success: true, data: { offsetMs: clockOffset() } });
  });
}

app.use((_req, res) => res.status(404).json({ success: false, message: 'Route not found' }));
app.use(finalErrorHandler);

if (require.main === module) {
  process.on('unhandledRejection', (r) => console.error('[unhandled rejection]', r));
  process.on('uncaughtException', (e) => {
    console.error('[uncaught exception]', e);
    process.exit(1);
  });
  const PORT = Number(process.env.PORT) || 4100;
  ensurePlatformDefaults()
    .catch((e) => console.error('[bootstrap] could not ensure platform defaults', e))
    .finally(() => {
      app.listen(PORT, () => console.log(`SkipTheWait API on http://localhost:${PORT} (${process.env.NODE_ENV})`));
      if (process.env.DISABLE_TICKER !== 'true') startTicker();
    });
}

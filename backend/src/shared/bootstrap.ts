import { prisma } from './utils/prisma';
import { hashPassword } from './utils/common';
import { DEFAULT_PLANS } from './defaults';

/**
 * Idempotent start-up: settings row, default plans (only if none exist) and the first platform owner
 * (only if no admin exists, from PLATFORM_DEFAULT_ADMIN_EMAIL / _PASSWORD). Never overwrites existing data.
 */
export async function ensurePlatformDefaults() {
  await prisma.platformSettings.upsert({ where: { id: 1 }, update: {}, create: { id: 1 } });
  if ((await prisma.plan.count()) === 0) {
    await prisma.plan.createMany({ data: DEFAULT_PLANS });
    console.log('[bootstrap] created default plans');
  }
  if ((await prisma.platformAdmin.count()) === 0) {
    const email = process.env.PLATFORM_DEFAULT_ADMIN_EMAIL?.trim().toLowerCase();
    const password = process.env.PLATFORM_DEFAULT_ADMIN_PASSWORD;
    if (!email || !password) {
      console.warn('[bootstrap] no platform admin exists; set PLATFORM_DEFAULT_ADMIN_EMAIL and PLATFORM_DEFAULT_ADMIN_PASSWORD');
      return;
    }
    await prisma.platformAdmin.create({ data: { name: 'Platform Owner', email, passwordHash: await hashPassword(password), role: 'platform_owner' } });
    console.log(`[bootstrap] created platform owner ${email}`);
  }
}

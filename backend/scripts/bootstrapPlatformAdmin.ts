// Creates settings, default plans and the first platform owner if missing. Safe to run repeatedly.
import dotenv from 'dotenv';
dotenv.config({ quiet: true });
import { ensurePlatformDefaults } from '../src/shared/bootstrap';
import { prisma } from '../src/shared/utils/prisma';

ensurePlatformDefaults()
  .then(() => console.log('Platform defaults are in place.'))
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

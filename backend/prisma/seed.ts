/**
 * Local demo data (development only). Re-running it is safe: it skips businesses that already exist.
 *
 * Demo sign-ins (local test values only — never use in production):
 *   Platform owner   owner@skipthewait.local   / ChangeMe123!   (from .env PLATFORM_DEFAULT_ADMIN_*)
 *   Support agent    support@skipthewait.local / Support123!
 *   Business staff   phone below               / Demo1234!
 *     Fadez Barbering Lounge (Pro, 2 locations): owner 0244000001, barbers 0244000011–0244000015
 *     Kings Cut (trial):                          owner 0244000002
 *     Sharp Edges (past due, grace):              owner 0244000003
 *     Blessed Hands (suspended):                  owner 0244000004
 *   Invited barber (accept with code 482913):     0244000016 at Fadez
 */
import dotenv from 'dotenv';
dotenv.config({ quiet: true });
import { prisma } from '../src/shared/utils/prisma';
import { ensurePlatformDefaults } from '../src/shared/bootstrap';
import { DAY, dayKey, hashPassword } from '../src/shared/utils/common';
import { DEFAULT_POLICY, DEFAULT_SERVICES, defaultHours } from '../src/shared/defaults';

const DEMO_PASSWORD = 'Demo1234!';
const weekdays = (days: number[], start = '08:00', end = '18:00') => days.map((day) => ({ day, start, end }));

async function main() {
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_SEED !== 'true') {
    throw new Error('Refusing to seed demo data in production (set ALLOW_DEMO_SEED=true to override).');
  }
  await ensurePlatformDefaults();
  const hash = await hashPassword(DEMO_PASSWORD);

  if (!(await prisma.platformAdmin.findUnique({ where: { email: 'support@skipthewait.local' } }))) {
    await prisma.platformAdmin.create({ data: { name: 'Esi Support', email: 'support@skipthewait.local', passwordHash: await hashPassword('Support123!'), role: 'support_agent' } });
  }

  const now = new Date();
  const days = (n: number) => new Date(now.getTime() + n * DAY);

  type Demo = {
    slug: string; name: string; ownerName: string; ownerPhone: string; city: string; planId: string; brandColor: string;
    sub: { status: 'trial' | 'active' | 'past_due' | 'expired'; periodEnd: Date; trialEndsAt?: Date; graceUntil?: Date; autoRenew?: boolean };
    suspended?: string;
    locations: { name: string; slug: string; address: string }[];
    barbers?: { name: string; phone: string; loc: number; days: number[]; start?: string; end?: string }[];
  };
  const demos: Demo[] = [
    {
      slug: 'fadez', name: 'Fadez Barbering Lounge', ownerName: 'Kwame Asante', ownerPhone: '0244000001', city: 'Accra', planId: 'plan_pro', brandColor: '#0f766e',
      sub: { status: 'active', periodEnd: days(18), autoRenew: true },
      locations: [
        { name: 'Osu', slug: 'osu', address: 'Oxford Street, opposite Koala, Accra' },
        { name: 'East Legon', slug: 'east-legon', address: 'Lagos Avenue, East Legon' },
      ],
      barbers: [
        { name: 'Kojo Mensah', phone: '0244000011', loc: 0, days: [1, 2, 3, 4, 5, 6], start: '07:30', end: '17:00' },
        { name: 'Yaw Boateng', phone: '0244000012', loc: 0, days: [2, 3, 4, 5, 6, 0], start: '09:00', end: '20:00' },
        { name: 'Ebo Quaye', phone: '0244000013', loc: 0, days: [1, 3, 5, 6], start: '10:00', end: '21:00' },
        { name: 'Selorm Agbeko', phone: '0244000014', loc: 1, days: [1, 2, 3, 4, 5, 6] },
        { name: 'Nana Ofori', phone: '0244000015', loc: 1, days: [3, 4, 5, 6, 0], start: '11:00', end: '20:00' },
      ],
    },
    {
      slug: 'kings-cut', name: 'Kings Cut', ownerName: 'Akosua Owusu', ownerPhone: '0244000002', city: 'Kumasi', planId: 'plan_starter', brandColor: '#7c3aed',
      sub: { status: 'trial', periodEnd: days(9), trialEndsAt: days(9), autoRenew: false },
      locations: [{ name: 'Adum', slug: 'adum', address: 'Prempeh II Street, Adum' }],
      barbers: [{ name: 'Kofi Antwi', phone: '0244000021', loc: 0, days: [1, 2, 3, 4, 5, 6] }],
    },
    {
      slug: 'sharp-edges', name: 'Sharp Edges', ownerName: 'Yaw Darko', ownerPhone: '0244000003', city: 'Tema', planId: 'plan_starter', brandColor: '#b45309',
      sub: { status: 'past_due', periodEnd: days(-1), graceUntil: days(2), autoRenew: true },
      locations: [{ name: 'Community 1', slug: 'community-1', address: 'Community 1 Market' }],
    },
    {
      slug: 'blessed-hands', name: 'Blessed Hands', ownerName: 'Ama Serwaa', ownerPhone: '0244000004', city: 'Takoradi', planId: 'plan_starter', brandColor: '#be123c',
      sub: { status: 'active', periodEnd: days(12), autoRenew: true }, suspended: 'Repeated fake bookings reported by customers',
      locations: [{ name: 'Market Circle', slug: 'market-circle', address: 'Market Circle, Takoradi' }],
    },
  ];

  for (const d of demos) {
    if (await prisma.business.findUnique({ where: { slug: d.slug } })) {
      console.log(`skip ${d.name} (exists)`);
      continue;
    }
    await prisma.$transaction(async (tx) => {
      const b = await tx.business.create({
        data: {
          slug: d.slug, name: d.name, ownerName: d.ownerName, ownerPhone: d.ownerPhone, email: `${d.slug}@example.com`, city: d.city,
          brandColor: d.brandColor, source: 'seed', status: d.suspended ? 'suspended' : 'active',
          suspension: d.suspended ? { at: now.toISOString(), reason: d.suspended, by: 'Platform Owner' } : undefined,
          createdAt: days(-60),
          subscription: { create: { planId: d.planId, startedAt: days(-60), ...d.sub, momo: d.sub.status === 'trial' ? undefined : { network: 'MTN', phone: d.ownerPhone } } },
        },
      });
      const locs = [];
      for (const l of d.locations) {
        locs.push(await tx.location.create({ data: { businessId: b.id, ...l, city: d.city, hours: defaultHours(), policy: DEFAULT_POLICY, counterDate: dayKey(now) } }));
      }
      await tx.staff.create({ data: { businessId: b.id, name: d.ownerName, phone: d.ownerPhone, role: 'owner', status: 'active', passwordHash: hash, locationIds: locs.map((l) => l.id) } });
      for (const br of d.barbers ?? []) {
        await tx.staff.create({
          data: { businessId: b.id, name: br.name, phone: br.phone, role: 'barber', status: 'active', passwordHash: hash, locationIds: [locs[br.loc].id], shifts: weekdays(br.days, br.start, br.end) },
        });
      }
      if (d.slug === 'fadez') {
        await tx.staff.create({
          data: { businessId: b.id, name: 'Kwasi Darko', phone: '0244000016', role: 'barber', status: 'invited', inviteCode: '482913', inviteExpiresAt: days(7), locationIds: [locs[0].id], shifts: weekdays([1, 2, 3, 4, 5]) },
        });
      }
      await tx.service.createMany({ data: DEFAULT_SERVICES.map((s, i) => ({ ...s, businessId: b.id, sortOrder: i })) });
    });
    console.log(`seeded ${d.name}`);
  }

  if ((await prisma.coupon.count()) === 0) {
    await prisma.coupon.createMany({
      data: [
        { code: 'LAUNCH50', pct: 50, cycles: 2, maxUses: 100, expiresAt: days(60), note: 'Launch promo' },
        { code: 'BARBERFEST', pct: 20, cycles: 1, maxUses: 50, expiresAt: days(30) },
        { code: 'PARTNER100', pct: 100, cycles: 3, maxUses: 5, expiresAt: days(90), note: 'Partner shops' },
      ],
    });
  }
  if ((await prisma.announcement.count()) === 0) {
    await prisma.announcement.create({ data: { title: 'Welcome to SkipTheWait', body: 'Share your QR code so customers can join the queue from anywhere.', audience: 'owners', severity: 'info', by: 'Platform Owner' } });
  }
}

main()
  .then(() => console.log('Seed complete.'))
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

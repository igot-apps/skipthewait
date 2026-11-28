import { Router } from 'express';
import { prisma } from '../../shared/utils/prisma';
import { notFound } from '../../shared/utils/errors';
import { num, parse } from '../../shared/utils/common';
import { rateLimit } from '../../shared/middleware/rate-limit';
import { blockedReason } from '../../shared/middleware/business-access';
import { registerBusiness, registerSchema } from '../business/business.service';

// No sign-in needed: platform branding, plan list, sign-up and shop pages.
const router = Router();

router.get('/settings', async (_req, res) => {
  const s = await prisma.platformSettings.findUnique({ where: { id: 1 } });
  const announcements = await prisma.announcement.findMany({ where: { active: true }, orderBy: { createdAt: 'desc' }, take: 5 });
  res.json({
    success: true,
    data: s && {
      brandName: s.brandName, tagline: s.tagline, primaryColor: s.primaryColor, supportPhone: s.supportPhone, supportWhatsapp: s.supportWhatsapp,
      currency: s.currency, signupsOpen: s.signupsOpen, maintenance: s.maintenance, announcements,
    },
  });
});

router.get('/plans', async (_req, res) => {
  const plans = await prisma.plan.findMany({ where: { active: true, public: true }, orderBy: { price: 'asc' } });
  res.json({ success: true, data: plans.map((p) => ({ ...p, price: num(p.price) })) });
});

router.post('/signup', rateLimit(5, 60 * 60_000, 'Too many sign-ups from this network. Try again later.'), async (req, res) => {
  const input = parse(registerSchema, req.body);
  const r = await registerBusiness(input, null, req.ip);
  res.status(201).json({ success: true, data: { businessId: r.business.id, slug: r.business.slug, locationId: r.location.id } });
});

/** Shop landing page: business + its active locations and services. */
router.get('/shops/:slug', async (req, res) => {
  const b = await prisma.business.findUnique({
    where: { slug: req.params.slug },
    select: {
      id: true, name: true, slug: true, tagline: true, brandColor: true, city: true,
      locations: { where: { status: 'active' }, select: { id: true, name: true, slug: true, address: true, city: true, hours: true, paused: true, closure: true }, orderBy: { createdAt: 'asc' } },
      services: { where: { active: true }, select: { id: true, name: true, durationMin: true, price: true }, orderBy: { sortOrder: 'asc' } },
    },
  });
  if (!b) throw notFound('Shop');
  const blocked = await blockedReason(b.id);
  res.json({ success: true, data: { ...b, services: b.services.map((s) => ({ ...s, price: num(s.price) })), unavailable: blocked ? 'This shop is not taking online queue requests right now.' : null } });
});

export default router;

import { Router } from 'express';
import { prisma } from '../../shared/utils/prisma';
import { authenticate } from '../../shared/middleware/auth.middleware';
import { blockedReason, businessAccess } from '../../shared/middleware/business-access';
import { num } from '../../shared/utils/common';

// Routes under /api/businesses/:businessId — always tenant-scoped by businessAccess().
const router = Router({ mergeParams: true });
router.use(authenticate);

/** Business overview: profile, subscription, locations, services, team. Barbers get a reduced view. */
router.get('/:businessId', businessAccess({ barbers: true }), async (req, res) => {
  const id = req.access!.businessId;
  const isBarber = req.actor!.kind === 'staff' && req.actor!.role === 'barber';
  const b = await prisma.business.findUniqueOrThrow({
    where: { id },
    include: {
      subscription: { include: { plan: true } },
      locations: { where: { status: 'active' }, orderBy: { createdAt: 'asc' } },
      services: { orderBy: { sortOrder: 'asc' } },
      staff: { where: { status: { not: 'disabled' } }, select: { id: true, name: true, phone: true, role: true, status: true, locationIds: true, shifts: true, served: true } },
    },
  });
  const sub = b.subscription;
  res.json({
    success: true,
    data: {
      id: b.id, name: b.name, slug: b.slug, city: b.city, brandColor: b.brandColor, tagline: b.tagline, status: b.status,
      ownerName: b.ownerName, ...(isBarber ? {} : { ownerPhone: b.ownerPhone, email: b.email, smsUsed: b.smsUsed }),
      subscription: isBarber || !sub ? undefined : { ...sub, customPrice: num(sub.customPrice), plan: { ...sub.plan, price: num(sub.plan.price) } },
      blocked: await blockedReason(b.id),
      locations: b.locations,
      services: b.services.map((s) => ({ ...s, price: num(s.price) })),
      staff: b.staff.map((s) => (isBarber ? { id: s.id, name: s.name, role: s.role, locationIds: s.locationIds } : s)),
      access: req.access,
    },
  });
});

export default router;

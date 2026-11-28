import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../shared/middleware/auth.middleware';
import { rateLimit } from '../../shared/middleware/rate-limit';
import { parse, passwordSchema, phoneSchema } from '../../shared/utils/common';
import * as auth from './auth.service';

const router = Router();
const loginLimit = rateLimit(10, 10 * 60_000);

router.post('/platform/login', loginLimit, async (req, res) => {
  const b = parse(z.object({ email: z.string().email('Enter your email'), password: z.string().min(1, 'Enter your password') }), req.body);
  res.json({ success: true, data: await auth.adminLogin(b.email, b.password, req.ip) });
});

router.post('/login', loginLimit, async (req, res) => {
  const b = parse(z.object({ phone: phoneSchema, password: z.string().min(1, 'Enter your password'), businessId: z.string().optional() }), req.body);
  res.json({ success: true, data: await auth.staffLogin(b.phone, b.password, b.businessId, req.ip) });
});

router.post('/invite/accept', loginLimit, async (req, res) => {
  const b = parse(z.object({ phone: phoneSchema, code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit invite code'), password: passwordSchema }), req.body);
  res.json({ success: true, data: await auth.acceptInvite(b.phone, b.code, b.password, req.ip) });
});

router.post('/refresh', rateLimit(60, 10 * 60_000), async (req, res) => {
  const b = parse(z.object({ refreshToken: z.string().min(10) }), req.body);
  res.json({ success: true, data: await auth.refresh(b.refreshToken) });
});

router.get('/me', authenticate, async (req, res) => {
  res.json({ success: true, data: await auth.me(req.actor!) });
});

router.post('/password', authenticate, loginLimit, async (req, res) => {
  const b = parse(z.object({ currentPassword: z.string().min(1), newPassword: passwordSchema }), req.body);
  res.json({ success: true, data: await auth.changePassword(req.actor!, b.currentPassword, b.newPassword) });
});

export default router;

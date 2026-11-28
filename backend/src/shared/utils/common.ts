import { randomBytes, randomInt } from 'crypto';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { badRequest } from './errors';

// ── Time: Ghana is UTC+0 with no daylight saving, so UTC dates are local dates. ──
export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;
export const dayKey = (d: Date | number = new Date()) => new Date(d).toISOString().slice(0, 10);
export const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY);

// ── Ids, codes, slugs ──
export const token = (bytes = 24) => randomBytes(bytes).toString('base64url');
export const digits = (n: number) => Array.from({ length: n }, () => randomInt(10)).join('');
export const slugify = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'shop';

// ── Ghana phone numbers: stored as 10 digits starting with 0 (e.g. 0241234567). ──
export function normalizePhone(input: string): string | null {
  const d = String(input || '').replace(/\D/g, '');
  if (/^0\d{9}$/.test(d)) return d;
  if (/^233\d{9}$/.test(d)) return '0' + d.slice(3);
  if (/^\d{9}$/.test(d)) return '0' + d;
  return null;
}
export const maskPhone = (p?: string | null) => (p ? p.slice(0, 3) + '****' + p.slice(-3) : '');
export const phoneSchema = z.string().transform((v, ctx) => {
  const p = normalizePhone(v);
  if (!p) ctx.addIssue({ code: 'custom', message: 'Enter a valid Ghana phone number, e.g. 0241234567' });
  return p ?? '';
});

// ── Passwords ──
export const hashPassword = (pw: string) => bcrypt.hash(pw, 10);
export const checkPassword = (pw: string, hash?: string | null) => (hash ? bcrypt.compare(pw, hash) : Promise.resolve(false));
export const passwordSchema = z.string().min(8, 'Password must be at least 8 characters').max(100);

/** Validate a request body with zod; the first problem becomes a readable 400. */
export function parse<T extends z.ZodTypeAny>(schema: T, body: unknown): z.infer<T> {
  const r = schema.safeParse(body ?? {});
  if (!r.success) {
    const issue = r.error.issues[0];
    const field = issue.path.join('.');
    throw badRequest(issue.code === 'custom' || !field ? issue.message : `${field}: ${issue.message}`);
  }
  return r.data;
}

/** Prisma Decimal → number for JSON responses. */
export const num = (v: unknown) => (v == null ? v : Number(v));

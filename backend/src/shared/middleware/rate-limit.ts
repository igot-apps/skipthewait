import type { NextFunction, Request, Response } from 'express';

/** Small in-memory limiter (one API instance). Keyed by IP + route. */
export function rateLimit(max: number, windowMs: number, message = 'Too many attempts. Please wait a few minutes and try again.') {
  const hits = new Map<string, { n: number; reset: number }>();
  return (req: Request, res: Response, next: NextFunction) => {
    const key = `${req.ip}|${req.baseUrl}${req.path}`;
    const now = Date.now();
    const h = hits.get(key);
    if (!h || h.reset < now) hits.set(key, { n: 1, reset: now + windowMs });
    else if (++h.n > max) {
      res.setHeader('Retry-After', Math.ceil((h.reset - now) / 1000));
      return res.status(429).json({ success: false, code: 'RATE_LIMITED', message });
    }
    if (hits.size > 5000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
    return next();
  };
}

import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../utils/errors';

// Error text from the database, network or code internals must never reach users; it is logged instead.
const INTERNAL = /prisma|invocation|\bP\d{4}\b|ECONN|ETIMEDOUT|ENOTFOUND|timed out|unique constraint|foreign key|null constraint|violat|relation "|column "|syntax error|cannot read propert|is not a function|\bundefined\b|\bat .+\(.+:\d+:\d+\)/i;
export const GENERIC_MESSAGE = 'Something went wrong on our side. Please try again; if it keeps happening, contact support.';

export const isInternalMessage = (m: unknown) => typeof m !== 'string' || !m.trim() || m.length > 400 || INTERNAL.test(m);

export function safeErrorResponses(req: Request, res: Response, next: NextFunction) {
  const json = res.json.bind(res);
  res.json = (body: any) => {
    if (body && typeof body === 'object' && body.success === false && isInternalMessage(body.message)) {
      console.error(`[hidden error] ${req.method} ${req.originalUrl} → ${res.statusCode}:`, body.message);
      body = { ...body, message: GENERIC_MESSAGE };
      if (res.statusCode < 500) res.status(500);
    }
    return json(body);
  };
  next();
}

export function finalErrorHandler(err: any, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof AppError) {
    return res.status(err.status).json({ success: false, code: err.code, message: err.message, ...(err.data ? { data: err.data } : {}) });
  }
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ success: false, message: 'The request was not valid. Refresh the page and try again.' });
  if (err?.type === 'entity.too.large') return res.status(413).json({ success: false, message: 'That request is too large.' });
  if (err?.code === 'P2002') return res.status(409).json({ success: false, message: 'That already exists.' });
  if (err?.code === 'P2025') return res.status(404).json({ success: false, message: 'Item not found.' });
  console.error(`[unhandled error] ${req.method} ${req.originalUrl}:`, err?.stack || err);
  const status = Number(err?.status || err?.statusCode) || 500;
  const message = status < 500 && !isInternalMessage(err?.message) ? err.message : GENERIC_MESSAGE;
  return res.status(status).json({ success: false, message });
}

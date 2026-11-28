// Errors with a status and a message that is safe to show to users.
export class AppError extends Error {
  status: number;
  code?: string;
  data?: Record<string, unknown>;
  constructor(status: number, message: string, code?: string, data?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

export const badRequest = (message: string, data?: Record<string, unknown>) => new AppError(400, message, 'BAD_REQUEST', data);
export const unauthorized = (message = 'Please sign in again.', code = 'UNAUTHORIZED') => new AppError(401, message, code);
export const forbidden = (message = 'You do not have access to this.', code = 'FORBIDDEN') => new AppError(403, message, code);
export const notFound = (what = 'Item') => new AppError(404, `${what} not found.`, 'NOT_FOUND');
export const conflict = (message: string, data?: Record<string, unknown>) => new AppError(409, message, 'CONFLICT', data);

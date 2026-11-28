import jwt, { SignOptions } from 'jsonwebtoken';

const secret = (name: string) => {
  const value = process.env[name];
  if (!value && process.env.NODE_ENV === 'production') throw new Error(`${name} must be set in production`);
  return value || `dev-only-${name}`;
};

/** Platform admins and business staff carry different token kinds; neither can be used as the other. */
export type TokenPayload =
  | { kind: 'admin'; adminId: string; role: 'platform_owner' | 'support_agent'; sv: number }
  | { kind: 'staff'; staffId: string; businessId: string; role: 'owner' | 'barber'; sv: number };

const ACCESS_TTL = (process.env.JWT_EXPIRES_IN || '12h') as SignOptions['expiresIn'];

export const signAccessToken = (p: TokenPayload) => jwt.sign(p, secret('JWT_SECRET'), { expiresIn: ACCESS_TTL });
export const signRefreshToken = (p: TokenPayload) => jwt.sign(p, secret('REFRESH_TOKEN_SECRET'), { expiresIn: '30d' });

function verify(token: string, key: string): TokenPayload | null {
  try {
    const decoded = jwt.verify(token, secret(key)) as TokenPayload & { iat?: number; exp?: number };
    if (decoded.kind !== 'admin' && decoded.kind !== 'staff') return null;
    return decoded;
  } catch {
    return null;
  }
}

export const verifyAccessToken = (t: string) => verify(t, 'JWT_SECRET');
export const verifyRefreshToken = (t: string) => verify(t, 'REFRESH_TOKEN_SECRET');

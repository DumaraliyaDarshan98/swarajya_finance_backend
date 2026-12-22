import { createHmac, timingSafeEqual } from 'crypto';

/**
 * HMAC tokens embedded in provider callback / prompt URLs, so a URL cannot be
 * re-pointed at another call attempt even if a provider signature check is bypassed.
 */
export function signToken(secret: string, ...parts: string[]): string {
  return createHmac('sha256', secret).update(parts.join('|')).digest('hex').slice(0, 32);
}

export function verifyToken(secret: string, token: string | undefined | null, ...parts: string[]): boolean {
  if (!token || typeof token !== 'string') return false;
  const expected = signToken(secret, ...parts);
  const a = Buffer.from(expected);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

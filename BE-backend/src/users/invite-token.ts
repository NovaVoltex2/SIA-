import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** Random bytes in a token's secret part: 256 bits, so a plain SHA-256 can't be reversed. */
export const INVITE_SECRET_BYTES = 32;

/**
 * Tokens are `<invite id>.<secret>`: the id finds the invite, then the secret's hash is compared
 * in constant time. The secret is base64url (43 characters for 32 bytes).
 */
const TOKEN_PATTERN = /^([0-9a-f]{24})\.([A-Za-z0-9_-]{43})$/;

/** What is stored instead of the secret. Never store or log the token itself. */
export function hashInviteSecret(secret: string): string {
  return createHash('sha256').update(`sia-invite:${secret}`).digest('hex');
}

/** A new token for this invite, and the hash to store. */
export function generateInviteToken(inviteId: string): { token: string; tokenHash: string } {
  const secret = randomBytes(INVITE_SECRET_BYTES).toString('base64url');
  return { token: `${inviteId}.${secret}`, tokenHash: hashInviteSecret(secret) };
}

/** `{ inviteId, secret }`, or null for anything that isn't shaped like a token. */
export function parseInviteToken(token: string): { inviteId: string; secret: string } | null {
  const match = TOKEN_PATTERN.exec(token);
  return match ? { inviteId: match[1], secret: match[2] } : null;
}

/** Whether `secret` hashes to `storedHash`, compared in constant time. */
export function inviteSecretMatches(secret: string, storedHash: string): boolean {
  const actual = Buffer.from(hashInviteSecret(secret), 'hex');
  const expected = Buffer.from(storedHash, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** When an invite sent at `now` stops working. */
export function inviteExpiry(now: Date, ttlHours: number): Date {
  return new Date(now.getTime() + ttlHours * 60 * 60 * 1000);
}

/** Expired at the exact expiry instant too. */
export function isInviteExpired(invite: { expiresAt: Date }, now = new Date()): boolean {
  return invite.expiresAt.getTime() <= now.getTime();
}

/** The link in the email: the web app's accept page with the token. */
export function inviteLink(webAppUrl: string, token: string): string {
  const url = new URL('invite/accept', webAppUrl.endsWith('/') ? webAppUrl : `${webAppUrl}/`);
  url.searchParams.set('token', token);
  return url.toString();
}

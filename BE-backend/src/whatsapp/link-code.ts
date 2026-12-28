import { createHmac, randomInt } from 'node:crypto';
import { LINK_CODE_LENGTH } from './whatsapp.types.js';

/** A uniformly random 6-digit code, leading zeros kept (`042917`). */
export function generateLinkCode(): string {
  return randomInt(0, 10 ** LINK_CODE_LENGTH)
    .toString()
    .padStart(LINK_CODE_LENGTH, '0');
}

/**
 * What is stored instead of the code. A keyed hash (not a plain SHA-256): with only a million
 * possible codes, a plain hash would be reversed instantly by anyone who reads the collection.
 */
export function hashLinkCode(key: Buffer | string, code: string): string {
  return createHmac('sha256', key).update(`whatsapp-link:${code}`).digest('hex');
}

/** The hashing key, derived from DATA_ENCRYPTION_KEY so no new secret is needed. */
export function linkCodeKey(dataEncryptionKey: string): Buffer {
  return createHmac('sha256', Buffer.from(dataEncryptionKey, 'base64')).update('sia:whatsapp-link-code:v1').digest();
}

/**
 * `LINK 123456` (or `LIER`, French; any case, optional spaces inside the code, optional `#`)
 * → the code. Anything else → null.
 */
export function parseLinkCommand(text: string): string | null {
  const match = /^\s*(?:link|lier)\s*:?\s*#?\s*((?:\d\s*){6})\s*$/i.exec(text);
  if (!match) return null;
  return match[1].replace(/\s/g, '');
}

/** Whether the text looks like an attempt to link, even a malformed one (`LINK 12345`). */
export const looksLikeLinkCommand = (text: string) => /^\s*(?:link|lier)\b/i.test(text);

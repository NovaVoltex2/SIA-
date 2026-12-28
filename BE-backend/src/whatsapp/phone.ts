/**
 * Phone numbers and WhatsApp ids. SIA's students are mostly in Cameroon (+237): 9-digit
 * national numbers, mobiles starting with 6 (MTN, Orange, Nexttel, Camtel) and landlines with 2.
 * Everything is stored as international digits without `+` (`237677123456`): the form WhatsApp
 * uses in JIDs (`237677123456@s.whatsapp.net`) and Cloud API `wa_id`s.
 */

const CAMEROON = '237';

/**
 * Normalises how people write Cameroon numbers (`+237 6 77 12 34 56`, `00237677123456`,
 * `677-12-34-56`, `(+237) 677123456`) and other international numbers (`+33 6 12 34 56 78`)
 * to digits. Returns null for anything that can't be a phone number.
 */
export function normalizePhone(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed || /[^\d\s+().-]/.test(trimmed)) return null;
  let digits = trimmed.replace(/\D/g, '');
  const international = trimmed.replace(/[\s().-]/g, '').startsWith('+');
  if (!international && digits.startsWith('00')) digits = digits.slice(2);
  else if (!international && isCameroonNational(digits)) digits = CAMEROON + digits;
  // Without `+` or `00`, only Cameroon numbers (national, or with 237) are understood.
  else if (!international && !digits.startsWith(CAMEROON)) return null;

  if (digits.startsWith(CAMEROON)) {
    return isCameroonNational(digits.slice(CAMEROON.length)) ? digits : null;
  }
  // E.164: at most 15 digits; no country code starts with 0.
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : null;
}

/** 9 digits, mobile (6…) or fixed (2…). */
function isCameroonNational(digits: string) {
  return /^[62]\d{8}$/.test(digits);
}

/** User servers that carry a phone number (`c.us` is the legacy name). */
const PHONE_SERVERS = new Set(['s.whatsapp.net', 'c.us']);

/** `user[.agent][:device]@server` → its parts, or null if it isn't a JID. */
export function parseJid(jid: string): { user: string; server: string } | null {
  const at = jid.lastIndexOf('@');
  if (at <= 0 || at === jid.length - 1) return null;
  const user = jid.slice(0, at).split(':')[0].split('.')[0];
  const server = jid.slice(at + 1).toLowerCase();
  return user ? { user, server } : null;
}

/** The phone digits of a person's JID, or null for groups, broadcasts, LIDs and bad input. */
export function phoneFromJid(jid: string | undefined | null): string | null {
  if (!jid) return null;
  const parts = parseJid(jid);
  if (!parts || !PHONE_SERVERS.has(parts.server)) return null;
  return normalizePhone(`+${parts.user}`);
}

export const isGroupJid = (jid: string) => jid.toLowerCase().endsWith('@g.us');
/** `status@broadcast` (Status updates) and broadcast lists. */
export const isBroadcastJid = (jid: string) => jid.toLowerCase().endsWith('@broadcast');
export const isNewsletterJid = (jid: string) => jid.toLowerCase().endsWith('@newsletter');

/** Masks a number for logs: `2376•••••456`. */
export function maskPhone(waId: string): string {
  if (waId.startsWith('lid:')) return 'lid:•••';
  return waId.length <= 7 ? '•••' : `${waId.slice(0, 4)}${'•'.repeat(waId.length - 7)}${waId.slice(-3)}`;
}

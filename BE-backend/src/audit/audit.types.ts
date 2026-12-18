/**
 * The audit trail: who did what to which record, when, from where, and whether it worked.
 * Entries are append-only and never carry case content (descriptions, notes, messages),
 * credentials or tokens: ids, statuses and small labels only.
 */

/** `denied`: 401/403. `not_found`: 404 on an audited route (also how hidden records answer). */
export const AUDIT_OUTCOMES = ['success', 'denied', 'not_found', 'failure'] as const;
export type AuditOutcome = (typeof AUDIT_OUTCOMES)[number];

/**
 * How long entries should be kept, for the retention job when one is agreed on. Nothing deletes
 * audit entries today: there is no TTL index, on purpose. The period is a policy decision for the
 * institution (data protection officer), not a code default; change this and add the job together.
 */
export const AUDIT_RETENTION_DAYS: number | null = null;

/** Small, non-sensitive facts about an entry: statuses, ids, field names, counts. */
export type AuditMetaValue = string | number | boolean | null | string[];
export type AuditMeta = Record<string, AuditMetaValue>;

/** Where the action came from, filled in from the HTTP request when there is one. */
export interface AuditRequestContext {
  ip?: string;
  userAgent?: string;
  requestId?: string;
}

/** What callers pass to `AuditService.record()`. */
export interface AuditInput {
  /** Dotted, past tense: `request.viewed`, `referral.accepted`, `auth.sign_in_failed`. */
  action: string;
  /** Defaults to `success`. */
  outcome?: AuditOutcome;
  /** A user id, `system`, or null for an anonymous caller. Defaults to the signed-in user. */
  actorId?: string | null;
  /** Defaults to the signed-in user's roles, or the actor's account. */
  actorRoles?: string[];
  /** `assistance_request`, `referral`, `user`, `provider`, `category`, `session`... */
  resourceType?: string;
  resourceId?: string;
  /** The case (request ref, `SIA-YYYY-NNNNNN`) an entry belongs to, so a case's trail is one query. */
  caseRef?: string;
  meta?: AuditMeta;
  /** Overrides what the current request provides. */
  context?: AuditRequestContext;
  at?: Date;
}

/** A stored entry, as the query API returns it. */
export interface AuditLog {
  id: string;
  at: Date;
  action: string;
  outcome: AuditOutcome;
  actorId: string | null;
  actorRoles: string[];
  resourceType?: string;
  resourceId?: string;
  caseRef?: string;
  ip?: string;
  userAgent?: string;
  requestId?: string;
  meta?: AuditMeta;
}

/**
 * Keys that never go into `meta`, whatever their value: free text and secrets.
 * Matched case-insensitively against each key (and as a substring for the secret-like ones).
 */
const FORBIDDEN_META_KEYS = new Set([
  'description',
  'title',
  'note',
  'notes',
  'body',
  'message',
  'messages',
  'question',
  'summary',
  'text',
  'content',
  'email',
  'phone',
  'name',
  'displayname',
  'matricule',
]);
const SECRET_LIKE = /pass|token|secret|authorization|cookie|otp|apikey|hash/i;

const MAX_META_KEYS = 20;
const MAX_META_STRING = 100;
const MAX_META_ARRAY = 20;

/**
 * Keeps only small scalar facts: forbidden or secret-like keys, objects, long strings
 * (likely free text) and oversized arrays are dropped, never truncated into the log.
 */
export function sanitizeMeta(meta: Record<string, unknown> | undefined): AuditMeta | undefined {
  if (!meta) return undefined;
  const clean: AuditMeta = {};
  let count = 0;
  for (const [key, value] of Object.entries(meta)) {
    if (count >= MAX_META_KEYS) break;
    if (FORBIDDEN_META_KEYS.has(key.toLowerCase()) || SECRET_LIKE.test(key)) continue;
    const kept = cleanValue(value);
    if (kept === undefined) continue;
    clean[key] = kept;
    count++;
  }
  return count > 0 ? clean : undefined;
}

function cleanValue(value: unknown): AuditMetaValue | undefined {
  if (value === null) return null;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string') return value.length <= MAX_META_STRING ? value : undefined;
  if (Array.isArray(value)) {
    if (value.length > MAX_META_ARRAY) return undefined;
    return value.every((item) => typeof item === 'string' && item.length <= MAX_META_STRING)
      ? [...(value as string[])]
      : undefined;
  }
  return undefined;
}

/** The names of the fields a change touched (values stay out of the log). */
export function changedFields(body: unknown): string[] {
  return body && typeof body === 'object' && !Array.isArray(body) ? Object.keys(body).sort() : [];
}

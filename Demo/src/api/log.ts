import { useSyncExternalStore } from 'react';

/** One call as the API log shows it. Bodies are redacted before they get here. */
export interface LogEntry {
  id: number;
  /** Key in ENDPOINTS, or `storage` for uploads straight to the file bucket. */
  endpoint: string;
  method: string;
  url: string;
  startedAt: number;
  durationMs?: number;
  /** Undefined while running; 0 when no response arrived. */
  status?: number;
  streaming?: boolean;
  requestId?: string;
  request?: unknown;
  response?: unknown;
}

const MAX_ENTRIES = 200;
let entries: LogEntry[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

function publish(next: LogEntry[]) {
  entries = next;
  listeners.forEach((listener) => listener());
}

export function startEntry(entry: Omit<LogEntry, 'id' | 'startedAt'>): number {
  const id = nextId++;
  publish([{ ...entry, id, startedAt: Date.now() }, ...entries].slice(0, MAX_ENTRIES));
  return id;
}

export function updateEntry(id: number, changes: Partial<LogEntry>) {
  publish(entries.map((entry) => (entry.id === id ? { ...entry, ...changes } : entry)));
}

export const clearLog = () => publish([]);

export function useLog() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => entries,
  );
}

const SECRET_KEYS = /^(password|currentPassword|newPassword|accessToken|refreshToken|token|code|recoveryCode|recoveryCodes|instructions|apiKey|secret|uri|image)$/;

/** Passwords, tokens, keys, pairing codes and one-time codes never reach the log; signed links lose their signature. */
export function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (typeof value === 'string') return /[?&]X-Amz-/i.test(value) ? `${value.split('?')[0]}?[signature hidden]` : value;
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, SECRET_KEYS.test(key) && item ? '[hidden]' : redact(item)]),
    );
  }
  return value;
}

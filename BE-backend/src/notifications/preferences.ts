import type {
  Channel,
  NotificationPrefs,
  Priority,
  QuietHours,
  TemplateKey,
} from './notification.types.js';

/** The channels for this event: the event's own choice, else the defaults; in-app always first. */
export function channelsFor(prefs: NotificationPrefs, key: TemplateKey): Channel[] {
  const chosen = prefs.events[key] ?? prefs.defaultChannels;
  return ['in_app', ...new Set(chosen.filter((channel) => channel !== 'in_app'))];
}

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

/** Minutes since local midnight in `timeZone`. */
function localMinutes(now: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return get('hour') * 60 + get('minute');
}

/** When the current quiet period ends, or null when `now` is outside quiet hours. */
export function quietHoursEnd(quiet: QuietHours, now: Date): Date | null {
  const start = toMinutes(quiet.start);
  const end = toMinutes(quiet.end);
  if (start === end) return null;
  const current = localMinutes(now, quiet.timeZone);
  const inside = start < end ? current >= start && current < end : current >= start || current < end;
  if (!inside) return null;
  const minutesLeft = (end - current + 1440) % 1440;
  const at = new Date(now.getTime() + minutesLeft * 60_000);
  at.setUTCSeconds(0, 0);
  return at;
}

/**
 * When email/SMS/WhatsApp may go out: undefined for now, or the end of the user's quiet hours.
 * Critical notifications (emergencies) ignore quiet hours. In-app is never held back.
 */
export function deliverAfter(
  prefs: NotificationPrefs,
  priority: Priority,
  now = new Date(),
): Date | undefined {
  if (priority === 'critical' || !prefs.quietHours) return undefined;
  return quietHoursEnd(prefs.quietHours, now) ?? undefined;
}

import type { Language, Notification, NotificationPrefs } from './notification.types.js';
import { render } from './templates.js';

/** An inbox entry, rendered in the user's language. */
export function toNotificationView(notification: Notification, language: Language) {
  const { title, body } = render(notification.templateKey, language, notification.data);
  return {
    id: notification.id,
    type: notification.templateKey,
    ref: notification.data.ref || null,
    title,
    body,
    priority: notification.priority,
    read: !!notification.readAt,
    readAt: notification.readAt ?? null,
    createdAt: notification.createdAt,
  };
}

export function toPrefsView(prefs: NotificationPrefs) {
  return {
    language: prefs.language,
    defaultChannels: prefs.defaultChannels,
    events: prefs.events,
    quietHours: prefs.quietHours ?? null,
    phone: prefs.phone ?? null,
  };
}

import { defaultPrefs, priorityFromUrgency, type NotificationPrefs } from './notification.types.js';
import { channelsFor, deliverAfter, quietHoursEnd } from './preferences.js';

const douala = (start: string, end: string) => ({ start, end, timeZone: 'Africa/Douala' });
/** Douala is UTC+1 all year. */
const at = (localHHMM: string) => new Date(`2026-12-18T${localHHMM}:00+01:00`);

describe('notification preferences', () => {
  it('default to in-app and email', () => {
    expect(channelsFor(defaultPrefs('u1'), 'referral.accepted')).toEqual(['in_app', 'email']);
  });

  it('use the per-event choice over the defaults, and always keep in-app', () => {
    const prefs: NotificationPrefs = {
      ...defaultPrefs('u1'),
      defaultChannels: ['email'],
      events: { 'message.new': ['sms', 'sms'], 'referral.sent': [] },
    };
    expect(channelsFor(prefs, 'message.new')).toEqual(['in_app', 'sms']);
    expect(channelsFor(prefs, 'referral.sent')).toEqual(['in_app']);
    expect(channelsFor(prefs, 'request.resolved')).toEqual(['in_app', 'email']);
  });

  it('map urgency to priority', () => {
    expect(['low', 'medium', 'high', 'critical', undefined].map(priorityFromUrgency)).toEqual([
      'low',
      'normal',
      'high',
      'critical',
      'normal',
    ]);
  });

  describe('quiet hours', () => {
    it('hold until the end of a period that wraps midnight', () => {
      const quiet = douala('22:00', '07:00');
      // 23:30 → 07:00 the next morning.
      expect(quietHoursEnd(quiet, at('23:30'))).toEqual(new Date('2026-12-19T07:00:00+01:00'));
      expect(quietHoursEnd(quiet, at('06:15'))).toEqual(at('07:00'));
      expect(quietHoursEnd(quiet, at('07:00'))).toBeNull();
      expect(quietHoursEnd(quiet, at('12:00'))).toBeNull();
      expect(quietHoursEnd(quiet, at('22:00'))).not.toBeNull();
    });

    it('work within one day, in the user’s time zone', () => {
      const quiet = douala('13:00', '14:00');
      expect(quietHoursEnd(quiet, at('13:20'))).toEqual(at('14:00'));
      expect(quietHoursEnd(quiet, at('12:59'))).toBeNull();
      // 13:20 in Douala is 12:20 UTC: inside for Douala, outside for a UTC user.
      expect(quietHoursEnd({ ...quiet, timeZone: 'UTC' }, at('13:20'))).toBeNull();
    });

    it('are skipped for critical notifications', () => {
      const prefs = { ...defaultPrefs('u1'), quietHours: douala('00:00', '23:59') };
      expect(deliverAfter(prefs, 'high', at('10:00'))).toEqual(at('23:59'));
      expect(deliverAfter(prefs, 'critical', at('10:00'))).toBeUndefined();
      expect(deliverAfter(defaultPrefs('u1'), 'low', at('10:00'))).toBeUndefined();
    });
  });
});

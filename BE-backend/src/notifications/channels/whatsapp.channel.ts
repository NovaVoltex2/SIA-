import { Injectable } from '@nestjs/common';
import type { Notification } from '../notification.types.js';
import type { DeliveryOutcome, NotificationChannel, Recipient } from './channel.types.js';

/**
 * WhatsApp notifications: a stub until the WuzAPI integration (Phase 4 step 3) provides a
 * `WhatsAppChannel` sender. Rows for this channel end `skipped` meanwhile.
 */
@Injectable()
export class WhatsAppChannel implements NotificationChannel {
  readonly channel = 'whatsapp' as const;

  async deliver(_notification: Notification, _to: Recipient): Promise<DeliveryOutcome> {
    return { status: 'skipped', reason: 'whatsapp not available yet' };
  }
}

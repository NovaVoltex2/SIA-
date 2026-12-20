import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { Env } from '../config/env.schema.js';
import { UsersRepository } from '../users/users.repository.js';
import { generateLinkCode, hashLinkCode, linkCodeKey } from './link-code.js';
import { LinkCodesRepository } from './link-codes.repository.js';
import {
  LINK_CODE_TTL_MS,
  LINK_FAILURE_WINDOW_MS,
  MAX_LINK_FAILURES,
  WhatsAppEvents,
  type WhatsAppLinkEventPayload,
} from './whatsapp.types.js';

export type LinkResult =
  | { outcome: 'linked'; userId: string }
  | { outcome: 'invalid_code' }
  | { outcome: 'rate_limited' };

/**
 * Linking a WhatsApp number to a web account (plan §6: WhatsApp users are linked by OTP). The
 * signed-in student asks for a code in the web app, then sends `LINK <code>` from WhatsApp:
 * possession of both the account and the number is proven. Codes are hashed, single-use and
 * expire after 10 minutes; a number gets 5 wrong codes per hour.
 */
@Injectable()
export class WhatsAppLinkService {
  private readonly key: Buffer;

  constructor(
    config: ConfigService<Env, true>,
    private readonly codes: LinkCodesRepository,
    private readonly users: UsersRepository,
    private readonly events: EventEmitter2,
  ) {
    this.key = linkCodeKey(config.get('DATA_ENCRYPTION_KEY', { infer: true }));
  }

  /** A fresh code for this student; earlier codes stop working. */
  async issueCode(userId: string): Promise<{ code: string; expiresAt: Date }> {
    const expiresAt = new Date(Date.now() + LINK_CODE_TTL_MS);
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = generateLinkCode();
      if (await this.codes.replace(userId, hashLinkCode(this.key, code), expiresAt)) {
        this.emit(WhatsAppEvents.linkCodeIssued, { userId });
        return { code, expiresAt };
      }
    }
    throw new Error('Could not draw a unique link code');
  }

  /** Spends `code` for the number `waId`. */
  async link(waId: string, code: string): Promise<LinkResult> {
    if ((await this.codes.countFailures(waId)) >= MAX_LINK_FAILURES) {
      this.emit(WhatsAppEvents.linkFailed, { reason: 'rate_limited' });
      return { outcome: 'rate_limited' };
    }
    const userId = await this.codes.consume(hashLinkCode(this.key, code));
    const user = userId ? await this.users.linkWhatsappWaId(userId, waId) : null;
    if (!user || user.status !== 'active') {
      await this.codes.recordFailure(waId, new Date(Date.now() + LINK_FAILURE_WINDOW_MS));
      this.emit(WhatsAppEvents.linkFailed, { reason: 'invalid_code' });
      return { outcome: 'invalid_code' };
    }
    this.emit(WhatsAppEvents.numberLinked, { userId: user.id });
    return { outcome: 'linked', userId: user.id };
  }

  /** Whether the student has a number linked (never which one). */
  async isLinked(userId: string): Promise<boolean> {
    return (await this.users.findWhatsappWaId(userId)) !== null;
  }

  /**
   * Removes the student's number: SIA stops answering it as them and WhatsApp notifications
   * become `skipped`. Their conversations, requests and messages stay. Idempotent; the event
   * (audited) is emitted only when a number was removed.
   */
  async unlink(userId: string): Promise<boolean> {
    const removed = await this.users.unlinkWhatsappWaId(userId);
    if (removed) this.emit(WhatsAppEvents.numberUnlinked, { userId });
    return removed;
  }

  private emit(name: string, payload: WhatsAppLinkEventPayload) {
    try {
      this.events.emit(name, payload);
    } catch {
      // A failing listener (audit) must not undo the link.
    }
  }
}

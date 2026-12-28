import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Locks } from '@nestjs/locks';
import { Cron, CronExpression } from '@nestjs/schedule';
import { WhatsAppChannel } from './whatsapp.channel.js';
import {
  WhatsAppEvents,
  type WhatsAppSessionLostPayload,
  type WhatsAppSessionRestoredPayload,
} from './whatsapp.types.js';

export const WHATSAPP_SESSION_LOCK = 'whatsapp:session-check';

/**
 * Checks every minute that SIA's number is still paired (plan §5.1 step 5). When it isn't (or
 * the gateway doesn't answer), logs an error and emits `whatsapp.session_lost` once per outage,
 * for notifications to alert the admins; recovery is logged and emits `whatsapp.session_restored`. Runs in the worker, on one
 * instance at a time (`Locks.acquire()`, not `@OnOneInstance()`: with the Observe instrument and
 * no Observe keys, decorated jobs are called on a proxy `@nestjs/locks` didn't register and
 * throw). Skipped when the channel is disabled.
 */
@Injectable()
export class WhatsAppSessionMonitor {
  private readonly logger = new Logger('WhatsApp');
  private lost = false;

  constructor(
    private readonly channel: WhatsAppChannel,
    private readonly events: EventEmitter2,
    private readonly locks: Locks,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async check(): Promise<void> {
    if (!this.channel.enabled) return;
    const lock = await this.locks.acquire(WHATSAPP_SESSION_LOCK, { ttl: '2m' });
    if (!lock) return; // another instance is on it
    try {
      await this.checkSession();
    } catch (error) {
      this.logger.error('WhatsApp session check failed', error as Error);
    } finally {
      await lock.release().catch(() => undefined);
    }
  }

  private async checkSession(): Promise<void> {
    let status: { connected: boolean; loggedIn: boolean; reachable: boolean };
    try {
      status = { ...(await this.channel.sessionStatus()), reachable: true };
    } catch (error) {
      this.logger.error('WhatsApp gateway unreachable', {
        error: error instanceof Error ? error.message : String(error),
      });
      status = { connected: false, loggedIn: false, reachable: false };
    }

    if (status.loggedIn) {
      if (this.lost) {
        this.logger.log('WhatsApp session restored');
        this.lost = false;
        this.emit(WhatsAppEvents.sessionRestored, { at: new Date() } satisfies WhatsAppSessionRestoredPayload);
      }
      return;
    }
    if (this.lost) return;
    this.lost = true;
    this.logger.error(
      status.reachable
        ? 'WhatsApp session lost: the number must be paired again by QR (docs/INFRASTRUCTURE_PLAN.md)'
        : 'WhatsApp session unknown: the gateway is unreachable',
    );
    this.emit(WhatsAppEvents.sessionLost, { ...status, at: new Date() } satisfies WhatsAppSessionLostPayload);
  }

  private emit(name: string, payload: WhatsAppSessionLostPayload | WhatsAppSessionRestoredPayload) {
    try {
      this.events.emit(name, payload);
    } catch (error) {
      this.logger.error(`Listener for ${name} failed`, error as Error);
    }
  }
}

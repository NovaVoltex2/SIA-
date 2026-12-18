import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { OnOneInstance, WithoutOverlapping } from '@nestjs/locks';
import { Cron, CronExpression } from '@nestjs/schedule';
import { WhatsAppChannel } from './whatsapp.channel.js';
import { WhatsAppEvents, type WhatsAppSessionLostPayload } from './whatsapp.types.js';

/**
 * Checks every minute that SIA's number is still paired (plan §5.1 step 5). When it isn't (or
 * the gateway doesn't answer), logs an error and emits `whatsapp.session_lost` once per outage,
 * for notifications to alert the admins; recovery is logged. Runs in the worker, on one
 * instance. Skipped when the channel is disabled.
 */
@Injectable()
export class WhatsAppSessionMonitor {
  private readonly logger = new Logger('WhatsApp');
  private lost = false;

  constructor(
    private readonly channel: WhatsAppChannel,
    private readonly events: EventEmitter2,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  @OnOneInstance({ key: 'whatsapp:session-check' })
  @WithoutOverlapping()
  async check(): Promise<void> {
    if (!this.channel.enabled) return;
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
      if (this.lost) this.logger.log('WhatsApp session restored');
      this.lost = false;
      return;
    }
    if (this.lost) return;
    this.lost = true;
    this.logger.error(
      status.reachable
        ? 'WhatsApp session lost: the number must be paired again by QR (docs/INFRASTRUCTURE_PLAN.md)'
        : 'WhatsApp session unknown: the gateway is unreachable',
    );
    const payload: WhatsAppSessionLostPayload = { ...status, at: new Date() };
    try {
      this.events.emit(WhatsAppEvents.sessionLost, payload);
    } catch (error) {
      this.logger.error('Listener for whatsapp.session_lost failed', error as Error);
    }
  }
}

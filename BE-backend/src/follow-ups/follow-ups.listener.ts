import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  ResponseEvents,
  type ResponseEventPayload,
  type StatusChangedPayload,
} from '../response/response.events.js';
import { FollowUpsService } from './follow-ups.service.js';

/**
 * SIA Response events → automatic follow-ups (scheduled, or cancelled when the case moves on).
 * Runs wherever the events are emitted (API and worker). A failure is logged and never fails
 * the action that emitted the event; the executor re-checks every follow-up before sending.
 */
@Injectable()
export class FollowUpsListener {
  private readonly logger = new Logger(FollowUpsListener.name);

  constructor(private readonly followUps: FollowUpsService) {}

  @OnEvent(ResponseEvents.referralConsentNeeded)
  consentNeeded(event: ResponseEventPayload) {
    return this.run('referral.consent_needed', () => this.followUps.onConsentNeeded(event));
  }

  @OnEvent(ResponseEvents.referralStatusChanged)
  referralMoved(event: StatusChangedPayload) {
    return this.run('referral.status_changed', () => this.followUps.onReferralStatusChanged(event));
  }

  @OnEvent(ResponseEvents.requestStatusChanged)
  requestMoved(event: StatusChangedPayload) {
    return this.run('request.status_changed', () => this.followUps.onRequestStatusChanged(event));
  }

  private async run(name: string, work: () => Promise<void>) {
    try {
      await work();
    } catch (error) {
      this.logger.error(`Follow-ups for ${name} failed: ${(error as Error).message}`);
    }
  }
}

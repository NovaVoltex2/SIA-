import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { ResponseEvents, type ResponseEventPayload } from '../response/response.events.js';
import { UsersRepository } from '../users/users.repository.js';
import { priorityFromUrgency, type Priority, type TemplateKey } from './notification.types.js';
import { NotificationsService } from './notifications.service.js';

/**
 * SIA Response events → notifications. Events carry ids only; the recipients come from the
 * payload (student) or from accounts (a provider's staff, the rights officers). Nobody is
 * notified of their own action. A failure here is logged and never fails the request that
 * emitted the event.
 */
@Injectable()
export class NotificationsListener {
  private readonly logger = new Logger(NotificationsListener.name);

  constructor(
    private readonly notifications: NotificationsService,
    private readonly users: UsersRepository,
  ) {}

  @OnEvent(ResponseEvents.referralConsentNeeded)
  consentNeeded(event: ResponseEventPayload) {
    return this.toStudent(event, 'referral.consent_needed');
  }

  @OnEvent(ResponseEvents.referralSent)
  referralSent(event: ResponseEventPayload) {
    return this.run(event, 'referral.sent', () => this.providerStaff(event));
  }

  @OnEvent(ResponseEvents.referralAccepted)
  accepted(event: ResponseEventPayload) {
    return this.toStudent(event, 'referral.accepted');
  }

  @OnEvent(ResponseEvents.referralInfoRequested)
  infoRequested(event: ResponseEventPayload) {
    return this.toStudent(event, 'referral.info_requested');
  }

  @OnEvent(ResponseEvents.referralDeclined)
  declined(event: ResponseEventPayload) {
    return this.toStudent(event, 'referral.declined');
  }

  @OnEvent(ResponseEvents.referralRedirected)
  redirected(event: ResponseEventPayload) {
    return this.toStudent(event, 'referral.redirected');
  }

  @OnEvent(ResponseEvents.requestResolved)
  resolved(event: ResponseEventPayload) {
    return this.toStudent(event, 'request.resolved');
  }

  /** Emergencies go to every active rights officer, at critical priority (skips quiet hours). */
  @OnEvent(ResponseEvents.requestEscalated)
  escalated(event: ResponseEventPayload) {
    return this.run(event, 'request.escalated', () => this.users.findActiveIds({ role: 'rights_officer' }), 'critical');
  }

  /** The other side of the thread: the provider's staff when the student wrote, else the student. */
  @OnEvent(ResponseEvents.messageCreated)
  message(event: ResponseEventPayload) {
    return this.run(event, 'message.new', async () =>
      event.actorId === event.studentId ? this.providerStaff(event) : [event.studentId],
    );
  }

  private toStudent(event: ResponseEventPayload, key: TemplateKey) {
    return this.run(event, key, async () => [event.studentId]);
  }

  private async providerStaff(event: ResponseEventPayload) {
    return event.providerId ? this.users.findActiveIds({ providerId: event.providerId }) : [];
  }

  private async run(
    event: ResponseEventPayload,
    key: TemplateKey,
    recipients: () => Promise<string[]>,
    priority: Priority = priorityFromUrgency(event.urgency),
  ) {
    try {
      const ids = (await recipients()).filter((id) => id !== event.actorId);
      await this.notifications.dispatch(ids, key, { ref: event.ref }, priority);
    } catch (error) {
      this.logger.error(`Notifying ${key} for ${event.ref} failed: ${(error as Error).message}`);
    }
  }
}

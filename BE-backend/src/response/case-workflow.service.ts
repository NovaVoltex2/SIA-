import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { isListed, type Provider } from '../network/network.types.js';
import { ProvidersRepository } from '../network/providers.repository.js';
import { CaseRecordsRepository } from './case-records.repository.js';
import { ReferralsRepository } from './referrals.repository.js';
import { RequestsRepository, type TransitionChanges } from './requests.repository.js';
import {
  ResponseEvents,
  type ResponseEventPayload,
  type StatusChangedPayload,
} from './response.events.js';
import {
  canMoveReferral,
  canMoveRequest,
  CONSENT_TEXT_VERSION,
  isActiveReferral,
  type AssistanceRequest,
  type ConsentScope,
  type Referral,
  type ReferralStatus,
  type RequestStatus,
} from './response.types.js';

type EventName = (typeof ResponseEvents)[keyof typeof ResponseEvents];

/**
 * Every status change of requests and referrals goes through here: the move is checked against
 * the state machine, written conditionally (concurrent moves get a 409), recorded in the history
 * and announced as an event. Callers check permissions first.
 */
@Injectable()
export class CaseWorkflow {
  constructor(
    private readonly requests: RequestsRepository,
    private readonly referrals: ReferralsRepository,
    private readonly records: CaseRecordsRepository,
    private readonly providers: ProvidersRepository,
    private readonly events: EventEmitter2,
  ) {}

  async moveRequest(
    request: AssistanceRequest,
    to: RequestStatus,
    actorId: string,
    note?: string,
    changes?: TransitionChanges,
  ): Promise<AssistanceRequest> {
    if (!canMoveRequest(request.status, to)) {
      throw new ConflictException(`A ${label(request.status)} request cannot become ${label(to)}`);
    }
    const moved = await this.requests.transition(
      request.id,
      request.status,
      { status: to, by: actorId, at: new Date(), ...(note && { note }) },
      changes,
    );
    if (!moved) throw new ConflictException('The request changed meanwhile; reload and try again');
    this.emitStatus(ResponseEvents.requestStatusChanged, {
      id: request.id,
      requestId: request.id,
      ref: request.ref,
      from: request.status,
      to,
      actorId,
    });
    return moved;
  }

  async moveReferral(
    referral: Referral,
    to: ReferralStatus,
    actorId: string,
    note?: string,
    set?: { consentId?: string; sentAt?: Date },
  ): Promise<Referral> {
    if (!canMoveReferral(referral.status, to)) {
      throw new ConflictException(`A ${label(referral.status)} referral cannot become ${label(to)}`);
    }
    const moved = await this.referrals.transition(
      referral.id,
      referral.status,
      { status: to, by: actorId, at: new Date(), ...(note && { note }) },
      set,
    );
    if (!moved) throw new ConflictException('The referral changed meanwhile; reload and try again');
    this.emitStatus(ResponseEvents.referralStatusChanged, {
      id: referral.id,
      requestId: referral.requestId,
      from: referral.status,
      to,
      actorId,
    });
    return moved;
  }

  /** A provider that can take new referrals: verified, active, not archived, accepting. */
  async assertReferable(providerId: string): Promise<Provider> {
    const provider = await this.providers.findById(providerId);
    if (!provider || !isListed(provider)) {
      throw new BadRequestException('providerId does not name a verified provider');
    }
    if (!provider.acceptingReferrals) {
      throw new BadRequestException(`${provider.name} is not taking new referrals at the moment`);
    }
    return provider;
  }

  /** Proposes a referral; nothing is shared until the student consents. */
  async proposeReferral(
    request: AssistanceRequest,
    providerId: string,
    actorId: string,
    options: { fromProviderId?: string; note?: string } = {},
  ): Promise<Referral> {
    await this.assertReferable(providerId);
    const referral = await this.referrals.create({
      requestId: request.id,
      studentId: request.studentId,
      toProviderId: providerId,
      ...(options.fromProviderId && { fromProviderId: options.fromProviderId }),
      history: [
        {
          status: 'pending_consent',
          by: actorId,
          at: new Date(),
          ...(options.note && { note: options.note }),
        },
      ],
    });
    this.emit(ResponseEvents.referralConsentNeeded, request, actorId, referral);
    return referral;
  }

  /** The student's consent: recorded, then the referral goes out and the request is `referred`. */
  async grantConsent(
    request: AssistanceRequest,
    referral: Referral,
    scopes: ConsentScope[],
    channel: 'web' | 'whatsapp' = 'web',
  ): Promise<{ request: AssistanceRequest; referral: Referral }> {
    if (referral.status !== 'pending_consent') {
      throw new ConflictException('This referral is not waiting for consent');
    }
    if (!scopes.includes('share_summary')) {
      throw new BadRequestException('Consent must include share_summary for the referral to be sent');
    }
    // The provider may have stopped taking referrals since it was proposed.
    await this.assertReferable(referral.toProviderId);

    const consent = await this.records.createConsent({
      studentId: request.studentId,
      requestId: request.id,
      referralId: referral.id,
      providerId: referral.toProviderId,
      scopes,
      channel,
      textVersion: CONSENT_TEXT_VERSION,
    });
    const sent = await this.moveReferral(referral, 'sent', request.studentId, undefined, {
      consentId: consent.id,
      sentAt: new Date(),
    });
    const moved =
      request.status === 'referred'
        ? request
        : await this.moveRequest(request, 'referred', request.studentId);
    this.emit(ResponseEvents.consentGranted, moved, request.studentId, sent, { consentId: consent.id });
    this.emit(ResponseEvents.referralSent, moved, request.studentId, sent);
    return { request: moved, referral: sent };
  }

  /**
   * Ends the active referral (declined, redirected or cancelled) and puts the request back in
   * triage, unless it's ending for good (withdrawn or closed), which the caller handles.
   */
  async endReferral(
    request: AssistanceRequest,
    referral: Referral,
    to: 'declined' | 'redirected' | 'cancelled',
    actorId: string,
    note?: string,
  ): Promise<{ request: AssistanceRequest; referral: Referral }> {
    const ended = await this.moveReferral(referral, to, actorId, note);
    let current = request;
    if (request.status === 'referred' || request.status === 'in_progress') {
      current = await this.moveRequest(request, 'triaged', actorId, `Referral ${to}`, {
        unset: ['assignedProviderId'],
      });
    }
    const event = {
      declined: ResponseEvents.referralDeclined,
      redirected: ResponseEvents.referralRedirected,
      cancelled: ResponseEvents.referralCancelled,
    }[to];
    this.emit(event, current, actorId, ended);
    return { request: current, referral: ended };
  }

  /** Withdrawn or closed: the active referral ends (closed if accepted, else cancelled). */
  async finish(
    request: AssistanceRequest,
    to: 'withdrawn' | 'closed',
    actorId: string,
    note?: string,
  ): Promise<AssistanceRequest> {
    const active = await this.referrals.findActive(request.id);
    const finished = await this.moveRequest(request, to, actorId, note, {
      set: { closedAt: new Date() },
    });
    if (active && isActiveReferral(active.status)) {
      const end = active.status === 'accepted' && to === 'closed' ? 'closed' : 'cancelled';
      await this.moveReferral(active, end, actorId, `Request ${to}`);
    }
    if (to === 'withdrawn') await this.records.revokeConsentsForRequest(request.id);
    this.emit(
      to === 'withdrawn' ? ResponseEvents.requestWithdrawn : ResponseEvents.requestClosed,
      finished,
      actorId,
    );
    return finished;
  }

  emit(
    name: EventName,
    request: AssistanceRequest,
    actorId: string,
    referral?: Referral,
    extra?: Pick<ResponseEventPayload, 'consentId' | 'noteId' | 'changed'>,
  ) {
    const payload: ResponseEventPayload = {
      requestId: request.id,
      ref: request.ref,
      studentId: request.studentId,
      urgency: request.urgency,
      actorId,
      ...(referral && { referralId: referral.id, providerId: referral.toProviderId }),
      ...extra,
    };
    this.events.emit(name, payload);
  }

  private emitStatus(name: EventName, payload: StatusChangedPayload) {
    this.events.emit(name, payload);
  }
}

const label = (status: string) => status.replace(/_/g, ' ');

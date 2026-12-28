import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AuthenticationContext } from '@nestjs/authentication';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { Env } from '../config/env.schema.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { ReferralsRepository } from '../response/referrals.repository.js';
import { RequestsRepository } from '../response/requests.repository.js';
import type { ResponseEventPayload, StatusChangedPayload } from '../response/response.events.js';
import {
  isActiveReferral,
  providerCanSee,
  REQUEST_TRANSITIONS,
  type AssistanceRequest,
  type Referral,
  type ReferralStatus,
  type RequestStatus,
} from '../response/response.types.js';
import { UsersRepository } from '../users/users.repository.js';
import {
  afterFailure,
  dueAtFor,
  followUpDelays,
  isFinished,
  recheck,
  statusSince,
  type AutomaticType,
  type FollowUpDelays,
} from './follow-up.rules.js';
import {
  CLAIM_LEASE_MS,
  FollowUpEvents,
  MAX_CUSTOM_DUE_DAYS,
  TYPE_AUDIENCE,
  templateFor,
  type FollowUp,
  type FollowUpEventPayload,
  type FollowUpOutcome,
} from './follow-up.types.js';
import { FollowUpsRepository } from './follow-ups.repository.js';
import type { CreateFollowUpInput } from './follow-ups.schemas.js';
import { portalFollowUpView, triageFollowUpView } from './follow-ups.views.js';

type EventName = (typeof FollowUpEvents)[keyof typeof FollowUpEvents];

/** What the executor did in one run. */
export interface RunResult {
  done: number;
  cancelled: number;
  retried: number;
  failed: number;
}

/** Hidden from provider staff: the escalation about them, and the pre-consent reminder. */
const HIDDEN_FROM_PORTAL = new Set(['referral_sla', 'consent_reminder']);

/**
 * Follow-ups: scheduling (automatic, staff, assistant), eager cancellation when a case moves on,
 * and the executor the worker runs every minute. Other modules schedule through this service,
 * never through the collection.
 */
@Injectable()
export class FollowUpsService {
  private readonly logger = new Logger(FollowUpsService.name);
  private readonly delays: FollowUpDelays;

  constructor(
    private readonly followUps: FollowUpsRepository,
    private readonly requests: RequestsRepository,
    private readonly referrals: ReferralsRepository,
    private readonly users: UsersRepository,
    private readonly notifications: NotificationsService,
    private readonly events: EventEmitter2,
    private readonly context: AuthenticationContext,
    config: ConfigService<Env, true>,
  ) {
    this.delays = followUpDelays({
      FOLLOW_UP_CONSENT_REMINDER_HOURS: config.get('FOLLOW_UP_CONSENT_REMINDER_HOURS', { infer: true }),
      FOLLOW_UP_PROVIDER_REMINDER_HOURS: config.get('FOLLOW_UP_PROVIDER_REMINDER_HOURS', { infer: true }),
      FOLLOW_UP_REFERRAL_SLA_HOURS: config.get('FOLLOW_UP_REFERRAL_SLA_HOURS', { infer: true }),
      FOLLOW_UP_INFO_REMINDER_HOURS: config.get('FOLLOW_UP_INFO_REMINDER_HOURS', { infer: true }),
      FOLLOW_UP_STALE_CASE_DAYS: config.get('FOLLOW_UP_STALE_CASE_DAYS', { infer: true }),
      FOLLOW_UP_RESOLVED_CHECKIN_DAYS: config.get('FOLLOW_UP_RESOLVED_CHECKIN_DAYS', { infer: true }),
      FOLLOW_UP_AGENT_CHECKIN_DAYS: config.get('FOLLOW_UP_AGENT_CHECKIN_DAYS', { infer: true }),
    });
  }

  // ── Automatic scheduling (from the Response events) ─────────────────────────

  /** A referral was proposed: remind the student if consent is still pending later. */
  async onConsentNeeded(event: ResponseEventPayload) {
    if (!event.referralId) return;
    const referral = await this.referrals.findById(event.referralId);
    if (!referral || referral.status !== 'pending_consent') return;
    await this.scheduleOnReferral('consent_reminder', event.ref, referral);
  }

  /**
   * A referral moved: its automatic follow-ups that expected another status are cancelled, then
   * the new status's are scheduled (`sent`: provider reminder and SLA escalation;
   * `info_requested`: student reminder).
   */
  async onReferralStatusChanged(event: StatusChangedPayload) {
    const to = event.to as ReferralStatus;
    const stale = await this.followUps.findScheduled({ referralId: event.id, automatic: true, subject: 'referral' });
    await this.cancelAll(
      stale.filter((followUp) => followUp.condition?.status !== to),
      'status_changed',
      event.actorId,
    );
    if (to !== 'sent' && to !== 'info_requested') return;

    const referral = await this.referrals.findById(event.id);
    // Moved again meanwhile: the next event schedules what applies.
    if (!referral || referral.status !== to) return;
    const request = await this.requests.findById(referral.requestId);
    if (!request) return;
    if (to === 'sent') {
      await this.scheduleOnReferral('provider_reminder', request.ref, referral);
      await this.scheduleOnReferral('referral_sla', request.ref, referral);
    } else {
      await this.scheduleOnReferral('info_reminder', request.ref, referral);
    }
  }

  /**
   * A request moved: closed or withdrawn cancels everything still scheduled on it; otherwise its
   * automatic follow-ups that expected another status are cancelled. Then `in_progress` schedules
   * the stale-case nudge and `resolved` the student check-in.
   */
  async onRequestStatusChanged(event: StatusChangedPayload) {
    const to = event.to as RequestStatus;
    if (REQUEST_TRANSITIONS[to].length === 0) {
      await this.cancelAll(await this.followUps.findScheduled({ requestId: event.id }), 'request_finished', event.actorId);
      return;
    }
    const stale = await this.followUps.findScheduled({ requestId: event.id, automatic: true, subject: 'request' });
    await this.cancelAll(
      stale.filter((followUp) => followUp.condition?.status !== to),
      'status_changed',
      event.actorId,
    );
    if (to !== 'in_progress' && to !== 'resolved') return;

    const request = await this.requests.findById(event.id);
    if (!request || request.status !== to) return;
    if (to === 'in_progress') {
      const referral = await this.referrals.findActive(request.id);
      await this.scheduleOnRequest('stale_case', request, 'system', referral?.id);
    } else {
      await this.scheduleOnRequest('resolved_check_in', request, 'system');
    }
  }

  /**
   * The assistant's `schedule_follow_up` step: a student check-in some days after it filed the
   * request (FOLLOW_UP_AGENT_CHECKIN_DAYS). At most one per request; never throws.
   */
  async scheduleAgentCheckIn(requestId: string): Promise<FollowUp | null> {
    try {
      const request = await this.requests.findById(requestId);
      if (!request || isFinished(request)) return null;
      return await this.create({
        requestId: request.id,
        ref: request.ref,
        type: 'agent_check_in',
        audience: 'student',
        dueAt: new Date(Date.now() + this.delays.agent_check_in),
        createdBy: 'agent',
        automatic: true,
      });
    } catch (error) {
      this.logger.error(`Scheduling the assistant's check-in failed: ${(error as Error).message}`);
      return null;
    }
  }

  // ── Staff (triage) and provider routes ──────────────────────────────────────

  async listForTriage(ref: string) {
    const request = await this.loadRequest(ref);
    return (await this.followUps.listForRequest(request.id)).map(triageFollowUpView);
  }

  /** A custom check-in for the student or the provider that has the case. */
  async createCustom(ref: string, input: CreateFollowUpInput) {
    const actor = this.context.requireUser();
    const request = await this.loadRequest(ref);
    const now = Date.now();
    if (input.dueAt.getTime() <= now) throw new BadRequestException('dueAt must be in the future');
    if (input.dueAt.getTime() > now + MAX_CUSTOM_DUE_DAYS * 24 * 3_600_000) {
      throw new BadRequestException(`dueAt must be within ${MAX_CUSTOM_DUE_DAYS} days`);
    }
    if (isFinished(request)) throw new ConflictException(`The request is ${request.status}`);
    let referralId: string | undefined;
    if (input.audience === 'provider') {
      const referral = await this.referrals.findActive(request.id);
      if (!referral || !isActiveReferral(referral.status) || !providerCanSee(referral.status)) {
        throw new ConflictException('No provider has this case at the moment');
      }
      referralId = referral.id;
    }
    const created = await this.create({
      requestId: request.id,
      ref: request.ref,
      ...(referralId && { referralId }),
      type: 'check_in',
      audience: input.audience,
      dueAt: input.dueAt,
      createdBy: actor.id,
      automatic: false,
      ...(input.note && { note: input.note }),
    });
    // Custom follow-ups are not deduplicated, so creation always succeeds.
    return triageFollowUpView(created!);
  }

  /** Cancels a scheduled follow-up of this request (another request's, or unknown: 404). */
  async cancelByStaff(ref: string, id: string): Promise<void> {
    const actor = this.context.requireUser();
    const request = await this.loadRequest(ref);
    const followUp = await this.followUps.findById(id);
    if (!followUp || followUp.requestId !== request.id) throw new NotFoundException('Follow-up not found');
    if (followUp.status !== 'scheduled') throw new ConflictException(`This follow-up is ${followUp.status}`);
    const cancelled = await this.followUps.finish(followUp.id, 'cancelled', 'cancelled_by_staff');
    if (!cancelled) throw new ConflictException('This follow-up changed meanwhile; reload and try again');
    this.emit(FollowUpEvents.cancelled, cancelled, actor.id);
  }

  /**
   * The provider's view: the follow-ups of its referral on a case it can see (the same rule as
   * case details); any other case is a 404.
   */
  async listForProvider(ref: string) {
    const actor = this.context.requireUser();
    const request = await this.requests.findByRef(ref);
    const referral = request && (await this.referrals.findVisibleToProvider(request.id, actor.providerId!));
    if (!request || !referral) throw new NotFoundException('Case not found');
    return (await this.followUps.listForRequest(request.id, referral.id))
      .filter((followUp) => !HIDDEN_FROM_PORTAL.has(followUp.type))
      .map(portalFollowUpView);
  }

  // ── Executor (worker) ───────────────────────────────────────────────────────

  /**
   * Sends every follow-up due by `now`, one claim at a time (safe with several executors: each
   * follow-up is claimed by one). A follow-up whose condition no longer holds is cancelled;
   * a failed send is retried with backoff, then marked `failed`.
   */
  async runDue(now = new Date(), limit = 200): Promise<RunResult> {
    const result: RunResult = { done: 0, cancelled: 0, retried: 0, failed: 0 };
    for (let i = 0; i < limit; i++) {
      const followUp = await this.followUps.claimDue(now, CLAIM_LEASE_MS);
      if (!followUp) break;
      result[await this.execute(followUp, now)]++;
    }
    if (result.done || result.failed) {
      this.logger.log(
        `Follow-ups: ${result.done} sent, ${result.cancelled} cancelled, ${result.retried} to retry, ${result.failed} failed`,
      );
    }
    return result;
  }

  private async execute(followUp: FollowUp, now: Date): Promise<keyof RunResult> {
    const claim = followUp.claimedUntil!;
    try {
      const request = await this.requests.findById(followUp.requestId);
      const referral = await this.referralFor(followUp);
      const check = recheck(followUp, request, referral);
      if (!check.ok) return this.end(followUp, 'cancelled', check.outcome, claim, now);

      const recipients = await this.recipients(followUp, request!, referral);
      if (!recipients.length) return this.end(followUp, 'cancelled', 'no_recipients', claim, now);

      await this.notifications.dispatch(
        recipients,
        templateFor(followUp.type, followUp.audience),
        { ref: request!.ref },
        followUp.type === 'referral_sla' ? 'high' : 'normal',
      );
      return this.end(followUp, 'done', 'sent', claim, now);
    } catch (error) {
      this.logger.error(`Follow-up ${followUp.id} (${followUp.type}) failed: ${(error as Error).message}`);
      const next = afterFailure(followUp.attempts, now);
      if (next.status === 'failed') return this.end(followUp, 'failed', 'error', claim, now);
      await this.followUps.reschedule(followUp.id, claim, next.dueAt);
      return 'retried';
    }
  }

  private async end(
    followUp: FollowUp,
    status: 'done' | 'cancelled' | 'failed',
    outcome: FollowUpOutcome,
    claim: Date,
    at: Date,
  ): Promise<keyof RunResult> {
    const ended = await this.followUps.finish(followUp.id, status, outcome, { claim, at });
    // Null: cancelled by staff (or the claim lapsed to another executor) meanwhile.
    if (!ended) return 'cancelled';
    const event = { done: FollowUpEvents.executed, cancelled: FollowUpEvents.cancelled, failed: FollowUpEvents.failed }[
      status
    ];
    this.emit(event, ended, 'system');
    return status;
  }

  /** The referral a follow-up depends on: its own, or the request's active one. */
  private async referralFor(followUp: FollowUp): Promise<Referral | null> {
    if (followUp.condition?.subject === 'referral' && followUp.referralId) {
      return this.referrals.findById(followUp.referralId);
    }
    return this.referrals.findActive(followUp.requestId);
  }

  private async recipients(followUp: FollowUp, request: AssistanceRequest, referral: Referral | null) {
    switch (followUp.audience) {
      case 'student':
        return [request.studentId];
      case 'provider': {
        const providerId =
          followUp.type === 'stale_case' ? (request.assignedProviderId ?? referral?.toProviderId) : referral?.toProviderId;
        return providerId ? this.users.findActiveIds({ providerId }) : [];
      }
      case 'triage': {
        const groups = await Promise.all(
          (['rights_officer', 'admin', 'super_admin'] as const).map((role) => this.users.findActiveIds({ role })),
        );
        return [...new Set(groups.flat())];
      }
    }
  }

  // ── Helpers ─────────────────────────────────────────────────────────────────

  private async scheduleOnReferral(type: AutomaticType, ref: string, referral: Referral) {
    const since = statusSince(referral);
    await this.create({
      requestId: referral.requestId,
      ref,
      referralId: referral.id,
      type,
      audience: TYPE_AUDIENCE[type],
      dueAt: dueAtFor(type, since, this.delays),
      createdBy: 'system',
      automatic: true,
      condition: { subject: 'referral', status: referral.status, since },
    });
  }

  private async scheduleOnRequest(type: AutomaticType, request: AssistanceRequest, createdBy: string, referralId?: string) {
    const since = statusSince(request);
    await this.create({
      requestId: request.id,
      ref: request.ref,
      ...(referralId && { referralId }),
      type,
      audience: TYPE_AUDIENCE[type],
      dueAt: dueAtFor(type, since, this.delays),
      createdBy,
      automatic: true,
      condition: { subject: 'request', status: request.status, since },
    });
  }

  /** Creates and announces; null when the same automatic follow-up is already scheduled. */
  private async create(data: Parameters<FollowUpsRepository['create']>[0]): Promise<FollowUp | null> {
    const created = await this.followUps.create(data);
    if (created) this.emit(FollowUpEvents.scheduled, created, data.createdBy);
    return created;
  }

  private async cancelAll(followUps: FollowUp[], outcome: FollowUpOutcome, actorId: string) {
    for (const followUp of followUps) {
      const cancelled = await this.followUps.finish(followUp.id, 'cancelled', outcome);
      if (cancelled) this.emit(FollowUpEvents.cancelled, cancelled, actorId);
    }
  }

  private async loadRequest(ref: string): Promise<AssistanceRequest> {
    const request = await this.requests.findByRef(ref);
    if (!request) throw new NotFoundException('Request not found');
    return request;
  }

  private emit(name: EventName, followUp: FollowUp, actorId: string) {
    const payload: FollowUpEventPayload = {
      followUpId: followUp.id,
      requestId: followUp.requestId,
      ref: followUp.ref,
      ...(followUp.referralId && { referralId: followUp.referralId }),
      type: followUp.type,
      actorId,
      ...(followUp.outcome && { outcome: followUp.outcome }),
    };
    this.events.emit(name, payload);
  }
}

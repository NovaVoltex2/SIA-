import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuthenticationContext } from '@nestjs/authentication';
import { AuthorizationService } from '@nestjs/authorization';
import { CategoriesRepository } from '../network/categories.repository.js';
import { URGENCIES, type Urgency } from '../network/network.types.js';
import { ProvidersRepository } from '../network/providers.repository.js';
import { CaseRecordsRepository } from './case-records.repository.js';
import { CaseWorkflow } from './case-workflow.service.js';
import { ReferralsRepository } from './referrals.repository.js';
import { RequestsRepository } from './requests.repository.js';
import { ResponseEvents } from './response.events.js';
import { ResponsePolicy } from './response.policy.js';
import type {
  ConsentInput,
  CreateRequestInput,
  MessageInput,
  StudentRequestsQuery,
} from './response.schemas.js';
import { canMessage, providerCanSee, type AssistanceRequest, type Referral } from './response.types.js';
import {
  messageView,
  studentRequestSummary,
  studentRequestView,
} from './response.views.js';

/** The signed-in student's own requests. Someone else's request is a 404, not a 403. */
@Injectable()
export class StudentRequestsService {
  constructor(
    private readonly requests: RequestsRepository,
    private readonly referrals: ReferralsRepository,
    private readonly records: CaseRecordsRepository,
    private readonly categories: CategoriesRepository,
    private readonly providers: ProvidersRepository,
    private readonly workflow: CaseWorkflow,
    private readonly authorization: AuthorizationService,
    private readonly context: AuthenticationContext,
  ) {}

  async create(input: CreateRequestInput) {
    const student = this.context.requireUser();
    const category = await this.categories.findBySlug(input.category);
    if (!category?.active) throw new BadRequestException(`Unknown category: ${input.category}`);
    // Validate the provider before anything is stored.
    if (input.providerId) await this.workflow.assertReferable(input.providerId);

    let request = await this.requests.create({
      studentId: student.id,
      category: category.slug,
      // The category's default is a floor: a sensitive topic is never filed as less urgent.
      urgency: higher(input.urgency ?? category.defaultUrgency, category.defaultUrgency),
      status: 'submitted',
      title: input.title,
      description: input.description,
      history: [{ status: 'submitted', by: student.id, at: new Date() }],
    });
    this.workflow.emit(ResponseEvents.requestSubmitted, request, student.id);

    if (input.providerId) {
      const referral = await this.workflow.proposeReferral(request, input.providerId, student.id, {
        note: 'Chosen by the student',
      });
      if (input.consent) {
        ({ request } = await this.workflow.grantConsent(request, referral, input.consent.scopes));
      }
    }
    return this.detail(request);
  }

  async list(query: StudentRequestsQuery) {
    const page = await this.requests.list({ ...query, studentId: this.context.requireUser().id });
    return { items: page.items.map(studentRequestSummary), nextCursor: page.nextCursor };
  }

  async get(ref: string) {
    return this.detail(await this.own(ref));
  }

  async withdraw(ref: string, note?: string) {
    const request = await this.own(ref);
    return this.detail(await this.workflow.finish(request, 'withdrawn', request.studentId, note));
  }

  /** The student confirms a resolved request is done. */
  async close(ref: string, note?: string) {
    const request = await this.own(ref);
    if (request.status !== 'resolved') {
      throw new ConflictException('Only a resolved request can be closed by the student');
    }
    return this.detail(await this.workflow.finish(request, 'closed', request.studentId, note));
  }

  async consent(ref: string, referralId: string, input: ConsentInput) {
    const request = await this.own(ref);
    const referral = await this.referralOf(request, referralId);
    const result = await this.workflow.grantConsent(request, referral, input.scopes);
    return this.detail(result.request);
  }

  /** "No, don't share it with them": the proposal is cancelled; the request stays in triage. */
  async declineConsent(ref: string, referralId: string) {
    const request = await this.own(ref);
    const referral = await this.referralOf(request, referralId);
    if (referral.status !== 'pending_consent') {
      throw new ConflictException('This referral is not waiting for consent');
    }
    const result = await this.workflow.endReferral(
      request,
      referral,
      'cancelled',
      request.studentId,
      'Consent declined',
    );
    return this.detail(result.request);
  }

  /** Withdraws a consent: the provider loses access and the referral is cancelled. */
  async revokeConsent(ref: string, consentId: string) {
    const request = await this.own(ref);
    const consent = await this.records.findConsent(consentId);
    if (!consent || consent.requestId !== request.id) throw new NotFoundException('Consent not found');
    if (!(await this.records.revokeConsent(consent.id))) {
      throw new ConflictException('This consent was already revoked');
    }
    const referral = await this.referrals.findById(consent.referralId);
    this.workflow.emit(ResponseEvents.consentRevoked, request, request.studentId, referral ?? undefined, {
      consentId: consent.id,
    });
    let current = request;
    if (referral && ['sent', 'info_requested', 'accepted'].includes(referral.status)) {
      ({ request: current } = await this.workflow.endReferral(
        request,
        referral,
        'cancelled',
        request.studentId,
        'Consent revoked',
      ));
    }
    return this.detail(current);
  }

  async messages(ref: string, referralId: string) {
    const request = await this.own(ref);
    const referral = await this.referralOf(request, referralId);
    if (!providerCanSee(referral.status)) return [];
    return (await this.records.listMessages(referral.id)).map(messageView);
  }

  /** Answering a provider's question puts the referral back in their queue as `sent`. */
  async postMessage(ref: string, referralId: string, input: MessageInput) {
    const request = await this.own(ref);
    const referral = await this.referralOf(request, referralId);
    if (!canMessage(referral.status)) {
      throw new ConflictException('Messages are only possible while the provider has the case');
    }
    const message = await this.records.addMessage({
      referralId: referral.id,
      requestId: request.id,
      authorId: request.studentId,
      from: 'student',
      body: input.body,
    });
    if (referral.status === 'info_requested') {
      await this.workflow.moveReferral(referral, 'sent', request.studentId, 'Student replied');
    }
    this.workflow.emit(ResponseEvents.messageCreated, request, request.studentId, referral);
    return messageView(message);
  }

  private async own(ref: string): Promise<AssistanceRequest> {
    const request = await this.requests.findByRef(ref);
    if (
      !request ||
      !(await this.authorization.can(ResponsePolicy, 'own', this.context.requireUser(), request))
    ) {
      throw new NotFoundException('Request not found');
    }
    return request;
  }

  private async referralOf(request: AssistanceRequest, referralId: string): Promise<Referral> {
    const referral = await this.referrals.findById(referralId);
    if (!referral || referral.requestId !== request.id) throw new NotFoundException('Referral not found');
    return referral;
  }

  private async detail(request: AssistanceRequest) {
    const [referrals, consents] = await Promise.all([
      this.referrals.listForRequest(request.id),
      this.records.listConsents(request.id),
    ]);
    const providers = await this.providers.findManyByIds(referrals.map((r) => r.toProviderId));
    return studentRequestView(request, referrals, consents, providers);
  }
}

function higher(a: Urgency, b: Urgency): Urgency {
  return URGENCIES.indexOf(a) >= URGENCIES.indexOf(b) ? a : b;
}

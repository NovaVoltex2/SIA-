import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuthenticationContext } from '@nestjs/authentication';
import { AuthorizationService } from '@nestjs/authorization';
import { ProvidersRepository } from '../network/providers.repository.js';
import { UsersRepository } from '../users/users.repository.js';
import type { User } from '../users/user.types.js';
import { CaseRecordsRepository } from './case-records.repository.js';
import { CaseWorkflow } from './case-workflow.service.js';
import { ReferralsRepository } from './referrals.repository.js';
import { RequestsRepository } from './requests.repository.js';
import { ResponseEvents } from './response.events.js';
import { ResponsePolicy } from './response.policy.js';
import type {
  CaseNoteInput,
  MessageInput,
  PortalReferralsQuery,
  PortalStatusInput,
  RedirectInput,
} from './response.schemas.js';
import {
  canMessage,
  providerCanSee,
  type AssistanceRequest,
  type Referral,
} from './response.types.js';
import {
  messageView,
  noteView,
  portalReferralSummary,
  portalReferralView,
} from './response.views.js';

/** The provider portal: referrals to the signed-in staff member's provider and their cases. */
@Injectable()
export class PortalCasesService {
  constructor(
    private readonly requests: RequestsRepository,
    private readonly referrals: ReferralsRepository,
    private readonly records: CaseRecordsRepository,
    private readonly providers: ProvidersRepository,
    private readonly users: UsersRepository,
    private readonly workflow: CaseWorkflow,
    private readonly authorization: AuthorizationService,
    private readonly context: AuthenticationContext,
  ) {}

  async list(query: PortalReferralsQuery) {
    const page = await this.referrals.listForProvider({ ...query, providerId: this.staff().providerId! });
    const requests = await this.requests.findManyByIds(page.items.map((r) => r.requestId));
    return {
      items: page.items.map((referral) => portalReferralSummary(referral, requests.get(referral.requestId))),
      nextCursor: page.nextCursor,
    };
  }

  async get(referralId: string) {
    const { referral, request } = await this.load(referralId);
    return this.view(referral, request);
  }

  /** Takes the case: the request moves to in progress, assigned to this provider. */
  async accept(referralId: string) {
    const actor = this.staff();
    const { referral, request } = await this.load(referralId);
    const accepted = await this.workflow.moveReferral(referral, 'accepted', actor.id);
    const moved = await this.workflow.moveRequest(request, 'in_progress', actor.id, undefined, {
      set: { assignedProviderId: referral.toProviderId },
    });
    this.workflow.emit(ResponseEvents.referralAccepted, moved, actor.id, accepted);
    return this.view(accepted, moved);
  }

  /** Asks the student a question (sent as a message); their reply puts it back to `sent`. */
  async requestInfo(referralId: string, question: string) {
    const actor = this.staff();
    const { referral, request } = await this.load(referralId);
    const moved = await this.workflow.moveReferral(referral, 'info_requested', actor.id);
    await this.records.addMessage({
      referralId: referral.id,
      requestId: request.id,
      authorId: actor.id,
      from: 'provider',
      body: question,
    });
    this.workflow.emit(ResponseEvents.referralInfoRequested, request, actor.id, moved);
    return this.view(moved, request);
  }

  /** Hands the case to another provider: the student must consent again before it's shared. */
  async redirect(referralId: string, input: RedirectInput) {
    const actor = this.staff();
    const { referral, request } = await this.load(referralId);
    if (input.providerId === referral.toProviderId) {
      throw new BadRequestException('Choose a different provider to redirect to');
    }
    await this.workflow.assertReferable(input.providerId);
    const ended = await this.workflow.endReferral(request, referral, 'redirected', actor.id, input.note);
    await this.workflow.proposeReferral(ended.request, input.providerId, actor.id, {
      fromProviderId: referral.toProviderId,
      note: input.note,
    });
    return this.view(ended.referral, ended.request);
  }

  async decline(referralId: string, note: string) {
    const actor = this.staff();
    const { referral, request } = await this.load(referralId);
    const ended = await this.workflow.endReferral(request, referral, 'declined', actor.id, note);
    return this.view(ended.referral, ended.request);
  }

  /** Resolved (or reopened) by the provider handling the case. */
  async setStatus(ref: string, input: PortalStatusInput) {
    const actor = this.staff();
    const { request, referral } = await this.handledCase(ref);
    const moved = await this.workflow.moveRequest(request, input.status, actor.id, input.note);
    if (input.status === 'resolved') {
      this.workflow.emit(ResponseEvents.requestResolved, moved, actor.id, referral);
    }
    return this.view(referral, moved);
  }

  async addNote(ref: string, input: CaseNoteInput) {
    const actor = this.staff();
    const { request } = await this.handledCase(ref);
    const note = await this.records.addNote({
      requestId: request.id,
      providerId: actor.providerId!,
      authorId: actor.id,
      type: input.type,
      body: input.body,
    });
    this.workflow.emit(ResponseEvents.caseNoteCreated, request, actor.id, undefined, { noteId: note.id });
    return noteView(note, await this.providers.findManyByIds([note.providerId]));
  }

  /** This provider's own notes on a case it has (or had, once closed). */
  async notes(ref: string) {
    const actor = this.staff();
    const request = await this.requests.findByRef(ref);
    const referral = request && (await this.referrals.findVisibleToProvider(request.id, actor.providerId!));
    if (!request || !referral) throw new NotFoundException('Case not found');
    const notes = await this.records.listNotes(request.id, actor.providerId);
    const providers = await this.providers.findManyByIds([actor.providerId!]);
    return notes.map((note) => noteView(note, providers));
  }

  async messages(referralId: string) {
    const { referral } = await this.load(referralId);
    if (!providerCanSee(referral.status)) return [];
    return (await this.records.listMessages(referral.id)).map(messageView);
  }

  async postMessage(referralId: string, input: MessageInput) {
    const actor = this.staff();
    const { referral, request } = await this.load(referralId);
    if (!canMessage(referral.status)) {
      throw new ConflictException('Messages are only possible while you have the case');
    }
    const message = await this.records.addMessage({
      referralId: referral.id,
      requestId: request.id,
      authorId: actor.id,
      from: 'provider',
      body: input.body,
    });
    this.workflow.emit(ResponseEvents.messageCreated, request, actor.id, referral);
    return messageView(message);
  }

  private staff(): User {
    return this.context.requireUser();
  }

  /**
   * A referral this provider received. Not yet consented (`pending_consent`), someone else's,
   * or unknown: all 404, so the portal never learns about cases it wasn't sent.
   */
  private async load(referralId: string): Promise<{ referral: Referral; request: AssistanceRequest }> {
    const referral = await this.referrals.findById(referralId);
    if (
      !referral ||
      !referral.sentAt ||
      !(await this.authorization.can(ResponsePolicy, 'handle', this.staff(), referral))
    ) {
      throw new NotFoundException('Referral not found');
    }
    const request = await this.requests.findById(referral.requestId);
    if (!request) throw new NotFoundException('Referral not found');
    return { referral, request };
  }

  /** A case this provider is handling now: its active referral is accepted. */
  private async handledCase(ref: string): Promise<{ request: AssistanceRequest; referral: Referral }> {
    const request = await this.requests.findByRef(ref);
    const referral = request && (await this.referrals.findActive(request.id));
    if (!request || !referral || referral.toProviderId !== this.staff().providerId) {
      throw new NotFoundException('Case not found');
    }
    if (referral.status !== 'accepted') {
      throw new ConflictException('Accept the referral before working on the case');
    }
    return { request, referral };
  }

  private async view(referral: Referral, request: AssistanceRequest) {
    const visible = providerCanSee(referral.status);
    const consent = visible && referral.consentId ? await this.records.findConsent(referral.consentId) : null;
    const student = consent?.scopes.includes('share_contact') ? await this.users.findById(request.studentId) : null;
    const providers = await this.providers.findManyByIds(
      referral.fromProviderId ? [referral.fromProviderId] : [],
    );
    return portalReferralView(referral, request, consent, student, providers, visible);
  }
}

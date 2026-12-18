import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuthenticationContext } from '@nestjs/authentication';
import { AuthorizationService } from '@nestjs/authorization';
import { CategoriesRepository } from '../network/categories.repository.js';
import { ProvidersRepository } from '../network/providers.repository.js';
import { UsersRepository } from '../users/users.repository.js';
import { CaseRecordsRepository } from './case-records.repository.js';
import { CaseWorkflow } from './case-workflow.service.js';
import { ReferralsRepository } from './referrals.repository.js';
import { RequestsRepository } from './requests.repository.js';
import { ResponseEvents } from './response.events.js';
import { ResponsePolicy } from './response.policy.js';
import type { ReferInput, TriageInput, TriageQuery } from './response.schemas.js';
import { type AssistanceRequest } from './response.types.js';
import { noteView, triageRequestSummary, triageRequestView } from './response.views.js';

/** The triage queue for admins and rights officers. */
@Injectable()
export class TriageService {
  constructor(
    private readonly requests: RequestsRepository,
    private readonly referrals: ReferralsRepository,
    private readonly records: CaseRecordsRepository,
    private readonly categories: CategoriesRepository,
    private readonly providers: ProvidersRepository,
    private readonly users: UsersRepository,
    private readonly workflow: CaseWorkflow,
    private readonly authorization: AuthorizationService,
    private readonly context: AuthenticationContext,
  ) {}

  async list(query: TriageQuery) {
    const page = await this.requests.list(query);
    return { items: page.items.map(triageRequestSummary), nextCursor: page.nextCursor };
  }

  async get(ref: string) {
    return this.detail(await this.load(ref));
  }

  /** Takes a new (or escalated) request into triage, optionally correcting category and urgency. */
  async triage(ref: string, input: TriageInput) {
    const actor = this.context.requireUser();
    let request = await this.load(ref);
    if (input.category) {
      const category = await this.categories.findBySlug(input.category);
      if (!category?.active) throw new BadRequestException(`Unknown category: ${input.category}`);
    }
    if (request.status === 'submitted' || request.status === 'escalated_emergency') {
      request = await this.workflow.moveRequest(request, 'triaged', actor.id, input.note);
    } else if (!['triaged', 'referred', 'in_progress'].includes(request.status)) {
      throw new ConflictException(`A ${request.status} request can no longer be triaged`);
    }
    const changes = {
      ...(input.category && input.category !== request.category && { category: input.category }),
      ...(input.urgency && input.urgency !== request.urgency && { urgency: input.urgency }),
    };
    if (Object.keys(changes).length > 0) {
      const described = Object.entries(changes).map(([key, value]) => `${key}: ${value}`).join(', ');
      request =
        (await this.requests.reclassify(request.id, changes, {
          status: request.status,
          by: actor.id,
          at: new Date(),
          note: `Reclassified (${described})`,
        })) ?? request;
      this.workflow.emit(ResponseEvents.requestReclassified, request, actor.id, undefined, {
        changed: Object.keys(changes),
      });
    }
    return this.detail(request);
  }

  /** Proposes a provider; the student is asked to consent before anything is shared. */
  async refer(ref: string, input: ReferInput) {
    const actor = this.context.requireUser();
    let request = await this.load(ref);
    if (!['submitted', 'triaged', 'escalated_emergency'].includes(request.status)) {
      throw new ConflictException(`A ${request.status.replace(/_/g, ' ')} request cannot be referred`);
    }
    if (request.status === 'submitted') {
      request = await this.workflow.moveRequest(request, 'triaged', actor.id);
    }
    await this.workflow.proposeReferral(request, input.providerId, actor.id, { note: input.note });
    return this.detail(request);
  }

  /** Emergency: the request jumps to critical urgency and the on-call officers are alerted. */
  async escalate(ref: string, note: string) {
    const actor = this.context.requireUser();
    const request = await this.load(ref);
    const escalated = await this.workflow.moveRequest(request, 'escalated_emergency', actor.id, note, {
      set: { escalatedAt: new Date(), urgency: 'critical' },
    });
    this.workflow.emit(ResponseEvents.requestEscalated, escalated, actor.id);
    return this.detail(escalated);
  }

  async close(ref: string, note: string) {
    const actor = this.context.requireUser();
    const request = await this.load(ref);
    return this.detail(await this.workflow.finish(request, 'closed', actor.id, note));
  }

  /** Every provider's notes: rights officers only, never admins. */
  async notes(ref: string) {
    await this.authorization.authorize(ResponsePolicy, 'readAllNotes', this.context.requireUser());
    const request = await this.load(ref);
    const notes = await this.records.listNotes(request.id);
    const providers = await this.providers.findManyByIds(notes.map((note) => note.providerId));
    return notes.map((note) => noteView(note, providers));
  }

  private async load(ref: string): Promise<AssistanceRequest> {
    const request = await this.requests.findByRef(ref);
    if (!request) throw new NotFoundException('Request not found');
    return request;
  }

  private async detail(request: AssistanceRequest) {
    const [referrals, student] = await Promise.all([
      this.referrals.listForRequest(request.id),
      this.users.findById(request.studentId),
    ]);
    const providers = await this.providers.findManyByIds([
      ...referrals.flatMap((r) => [r.toProviderId, ...(r.fromProviderId ? [r.fromProviderId] : [])]),
      ...(request.assignedProviderId ? [request.assignedProviderId] : []),
    ]);
    return triageRequestView(request, student, referrals, providers);
  }
}

import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { ProviderSuggestion } from '../conversations/conversation.types.js';
import { ConversationEvents, type ConversationEventPayload } from '../conversations/conversation.types.js';
import { ConversationsRepository } from '../conversations/conversations.repository.js';
import { FollowUpsService } from '../follow-ups/follow-ups.service.js';
import { NO_ANSWER, RetrievalService } from '../knowledge/retrieval.service.js';
import type { LlmCallOptions } from '../llm/llm.service.js';
import { LlmService } from '../llm/llm.service.js';
import type { LlmCallRecord } from '../llm/llm.types.js';
import { classificationOutputSchema, safetyOutputSchema, summaryOutputSchema } from '../llm/tasks.js';
import type { TokenBudget } from '../llm/token-budget.js';
import { CategoriesRepository } from '../network/categories.repository.js';
import { URGENCIES, type Category, type Urgency } from '../network/network.types.js';
import { ProvidersRepository } from '../network/providers.repository.js';
import { CaseWorkflow } from '../response/case-workflow.service.js';
import { ReferralsRepository } from '../response/referrals.repository.js';
import { RequestsRepository } from '../response/requests.repository.js';
import { ResponseEvents } from '../response/response.events.js';
import type { ConsentScope } from '../response/response.types.js';
import type { AgentTools, CannedText, Classification, CreatedRequest, TurnContext } from './agent.graph.js';
import { cannedText } from './canned-texts.js';
import type { ChatLanguage } from './language.js';
import { classifyRequest, safetyRequest, summaryRequest } from './prompts.js';
import { detectCrisis, type SafetyVerdict } from './safety.js';

/** Per-run limits and records, keyed by conversation (runs of one conversation are serialised). */
export interface RunScope {
  budget: TokenBudget;
  records: LlmCallRecord[];
  embeddingUsed: boolean;
}

/** The category a crisis request is filed under (falls back to any active critical category). */
const CRISIS_CATEGORY = 'safety';
const MAX_SUGGESTIONS = 3;

/**
 * What the agent graph may do, implemented with the existing services: knowledge retrieval,
 * the network directory, and the response module's repositories and CaseWorkflow (so requests,
 * referrals and consents follow the same state machine, history and events as the web forms).
 */
@Injectable()
export class AgentToolsService implements AgentTools {
  private readonly logger = new Logger(AgentToolsService.name);
  private readonly scopes = new Map<string, RunScope>();

  constructor(
    private readonly llm: LlmService,
    private readonly retrieval: RetrievalService,
    private readonly categories: CategoriesRepository,
    private readonly providers: ProvidersRepository,
    private readonly requests: RequestsRepository,
    private readonly referrals: ReferralsRepository,
    private readonly workflow: CaseWorkflow,
    private readonly conversations: ConversationsRepository,
    private readonly events: EventEmitter2,
    private readonly followUps: FollowUpsService,
  ) {}

  /** Starts collecting a run's model calls under its token budget. */
  beginRun(conversationId: string, budget: TokenBudget): RunScope {
    const scope: RunScope = { budget, records: [], embeddingUsed: false };
    this.scopes.set(conversationId, scope);
    return scope;
  }

  endRun(conversationId: string) {
    this.scopes.delete(conversationId);
  }

  private options(turn: TurnContext): LlmCallOptions {
    const scope = this.scopes.get(turn.conversationId);
    return scope ? { budget: scope.budget, records: scope.records } : {};
  }

  async safetyCheck(turn: TurnContext): Promise<SafetyVerdict> {
    const rules = detectCrisis(turn.text);
    if (rules.crisis) return rules;
    try {
      const verdict = await this.llm.structured(safetyRequest(turn.text), safetyOutputSchema, this.options(turn));
      return verdict.crisis ? { crisis: true, reason: verdict.reason, source: 'model' } : { crisis: false };
    } catch (error) {
      // The rules already ran; a model failure must not block the student.
      this.logger.warn(`Safety model check failed: ${(error as Error).message}`);
      return { crisis: false };
    }
  }

  async escalateCrisis(turn: TurnContext, verdict: SafetyVerdict): Promise<{ ref?: string }> {
    const conversation = await this.conversations.findById(turn.conversationId);
    if (conversation?.crisisRequestRef) return { ref: conversation.crisisRequestRef };
    const category = await this.crisisCategory();
    const payload: ConversationEventPayload = { conversationId: turn.conversationId, studentId: turn.studentId };
    if (!category) {
      this.logger.error('No active crisis category: the crisis was not filed as a request');
      this.events.emit(ConversationEvents.crisisDetected, payload);
      return {};
    }
    const original = await this.conversations.findMessage(turn.messageId);
    const request = await this.requests.create({
      studentId: turn.studentId,
      category: category.slug,
      urgency: 'critical',
      status: 'submitted',
      title: 'Crisis message to the assistant',
      description: original?.content ?? turn.text,
      summary: `The assistant detected a possible crisis (${verdict.reason ?? 'unspecified'}) and stopped. A person must follow up.`,
      conversationId: turn.conversationId,
      history: [{ status: 'submitted', by: 'system', at: new Date(), note: 'Filed by the assistant' }],
    });
    this.workflow.emit(ResponseEvents.requestSubmitted, request, 'system');
    const escalated = await this.workflow.moveRequest(request, 'escalated_emergency', 'system', 'Crisis detected by the assistant', {
      set: { escalatedAt: new Date(), urgency: 'critical' },
    });
    this.workflow.emit(ResponseEvents.requestEscalated, escalated, 'system');
    await this.conversations.setCrisisRequest(turn.conversationId, escalated.ref);
    this.events.emit(ConversationEvents.crisisDetected, { ...payload, requestId: escalated.id, ref: escalated.ref });
    return { ref: escalated.ref };
  }

  async classify(turn: TurnContext): Promise<Classification> {
    const categories = await this.categories.list({ activeOnly: true });
    const result = await this.llm.structured(
      classifyRequest(turn.text, categories),
      classificationOutputSchema,
      this.options(turn),
    );
    const category = categories.find((item) => item.slug === result.category);
    return {
      category: category?.slug ?? null,
      ...(category && { categoryLabel: category.label }),
      sensitive: !!category && category.sensitivity !== 'low',
      // A category's default urgency is a floor, as for requests filed by hand.
      urgency: category ? higher(result.urgency, category.defaultUrgency) : result.urgency,
      intent: result.intent,
    };
  }

  async answer(turn: TurnContext, onToken: (text: string) => void) {
    const options = { institution: turn.institution, language: turn.language };
    const scope = this.scopes.get(turn.conversationId);
    if (scope) scope.embeddingUsed = true;
    const { hits, request } = await this.retrieval.prepareAnswer(turn.text, options);
    if (!request) {
      onToken(NO_ANSWER[turn.language]);
      return { grounded: false, text: NO_ANSWER[turn.language], citations: [] };
    }
    let text = '';
    for await (const chunk of this.llm.stream(request, this.options(turn))) {
      text += chunk;
      onToken(chunk);
    }
    const result = this.retrieval.finishAnswer(text, hits, turn.language);
    return { grounded: result.grounded, text: result.answer, citations: result.citations };
  }

  async trackStatus(turn: TurnContext): Promise<string> {
    const page = await this.requests.list({ studentId: turn.studentId, limit: 5 });
    const fr = turn.language === 'fr';
    if (!page.items.length) {
      return fr ? "Vous n'avez encore aucune demande." : 'You have no requests yet.';
    }
    const lines = page.items.map((request) => `- ${request.ref} (${request.title}): ${request.status.replace(/_/g, ' ')}`);
    return [fr ? 'Vos demandes les plus récentes :' : 'Your most recent requests:', ...lines].join('\n');
  }

  async suggestProviders(_turn: TurnContext, category: string): Promise<ProviderSuggestion[]> {
    const page = await this.providers.search({ category, listedOnly: true, includeArchived: false, page: 1, limit: 20 });
    return page.items
      .filter((provider) => provider.acceptingReferrals)
      .slice(0, MAX_SUGGESTIONS)
      .map((provider) => ({ id: provider.id, name: provider.name, type: provider.type }));
  }

  async createRequest(
    turn: TurnContext,
    input: { classification: Classification; providerId: string },
  ): Promise<CreatedRequest> {
    const { classification } = input;
    const provider = await this.workflow.assertReferable(input.providerId);
    const draft = await this.llm.structured(
      summaryRequest(turn.text, classification.categoryLabel ?? classification.category!),
      summaryOutputSchema,
      this.options(turn),
    );
    const original = await this.conversations.findMessage(turn.messageId);
    const request = await this.requests.create({
      studentId: turn.studentId,
      category: classification.category!,
      urgency: classification.urgency,
      status: 'submitted',
      title: draft.title,
      description: original?.content ?? turn.text,
      summary: draft.summary,
      conversationId: turn.conversationId,
      history: [{ status: 'submitted', by: turn.studentId, at: new Date(), note: 'Filed with the assistant' }],
    });
    this.workflow.emit(ResponseEvents.requestSubmitted, request, turn.studentId);
    const referral = await this.workflow.proposeReferral(request, provider.id, turn.studentId, {
      note: 'Chosen by the student with the assistant',
    });
    this.events.emit(ConversationEvents.requestCreated, {
      conversationId: turn.conversationId,
      studentId: turn.studentId,
      requestId: request.id,
      ref: request.ref,
    } satisfies ConversationEventPayload);
    return { ref: request.ref, requestId: request.id, referralId: referral.id, providerName: provider.name };
  }

  async scheduleFollowUp(_turn: TurnContext, created: CreatedRequest) {
    // FollowUpsService logs and swallows its own errors: a check-in never fails the turn.
    await this.followUps.scheduleAgentCheckIn(created.requestId);
  }

  async shareRequest(turn: TurnContext, created: CreatedRequest, scopes: ConsentScope[], summary?: string) {
    let request = await this.requests.findById(created.requestId);
    const referral = await this.referrals.findById(created.referralId);
    if (!request || !referral) throw new Error(`Request ${created.ref} or its referral is gone`);
    if (summary) request = (await this.requests.setSummary(request.id, summary)) ?? request;
    await this.workflow.grantConsent(request, referral, scopes, turn.channel ?? 'web');
  }

  async cancelReferral(_turn: TurnContext, created: CreatedRequest, actorId: string) {
    const request = await this.requests.findById(created.requestId);
    const referral = await this.referrals.findById(created.referralId);
    if (!request || !referral || referral.status !== 'pending_consent') return;
    await this.workflow.endReferral(request, referral, 'cancelled', actorId, 'Summary not approved by staff');
  }

  text(key: CannedText, language: ChatLanguage, values?: Record<string, string>) {
    return cannedText(key, language, values);
  }

  private async crisisCategory(): Promise<Category | null> {
    const safety = await this.categories.findBySlug(CRISIS_CATEGORY);
    if (safety?.active) return safety;
    const active = await this.categories.list({ activeOnly: true });
    return active.find((category) => category.sensitivity === 'critical') ?? null;
  }
}

function higher(a: Urgency, b: Urgency): Urgency {
  return URGENCIES.indexOf(a) >= URGENCIES.indexOf(b) ? a : b;
}

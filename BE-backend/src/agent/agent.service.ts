import { BaseCheckpointSaver } from '@langchain/langgraph';
import { ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Conversation, ConversationMessage, GenerationRecord } from '../conversations/conversation.types.js';
import { ConversationsRepository } from '../conversations/conversations.repository.js';
import type { AssistantApprovalInput, ConversationConsentInput } from '../conversations/conversations.schemas.js';
import { ConversationsService } from '../conversations/conversations.service.js';
import { conversationView, messageView } from '../conversations/conversations.views.js';
import type { LlmSettings } from '../llm/llm.config.js';
import { LLM_SETTINGS } from '../llm/llm.tokens.js';
import { redactPii, redactedAnything } from '../llm/redaction.js';
import { TokenBudget } from '../llm/token-budget.js';
import { RequestsRepository } from '../response/requests.repository.js';
import type { User } from '../users/user.types.js';
import { AgentToolsService } from './agent-tools.service.js';
import { AGENT_CHECKPOINTER } from './agent.checkpointer.js';
import { buildAgentGraph, type AgentGraph, type ConsentDecision, type Reply, type TurnContext } from './agent.graph.js';
import { newTurnInput, runAgent, type RunResult } from './agent.runner.js';
import { detectLanguage, type ChatLanguage } from './language.js';
import { PROMPT_VERSION } from './prompts.js';

/** How long one turn may hold a conversation (a crashed turn frees it after this). */
const TURN_LEASE_MS = 2 * 60 * 1000;
const APPROVAL_LOCK_ATTEMPTS = 10;

const FAILURE_TEXT: Record<ChatLanguage, string> = {
  en: 'Sorry, I could not answer just now. Please try again in a moment. If it is urgent, file a request from the app or contact the student rights office directly.',
  fr: "Désolé, je n'ai pas pu répondre pour le moment. Réessayez dans un instant. Si c'est urgent, déposez une demande depuis l'application ou contactez directement le bureau des droits des étudiants.",
};

/** Server-sent events of a reply: `meta`, then `token`s, then `done` (or `error`). */
export type ChatEvent =
  | { event: 'meta'; data: { conversationId: string; messageId: string } }
  | { event: 'token'; data: { text: string } }
  | { event: 'done'; data: { message: ReturnType<typeof messageView> | null; conversation: ReturnType<typeof conversationView> } }
  | { event: 'error'; data: { message: ReturnType<typeof messageView> } };

export interface StartedTurn {
  conversation: Conversation;
  user: User;
  studentMessage: ConversationMessage;
  turn: TurnContext;
}

/**
 * Runs the assistant for a conversation: one turn at a time (a lease on the conversation),
 * the student's text redacted before the graph sees it, the reply streamed as it is written,
 * and every reply stored (encrypted) with its model calls and prompt version.
 */
@Injectable()
export class AgentService {
  private readonly logger = new Logger(AgentService.name);
  private readonly graph: AgentGraph;

  constructor(
    private readonly tools: AgentToolsService,
    private readonly conversations: ConversationsRepository,
    private readonly conversationsService: ConversationsService,
    private readonly requests: RequestsRepository,
    @Inject(AGENT_CHECKPOINTER) checkpointer: BaseCheckpointSaver,
    @Inject(LLM_SETTINGS) private readonly settings: LlmSettings,
  ) {
    this.graph = buildAgentGraph(tools, checkpointer);
  }

  /**
   * Checks ownership, takes the conversation's turn and stores the student's message. Runs
   * before the response starts, so a 404 or 409 is a normal HTTP error.
   */
  async startTurn(user: User, conversationId: string, content: string): Promise<StartedTurn> {
    const owned = await this.conversationsService.own(user, conversationId);
    const conversation = await this.claim(owned.id);
    try {
      const redaction = redactPii(content, { knownNames: knownNames(user) });
      const studentMessage = await this.conversations.addMessage({
        conversationId: conversation.id,
        role: 'student',
        kind: 'text',
        content,
        redacted: redactedAnything(redaction),
      });
      const turn: TurnContext = {
        conversationId: conversation.id,
        studentId: user.id,
        messageId: studentMessage.id,
        text: redaction.text,
        language: detectLanguage(content),
        ...(user.student?.institution && { institution: user.student.institution }),
      };
      return { conversation, user, studentMessage, turn };
    } catch (error) {
      await this.conversations.releaseTurn(conversation.id);
      throw error;
    }
  }

  /** Runs the turn and yields its events. The run finishes (and frees the turn) even if the client leaves. */
  async *streamTurn(started: StartedTurn): AsyncGenerator<ChatEvent> {
    const { conversation, turn } = started;
    const queue = new EventQueue<ChatEvent>();
    queue.push({ event: 'meta', data: { conversationId: conversation.id, messageId: started.studentMessage.id } });

    const run = (async () => {
      try {
        // A message while a consent is pending means the student moved on: decline quietly.
        if (conversation.pendingConsent) {
          await this.resume(conversation, conversation.pendingConsent.threadId, { decision: 'decline', implicit: true }, turn.language);
          await this.conversations.setPendingConsent(conversation.id, null);
        }
        const { stored } = await this.execute(conversation, conversation.agentThreadId, newTurnInput(turn), turn.language, (text) =>
          queue.push({ event: 'token', data: { text } }),
        );
        const fresh = (await this.conversations.findById(conversation.id))!;
        if (stored?.kind === 'error') {
          queue.push({ event: 'error', data: { message: messageView(stored) } });
        } else {
          queue.push({ event: 'done', data: { message: stored ? messageView(stored) : null, conversation: conversationView(fresh) } });
        }
      } catch (error) {
        this.logger.error(`Turn failed in conversation ${conversation.id}: ${(error as Error).message}`);
        const failed = await this.storeFailure(conversation, turn.language).catch(() => null);
        if (failed) queue.push({ event: 'error', data: { message: messageView(failed) } });
      } finally {
        await this.conversations.releaseTurn(conversation.id).catch(() => undefined);
        queue.end();
      }
    })();

    try {
      yield* queue;
    } finally {
      await run;
    }
  }

  /** The student's answer to the offer to share a request (resumes the paused graph). */
  async consent(user: User, conversationId: string, input: ConversationConsentInput) {
    const owned = await this.conversationsService.own(user, conversationId);
    if (!owned.pendingConsent) throw new ConflictException('The assistant is not waiting for your consent');
    const conversation = await this.claim(owned.id);
    try {
      const pending = conversation.pendingConsent;
      if (!pending) throw new ConflictException('The assistant is not waiting for your consent');
      const language = await this.languageOf(conversation);
      const provider = pending.providers.find((item) => item.id === input.providerId);
      if (input.decision === 'accept' && !provider) {
        throw new ConflictException('Choose one of the services the assistant suggested');
      }
      const scopes = input.scopes ?? ['share_summary'];
      const studentMessage = await this.conversations.addMessage({
        conversationId: conversation.id,
        role: 'student',
        kind: 'consent_reply',
        content:
          input.decision === 'accept'
            ? `I agree to share my request with ${provider!.name} (${scopes.join(', ')}).`
            : 'I do not want my request to be shared.',
      });
      const decision: ConsentDecision = {
        decision: input.decision,
        ...(input.providerId && { providerId: input.providerId }),
        scopes,
      };
      await this.conversations.setPendingConsent(conversation.id, null);
      const { stored } = await this.execute(conversation, pending.threadId, { resume: decision }, language);
      const fresh = (await this.conversations.findById(conversation.id))!;
      return {
        messages: [messageView(studentMessage), ...(stored ? [messageView(stored)] : [])],
        conversation: conversationView(fresh),
      };
    } finally {
      await this.conversations.releaseTurn(conversation.id);
    }
  }

  /** Requests the assistant filed in sensitive categories, waiting for staff to approve the summary. */
  async pendingApprovals(limit = 50) {
    const pending = await this.conversations.listPendingApprovals(limit);
    const requests = await this.requests.findManyByIds(pending.map((item) => item.approval.requestId));
    return {
      items: pending.flatMap(({ approval }) => {
        const request = requests.get(approval.requestId);
        if (!request) return [];
        return [
          {
            ref: approval.ref,
            category: request.category,
            urgency: request.urgency,
            status: request.status,
            title: request.title,
            summary: request.summary ?? null,
            requestedAt: approval.requestedAt,
          },
        ];
      }),
    };
  }

  /** Staff approve (optionally editing the summary) or reject; the paused graph resumes. */
  async decideApproval(staff: User, ref: string, input: AssistantApprovalInput) {
    const taken = await this.conversations.takeApproval(ref);
    if (!taken) throw new NotFoundException('No assistant request waiting for approval with this reference');
    const { approval } = taken;
    let conversation: Conversation | null = null;
    try {
      conversation = await this.claim(taken.conversation.id, APPROVAL_LOCK_ATTEMPTS);
      const language = await this.languageOf(conversation);
      const { stored } = await this.execute(
        conversation,
        approval.threadId,
        {
          resume: {
            decision: input.decision,
            staffId: staff.id,
            ...(input.summary && { summary: input.summary }),
            ...(input.note && { note: input.note }),
          },
        },
        language,
        undefined,
        { throwOnError: true },
      );
      const request = await this.requests.findById(approval.requestId);
      return { ref, decision: input.decision, status: request?.status ?? null, notified: !!stored };
    } catch (error) {
      await this.conversations.restoreApproval(taken.conversation.id, approval);
      throw error;
    } finally {
      if (conversation) await this.conversations.releaseTurn(conversation.id);
    }
  }

  /**
   * Runs the graph on a thread under a fresh token budget and stores its reply. Parks what the
   * graph now waits for (consent on the conversation, staff approval on its own thread).
   */
  private async execute(
    conversation: Conversation,
    threadId: string,
    input: Parameters<typeof runAgent>[2],
    language: ChatLanguage,
    onToken?: (text: string) => void,
    options: { throwOnError?: boolean } = {},
  ): Promise<{ result: RunResult | null; stored: ConversationMessage | null }> {
    const scope = this.tools.beginRun(conversation.id, new TokenBudget(this.settings.turnTokenBudget));
    let result: RunResult;
    try {
      result = await runAgent(this.graph, threadId, input, onToken);
    } catch (error) {
      if (options.throwOnError) throw error;
      this.logger.error(`Agent run failed in conversation ${conversation.id}: ${(error as Error).message}`);
      await this.conversations.rotateThread(conversation.id);
      return { result: null, stored: await this.storeFailure(conversation, language) };
    } finally {
      this.tools.endRun(conversation.id);
    }

    const generation: GenerationRecord = {
      promptVersion: PROMPT_VERSION,
      provider: this.settings.provider,
      chatModel: this.settings.chatModel,
      ...(scope.embeddingUsed && { embeddingModel: this.settings.embeddingModel }),
      calls: scope.records,
    };
    const stored = result.reply ? await this.storeReply(conversation, result.reply, generation) : null;

    if (result.waiting?.type === 'consent') {
      await this.conversations.setPendingConsent(conversation.id, {
        threadId,
        category: result.waiting.category,
        providers: result.waiting.providers,
        requestedAt: new Date(),
      });
    } else if (result.waiting?.type === 'staff_approval') {
      await this.conversations.parkApproval(conversation.id, {
        threadId,
        ref: result.waiting.ref,
        requestId: result.waiting.requestId,
        referralId: result.waiting.referralId,
        requestedAt: new Date(),
      });
    }
    return { result, stored };
  }

  private async resume(conversation: Conversation, threadId: string, decision: ConsentDecision, language: ChatLanguage) {
    return this.execute(conversation, threadId, { resume: decision }, language);
  }

  private storeReply(conversation: Conversation, reply: Reply, generation: GenerationRecord) {
    return this.conversations.addMessage({
      conversationId: conversation.id,
      role: 'assistant',
      kind: reply.kind,
      content: reply.text,
      citations: reply.citations ?? [],
      ...(reply.providers && { providers: reply.providers }),
      ...(reply.requestRef && { requestRef: reply.requestRef }),
      generation,
    });
  }

  private storeFailure(conversation: Conversation, language: ChatLanguage) {
    return this.conversations.addMessage({
      conversationId: conversation.id,
      role: 'assistant',
      kind: 'error',
      content: FAILURE_TEXT[language],
    });
  }

  /** Takes the conversation's turn lease, retrying briefly when asked to; 409 when busy. */
  private async claim(id: string, attempts = 1): Promise<Conversation> {
    for (let attempt = 1; ; attempt++) {
      const claimed = await this.conversations.claimTurn(id, TURN_LEASE_MS);
      if (claimed) return claimed;
      if (attempt >= attempts) throw new ConflictException('The assistant is still answering in this conversation; try again shortly');
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }

  /** The language of the student's latest message. */
  private async languageOf(conversation: Conversation): Promise<ChatLanguage> {
    const recent = await this.conversations.listMessages(conversation.id, 10);
    const last = recent.reverse().find((message) => message.role === 'student' && message.kind === 'text');
    return last ? detectLanguage(last.content) : 'en';
  }
}

function knownNames(user: User): string[] {
  return user.displayName.split(/\s+/).filter((part) => part.length > 1);
}

/** A push/pull queue bridging the graph's callbacks to an async iterator. */
class EventQueue<T> implements AsyncIterable<T> {
  private items: T[] = [];
  private waiting: ((result: IteratorResult<T>) => void) | null = null;
  private ended = false;

  push(item: T) {
    if (this.ended) return;
    if (this.waiting) {
      const resolve = this.waiting;
      this.waiting = null;
      resolve({ value: item, done: false });
    } else {
      this.items.push(item);
    }
  }

  end() {
    this.ended = true;
    if (this.waiting) {
      const resolve = this.waiting;
      this.waiting = null;
      resolve({ value: undefined as never, done: true });
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: () => {
        if (this.items.length) return Promise.resolve({ value: this.items.shift()!, done: false });
        if (this.ended) return Promise.resolve({ value: undefined as never, done: true });
        return new Promise((resolve) => (this.waiting = resolve));
      },
    };
  }
}

import {
  Annotation,
  END,
  interrupt,
  START,
  StateGraph,
  type BaseCheckpointSaver,
  type LangGraphRunnableConfig,
} from '@langchain/langgraph';
import { randomUUID } from 'node:crypto';
import type { MessageKind, ProviderSuggestion } from '../conversations/conversation.types.js';
import type { Citation } from '../knowledge/retrieval.service.js';
import type { ConsentScope } from '../response/response.types.js';
import type { ChatTurn } from '../llm/llm.types.js';
import type { Intent } from '../llm/tasks.js';
import type { Urgency } from '../network/network.types.js';
import type { ChatLanguage } from './language.js';
import type { SafetyVerdict } from './safety.js';

/**
 * The assistant as a LangGraph graph (plan §5.2):
 *
 *   safety_check ─crisis→ crisis_response → END (automation stops; a person takes over)
 *        └→ classify ─question/other→ answer → END (grounded, cited, or "I don't know")
 *                    ─track_status→ track_status → END
 *                    ─request_help→ suggest_providers ─none→ END (how to reach a person)
 *                                        └→ offer_consent → await_consent ⟂ (interrupt: student)
 *                                              ─declined→ consent_declined → END
 *                                              └→ create_request ─low sensitivity→ share_request → END
 *                                                                └─sensitive→ await_approval ⟂ (interrupt: staff)
 *                                                                      ─approved→ share_request → END
 *                                                                      └→ approval_rejected → END
 *
 * Nodes never touch the database: they call `AgentTools`, which go through the Nest services.
 * State is checkpointed in MongoDB and holds redacted text and ids only, never the student's
 * own words (those stay encrypted in `conversation_messages`).
 */

export interface TurnContext {
  conversationId: string;
  studentId: string;
  /** The student's message that started this run (stored, encrypted). */
  messageId: string;
  /** Its text with personal data redacted. */
  text: string;
  /**
   * Earlier messages of the conversation, redacted like `text` (src/agent/history.ts), for the
   * safety, classify and summary steps, and to complete a follow-up question before the search. Picked from the stored conversation when the turn starts.
   */
  history?: ChatTurn[];
  language: ChatLanguage;
  /** The student's institution, to search its knowledge (and the shared documents). */
  institution?: string;
  /** Where the student is talking (recorded with their consent). Default: web. */
  channel?: 'web' | 'whatsapp';
}

export interface Classification {
  category: string | null;
  categoryLabel?: string;
  /** high or critical: the drafted summary needs staff approval before it is shared. */
  sensitive: boolean;
  urgency: Urgency;
  intent: Intent;
}

export interface CreatedRequest {
  ref: string;
  requestId: string;
  referralId: string;
  providerName: string;
}

export interface ConsentDecision {
  decision: 'accept' | 'decline';
  providerId?: string;
  scopes?: ConsentScope[];
  /** The student moved on without answering: decline without a reply. */
  implicit?: boolean;
}

export interface ApprovalDecision {
  decision: 'approve' | 'reject';
  staffId: string;
  /** An edited summary to share instead of the draft. */
  summary?: string;
  note?: string;
}

export interface Reply {
  id: string;
  kind: MessageKind;
  text: string;
  citations?: Citation[];
  providers?: ProviderSuggestion[];
  requestRef?: string;
  /** Set when the graph now waits for someone. */
  waitingFor?: 'consent' | 'staff_approval';
}

/** What the graph's nodes may do. Implemented by AgentToolsService (and by fakes in tests). */
export interface AgentTools {
  safetyCheck(turn: TurnContext): Promise<SafetyVerdict>;
  /** Opens (once per conversation) an escalated request for people to follow up. */
  escalateCrisis(turn: TurnContext, verdict: SafetyVerdict): Promise<{ ref?: string }>;
  classify(turn: TurnContext): Promise<Classification>;
  /** A grounded answer; streams its text through `onToken` as it is written. */
  answer(turn: TurnContext, onToken: (text: string) => void): Promise<{ grounded: boolean; text: string; citations: Citation[] }>;
  trackStatus(turn: TurnContext): Promise<string>;
  suggestProviders(turn: TurnContext, category: string): Promise<ProviderSuggestion[]>;
  /** Drafts the summary, files the request and proposes the referral (nothing shared yet). */
  createRequest(
    turn: TurnContext,
    input: { classification: Classification; providerId: string },
  ): Promise<CreatedRequest>;
  /** Plan step `schedule_follow_up`: a check-in with the student later (FollowUpsService). Never throws. */
  scheduleFollowUp(turn: TurnContext, request: CreatedRequest): Promise<void>;
  /** Records the student's consent and sends the referral (CaseWorkflow.grantConsent). */
  shareRequest(turn: TurnContext, request: CreatedRequest, scopes: ConsentScope[], summary?: string): Promise<void>;
  /** Cancels the proposed referral (staff did not approve). */
  cancelReferral(turn: TurnContext, request: CreatedRequest, actorId: string): Promise<void>;
  /** Fixed texts in the student's language. */
  text(key: CannedText, language: ChatLanguage, values?: Record<string, string>): string;
}

export type CannedText =
  | 'crisis'
  | 'clarify_category'
  | 'no_provider'
  | 'offer_providers'
  | 'consent_declined'
  | 'request_created_review'
  | 'request_shared'
  | 'approval_rejected';

export const AgentState = Annotation.Root({
  turn: Annotation<TurnContext>(),
  safety: Annotation<SafetyVerdict | null>({ reducer: (_, next) => next, default: () => null }),
  classification: Annotation<Classification | null>({ reducer: (_, next) => next, default: () => null }),
  providers: Annotation<ProviderSuggestion[]>({ reducer: (_, next) => next, default: () => [] }),
  consent: Annotation<ConsentDecision | null>({ reducer: (_, next) => next, default: () => null }),
  request: Annotation<CreatedRequest | null>({ reducer: (_, next) => next, default: () => null }),
  approval: Annotation<ApprovalDecision | null>({ reducer: (_, next) => next, default: () => null }),
  reply: Annotation<Reply | null>({ reducer: (_, next) => next, default: () => null }),
});
export type AgentStateValue = typeof AgentState.State;

/** What an interrupt asks for (read by AgentService from the paused state). */
export type InterruptPayload =
  | { type: 'consent'; providers: ProviderSuggestion[]; category: string }
  | { type: 'staff_approval'; ref: string; requestId: string; referralId: string };

const reply = (fields: Omit<Reply, 'id'>): Reply => ({ id: randomUUID(), ...fields });

/** The streaming writer of the run, when the caller streams in `custom` mode. */
const tokenWriter = (config: LangGraphRunnableConfig) => (text: string) => config.writer?.({ type: 'token', text });

export function buildAgentGraph(tools: AgentTools, checkpointer: BaseCheckpointSaver) {
  const graph = new StateGraph(AgentState)
    .addNode('safety_check', async (state) => ({ safety: await tools.safetyCheck(state.turn) }))
    .addNode('crisis_response', async (state) => {
      const { ref } = await tools.escalateCrisis(state.turn, state.safety!);
      return { reply: reply({ kind: 'crisis', text: tools.text('crisis', state.turn.language), ...(ref && { requestRef: ref }) }) };
    })
    .addNode('classify', async (state) => ({ classification: await tools.classify(state.turn) }))
    .addNode('answer', async (state, config) => {
      const result = await tools.answer(state.turn, tokenWriter(config));
      return {
        reply: reply({ kind: result.grounded ? 'answer' : 'no_answer', text: result.text, citations: result.citations }),
      };
    })
    .addNode('track_status', async (state) => ({
      reply: reply({ kind: 'status', text: await tools.trackStatus(state.turn) }),
    }))
    .addNode('suggest_providers', async (state) => {
      const category = state.classification?.category;
      if (!category) {
        return { providers: [], reply: reply({ kind: 'clarify', text: tools.text('clarify_category', state.turn.language) }) };
      }
      const providers = await tools.suggestProviders(state.turn, category);
      if (!providers.length) {
        return { providers, reply: reply({ kind: 'no_answer', text: tools.text('no_provider', state.turn.language) }) };
      }
      return { providers };
    })
    .addNode('offer_consent', async (state) => ({
      reply: reply({
        kind: 'consent_request',
        text: tools.text('offer_providers', state.turn.language, {
          providers: state.providers.map((provider, i) => `${i + 1}. ${provider.name}`).join('\n'),
          category: state.classification?.categoryLabel ?? state.classification?.category ?? '',
        }),
        providers: state.providers,
        waitingFor: 'consent',
      }),
    }))
    .addNode('await_consent', (state) => {
      const decision = interrupt<InterruptPayload, ConsentDecision>({
        type: 'consent',
        providers: state.providers,
        category: state.classification?.category ?? '',
      });
      // Only a provider that was offered counts.
      const offered = state.providers.some((provider) => provider.id === decision.providerId);
      const accepted = decision.decision === 'accept' && offered;
      return { consent: accepted ? decision : { ...decision, decision: 'decline' as const } };
    })
    .addNode('consent_declined', (state) => ({
      reply: state.consent?.implicit
        ? null
        : reply({ kind: 'request_not_shared', text: tools.text('consent_declined', state.turn.language) }),
    }))
    .addNode('create_request', async (state) => {
      const request = await tools.createRequest(state.turn, {
        classification: state.classification!,
        providerId: state.consent!.providerId!,
      });
      await tools.scheduleFollowUp(state.turn, request);
      if (!state.classification!.sensitive) return { request };
      return {
        request,
        reply: reply({
          kind: 'request_created',
          text: tools.text('request_created_review', state.turn.language, { ref: request.ref, provider: request.providerName }),
          requestRef: request.ref,
          waitingFor: 'staff_approval',
        }),
      };
    })
    .addNode('await_approval', (state) => {
      const decision = interrupt<InterruptPayload, ApprovalDecision>({
        type: 'staff_approval',
        ref: state.request!.ref,
        requestId: state.request!.requestId,
        referralId: state.request!.referralId,
      });
      return { approval: decision };
    })
    .addNode('share_request', async (state) => {
      const scopes = state.consent?.scopes?.length ? state.consent.scopes : (['share_summary'] as ConsentScope[]);
      await tools.shareRequest(state.turn, state.request!, scopes, state.approval?.summary);
      return {
        reply: reply({
          kind: 'request_shared',
          text: tools.text('request_shared', state.turn.language, { ref: state.request!.ref, provider: state.request!.providerName }),
          requestRef: state.request!.ref,
        }),
      };
    })
    .addNode('approval_rejected', async (state) => {
      await tools.cancelReferral(state.turn, state.request!, state.approval!.staffId);
      return {
        reply: reply({
          kind: 'request_not_shared',
          text: tools.text('approval_rejected', state.turn.language, { ref: state.request!.ref, provider: state.request!.providerName }),
          requestRef: state.request!.ref,
        }),
      };
    })
    .addEdge(START, 'safety_check')
    .addConditionalEdges('safety_check', (state) => (state.safety?.crisis ? 'crisis_response' : 'classify'), [
      'crisis_response',
      'classify',
    ])
    .addEdge('crisis_response', END)
    .addConditionalEdges(
      'classify',
      (state) => {
        switch (state.classification?.intent) {
          case 'request_help':
            return 'suggest_providers';
          case 'track_status':
            return 'track_status';
          default:
            return 'answer';
        }
      },
      ['suggest_providers', 'track_status', 'answer'],
    )
    .addEdge('answer', END)
    .addEdge('track_status', END)
    .addConditionalEdges('suggest_providers', (state) => (state.providers.length ? 'offer_consent' : END), [
      'offer_consent',
      END,
    ])
    .addEdge('offer_consent', 'await_consent')
    .addConditionalEdges(
      'await_consent',
      (state) => (state.consent?.decision === 'accept' ? 'create_request' : 'consent_declined'),
      ['create_request', 'consent_declined'],
    )
    .addEdge('consent_declined', END)
    .addConditionalEdges(
      'create_request',
      (state) => (state.classification?.sensitive ? 'await_approval' : 'share_request'),
      ['await_approval', 'share_request'],
    )
    .addConditionalEdges(
      'await_approval',
      (state) => (state.approval?.decision === 'approve' ? 'share_request' : 'approval_rejected'),
      ['share_request', 'approval_rejected'],
    )
    .addEdge('share_request', END)
    .addEdge('approval_rejected', END);

  return graph.compile({ checkpointer });
}

export type AgentGraph = ReturnType<typeof buildAgentGraph>;

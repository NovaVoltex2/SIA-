import type { Citation } from '../knowledge/retrieval.service.js';
import type { LlmCallRecord } from '../llm/llm.types.js';

/**
 * Conversations between a student and the assistant, whatever the channel (web chat now,
 * WhatsApp in Phase 4). Message text is encrypted at rest; the agent's own state lives in
 * `agent_checkpoints` (LangGraph) and holds redacted text and ids only.
 */

export const CONVERSATION_CHANNELS = ['web', 'whatsapp'] as const;
export type ConversationChannel = (typeof CONVERSATION_CHANNELS)[number];

export const CONVERSATION_STATUSES = ['open', 'closed'] as const;
export type ConversationStatus = (typeof CONVERSATION_STATUSES)[number];

export const MESSAGE_ROLES = ['student', 'assistant', 'staff', 'system'] as const;
export type MessageRole = (typeof MESSAGE_ROLES)[number];

/** What an assistant (or student) message is, so clients can render it. */
export const MESSAGE_KINDS = [
  'text', // a student's message
  'answer', // grounded answer with citations
  'no_answer', // "I don't know", with how to reach a person
  'crisis', // emergency guidance; automation stops
  'clarify', // the assistant asks for more detail
  'consent_request', // suggested providers, waiting for the student's consent
  'consent_reply', // the student's consent decision
  'request_created', // a request was filed (and is waiting for staff review, if sensitive)
  'request_shared', // the request was sent to the provider
  'request_not_shared', // declined by the student, or not approved by staff
  'status', // the student's requests and their statuses
  'error', // the assistant failed; the student is told how to reach a person
] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];

/** A provider the assistant suggests (verified, accepting referrals, matching the category). */
export interface ProviderSuggestion {
  id: string;
  name: string;
  type: string;
}

/** Waiting for the student's consent to share a request with one of `providers`. */
export interface PendingConsent {
  threadId: string;
  category: string;
  providers: ProviderSuggestion[];
  requestedAt: Date;
}

/** A request the agent filed in a sensitive category, waiting for staff approval of its summary. */
export interface PendingApproval {
  threadId: string;
  ref: string;
  requestId: string;
  referralId: string;
  requestedAt: Date;
}

/** Model calls behind an assistant message, with the prompt version (plan §5.2, §6). */
export interface GenerationRecord {
  promptVersion: string;
  provider: string;
  chatModel: string;
  embeddingModel?: string;
  calls: LlmCallRecord[];
}

export interface Conversation {
  id: string;
  studentId: string;
  channel: ConversationChannel;
  status: ConversationStatus;
  title?: string;
  /** LangGraph thread of the current exchange (a parked staff approval keeps its own). */
  agentThreadId: string;
  pendingConsent?: PendingConsent;
  pendingApprovals: PendingApproval[];
  /** The escalated request opened for a crisis message (one per conversation). */
  crisisRequestRef?: string;
  lastMessageAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface ConversationMessage {
  id: string;
  conversationId: string;
  role: MessageRole;
  kind: MessageKind;
  /** Decrypted on read. */
  content: string;
  citations: Citation[];
  providers?: ProviderSuggestion[];
  requestRef?: string;
  /** Whether personal data was removed from this (student) message before any model saw it. */
  redacted?: boolean;
  generation?: GenerationRecord;
  createdAt: Date;
}

/** Events (ids only). */
export const ConversationEvents = {
  created: 'conversation.created',
  crisisDetected: 'conversation.crisis_detected',
  requestCreated: 'conversation.request_created',
} as const;

export interface ConversationEventPayload {
  conversationId: string;
  studentId: string;
  requestId?: string;
  ref?: string;
}

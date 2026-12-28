import type { Conversation, ConversationMessage } from './conversation.types.js';

/** What the student sees of a conversation: no thread ids, locks or staff-approval internals. */
export function conversationView(conversation: Conversation) {
  return {
    id: conversation.id,
    channel: conversation.channel,
    status: conversation.status,
    ...(conversation.title && { title: conversation.title }),
    ...(conversation.pendingConsent && {
      pendingConsent: {
        category: conversation.pendingConsent.category,
        providers: conversation.pendingConsent.providers,
      },
    }),
    awaitingStaffReview: conversation.pendingApprovals.map((approval) => approval.ref),
    lastMessageAt: conversation.lastMessageAt,
    createdAt: conversation.createdAt,
  };
}

/** A message as the student sees it: model and prompt details stay internal. */
export function messageView(message: ConversationMessage) {
  return {
    id: message.id,
    role: message.role,
    kind: message.kind,
    content: message.content,
    citations: message.citations.map((citation) => ({
      n: citation.n,
      documentId: citation.documentId,
      title: citation.title,
      chunkIndex: citation.chunkIndex,
      ...(citation.page !== undefined && { page: citation.page }),
      ...(citation.heading && { heading: citation.heading }),
    })),
    ...(message.providers && { providers: message.providers }),
    ...(message.requestRef && { requestRef: message.requestRef }),
    createdAt: message.createdAt,
  };
}

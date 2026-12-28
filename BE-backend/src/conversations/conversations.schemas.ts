import { z } from 'zod';
import { CONSENT_SCOPES } from '../response/response.types.js';
import { objectId } from '../users/users.schemas.js';

export const MAX_MESSAGE_LENGTH = 4000;

export const createConversationSchema = z.strictObject({
  title: z.string().trim().min(1).max(120).optional(),
});
export type CreateConversationInput = z.infer<typeof createConversationSchema>;

export const conversationListQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: objectId.optional(),
});
export type ConversationListQuery = z.infer<typeof conversationListQuerySchema>;

export const messageListQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  /** Older messages than this id (for scrolling back). */
  before: objectId.optional(),
});
export type MessageListQuery = z.infer<typeof messageListQuerySchema>;

export const sendMessageSchema = z.strictObject({
  content: z.string().trim().min(1).max(MAX_MESSAGE_LENGTH),
});
export type SendMessageInput = z.infer<typeof sendMessageSchema>;

/** The student's answer to the assistant's offer to share a request with a provider. */
export const conversationConsentSchema = z
  .strictObject({
    decision: z.enum(['accept', 'decline']),
    providerId: objectId.optional(),
    scopes: z
      .array(z.enum(CONSENT_SCOPES))
      .min(1)
      .max(CONSENT_SCOPES.length)
      .transform((value) => [...new Set(value)])
      .optional(),
  })
  .refine((value) => value.decision === 'decline' || !!value.providerId, {
    message: 'providerId is required to accept',
    path: ['providerId'],
  })
  .refine((value) => value.decision === 'decline' || !value.scopes || value.scopes.includes('share_summary'), {
    message: 'scopes must include share_summary',
    path: ['scopes'],
  });
export type ConversationConsentInput = z.infer<typeof conversationConsentSchema>;

/** Staff decision on a summary the assistant drafted in a sensitive category. */
export const assistantApprovalSchema = z.strictObject({
  decision: z.enum(['approve', 'reject']),
  /** An edited summary to share instead of the draft. */
  summary: z.string().trim().min(10).max(2000).optional(),
  note: z.string().trim().min(1).max(500).optional(),
});
export type AssistantApprovalInput = z.infer<typeof assistantApprovalSchema>;

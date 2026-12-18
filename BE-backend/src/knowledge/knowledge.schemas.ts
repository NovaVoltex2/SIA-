import { z } from 'zod';
import { objectId } from '../users/users.schemas.js';
import {
  ALL_INSTITUTIONS,
  KNOWLEDGE_CONTENT_TYPES,
  KNOWLEDGE_LANGUAGES,
  KNOWLEDGE_STATUSES,
  MAX_KNOWLEDGE_BYTES,
} from './knowledge.types.js';

const text = (max: number) => z.string().trim().min(1).max(max);
/** `all`, or an institution code such as `ub` (University of Buea). */
const institution = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'must be a short code such as ub, or all');

const file = {
  filename: text(255),
  contentType: z.enum(KNOWLEDGE_CONTENT_TYPES, { error: `must be one of: ${KNOWLEDGE_CONTENT_TYPES.join(', ')}` }),
  size: z.number().int().min(1, 'the file is empty').max(MAX_KNOWLEDGE_BYTES, `must be at most ${MAX_KNOWLEDGE_BYTES} bytes`),
};

const metadata = {
  title: text(200),
  source: text(200),
  institution: institution.default(ALL_INSTITUTIONS),
  language: z.enum(KNOWLEDGE_LANGUAGES),
  tags: z
    .array(z.string().trim().toLowerCase().min(1).max(40))
    .max(20)
    .default([])
    .transform((tags) => [...new Set(tags)]),
};

export const knowledgeUploadSchema = z.strictObject({ ...metadata, ...file });
export type KnowledgeUploadInput = z.infer<typeof knowledgeUploadSchema>;

export const knowledgeNewVersionSchema = z.strictObject(file);
export type KnowledgeNewVersionInput = z.infer<typeof knowledgeNewVersionSchema>;

export const knowledgeUpdateSchema = z
  .strictObject({
    title: metadata.title.optional(),
    source: metadata.source.optional(),
    institution: institution.optional(),
    language: metadata.language.optional(),
    tags: z.array(z.string().trim().toLowerCase().min(1).max(40)).max(20).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'nothing to change' });
export type KnowledgeUpdateInput = z.infer<typeof knowledgeUpdateSchema>;

export const knowledgeListQuerySchema = z.object({
  status: z.enum(KNOWLEDGE_STATUSES).optional(),
  published: z.stringbool().optional(),
  institution: institution.optional(),
  language: z.enum(KNOWLEDGE_LANGUAGES).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: objectId.optional(),
});
export type KnowledgeListQuery = z.infer<typeof knowledgeListQuerySchema>;

/** Admin preview of retrieval: what the assistant would find for a question. */
export const knowledgeSearchSchema = z.strictObject({
  query: text(1000),
  institution: institution.optional(),
  language: z.enum(KNOWLEDGE_LANGUAGES).optional(),
  k: z.number().int().min(1).max(20).default(5),
  /** Include unpublished documents (to check a document before publishing it). */
  includeUnpublished: z.boolean().default(false),
});
export type KnowledgeSearchInput = z.infer<typeof knowledgeSearchSchema>;

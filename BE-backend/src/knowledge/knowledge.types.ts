/**
 * SIA Intelligence knowledge base: verified institutional documents (rules, procedures, service
 * guides) that admins upload and publish. The assistant answers only from published ones.
 */

export const KNOWLEDGE_CONTENT_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', // .docx
  'text/plain',
  'text/markdown',
] as const;
export type KnowledgeContentType = (typeof KNOWLEDGE_CONTENT_TYPES)[number];

export const KNOWLEDGE_LANGUAGES = ['en', 'fr'] as const;
export type KnowledgeLanguage = (typeof KNOWLEDGE_LANGUAGES)[number];

/** Documents that apply to every institution use this value. */
export const ALL_INSTITUTIONS = 'all';

/** 20 MiB per document. */
export const MAX_KNOWLEDGE_BYTES = 20 * 1024 * 1024;
export const KNOWLEDGE_UPLOAD_URL_TTL_MS = 10 * 60 * 1000;

export const KNOWLEDGE_STATUSES = [
  'pending', // upload URL issued, file not confirmed yet
  'uploaded', // file checked; waiting for ingestion
  'processing', // being extracted, chunked and embedded
  'ready', // chunks stored: may be published
  'failed', // ingestion failed (see `error`); re-ingest to retry
] as const;
export type KnowledgeStatus = (typeof KNOWLEDGE_STATUSES)[number];

/** A processing claim older than this is considered abandoned (crashed worker) and may be retaken. */
export const STALE_PROCESSING_MS = 10 * 60 * 1000;
/** Times a stalled document is scheduled again before it is marked `failed`. */
export const MAX_INGESTION_SWEEPS = 3;

/** Chunk size and overlap, in estimated tokens (plan Phase 3: ~800 with overlap). */
export const CHUNK_TARGET_TOKENS = 800;
export const CHUNK_OVERLAP_TOKENS = 100;
/** Chunks embedded per model call. */
export const EMBED_BATCH_SIZE = 32;

/** The Atlas Vector Search index on `knowledge_chunks.embedding` for one vector size. */
export const vectorIndexName = (dimensions: number) => `knowledge_chunks_embedding_${dimensions}`;

/** What is embedded for a chunk: its title and heading carry much of its meaning. */
export function chunkEmbeddingText(chunk: { title: string; heading?: string; text: string }): string {
  return [chunk.title, chunk.heading, chunk.text].filter(Boolean).join('\n');
}

export interface KnowledgeDocument {
  id: string;
  title: string;
  /** Who issued it, e.g. "Registry, University of Buea" or "Student handbook 2026". */
  source: string;
  /** Institution it applies to, or `all`. */
  institution: string;
  language: KnowledgeLanguage;
  tags: string[];
  filename: string;
  contentType: KnowledgeContentType;
  size: number;
  /** Server-generated: `knowledge/<id>/v<version>/<uuid>`. */
  objectKey: string;
  /** Starts at 1; a replacement file makes a new version. */
  version: number;
  status: KnowledgeStatus;
  published: boolean;
  publishedAt?: Date;
  publishedBy?: string;
  /** The version the stored chunks come from. */
  ingestedVersion?: number;
  chunkCount: number;
  /** The embedding model that produced the chunks (see /admin/ai/embeddings to change it). */
  embeddingModel?: string;
  /** Why ingestion failed; fixed wording, no document content. */
  error?: string;
  uploadedBy: string;
  processingStartedAt?: Date;
  readyAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface KnowledgeChunk {
  id: string;
  documentId: string;
  documentVersion: number;
  /** Position in the document, from 0. */
  index: number;
  text: string;
  /** First and last page (PDF). */
  page?: number;
  pageEnd?: number;
  /** Nearest heading above the chunk (DOCX, Markdown). */
  heading?: string;
  title: string;
  institution: string;
  language: KnowledgeLanguage;
  published: boolean;
}

/** Events (ids only) for the audit log. */
export const KnowledgeEvents = {
  ingested: 'knowledge.ingested',
  ingestionFailed: 'knowledge.ingestion_failed',
} as const;

export interface KnowledgeEventPayload {
  documentId: string;
  version: number;
  chunkCount?: number;
}

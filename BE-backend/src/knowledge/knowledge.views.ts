import type { ChunkHit } from './knowledge-chunks.repository.js';
import type { KnowledgeDocument } from './knowledge.types.js';

/** What admins see of a document: everything but the object keys and ingestion internals. */
export function knowledgeDocumentView(document: KnowledgeDocument) {
  return {
    id: document.id,
    title: document.title,
    source: document.source,
    institution: document.institution,
    language: document.language,
    tags: document.tags,
    filename: document.filename,
    contentType: document.contentType,
    size: document.size,
    version: document.version,
    status: document.status,
    published: document.published,
    ...(document.publishedAt && { publishedAt: document.publishedAt }),
    ...(document.ingestedVersion !== undefined && { ingestedVersion: document.ingestedVersion }),
    chunkCount: document.chunkCount,
    ...(document.embeddingModel && { embeddingModel: document.embeddingModel }),
    ...(document.error && { error: document.error }),
    ...(document.readyAt && { readyAt: document.readyAt }),
    createdAt: document.createdAt,
    updatedAt: document.updatedAt,
  };
}

export function chunkHitView(hit: ChunkHit) {
  return {
    documentId: hit.documentId,
    title: hit.title,
    chunkIndex: hit.index,
    ...(hit.page !== undefined && { page: hit.page }),
    ...(hit.pageEnd !== undefined && hit.pageEnd !== hit.page && { pageEnd: hit.pageEnd }),
    ...(hit.heading && { heading: hit.heading }),
    institution: hit.institution,
    language: hit.language,
    published: hit.published,
    score: Math.round(hit.score * 10_000) / 10_000,
    text: hit.text,
  };
}

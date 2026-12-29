import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import {
  KNOWLEDGE_CONTENT_TYPES,
  KNOWLEDGE_LANGUAGES,
  KNOWLEDGE_STATUSES,
  type KnowledgeContentType,
  type KnowledgeLanguage,
  type KnowledgeStatus,
} from './knowledge.types.js';

@Schema({ collection: 'knowledge_documents', timestamps: true })
export class KnowledgeDocumentEntity {
  @Prop({ type: String, required: true, trim: true })
  title: string;

  @Prop({ type: String, required: true, trim: true })
  source: string;

  @Prop({ type: String, required: true })
  institution: string;

  @Prop({ type: String, enum: KNOWLEDGE_LANGUAGES, required: true })
  language: KnowledgeLanguage;

  @Prop({ type: [String], default: [] })
  tags: string[];

  @Prop({ type: String, required: true })
  filename: string;

  @Prop({ type: String, enum: KNOWLEDGE_CONTENT_TYPES, required: true })
  contentType: KnowledgeContentType;

  @Prop({ type: Number, required: true, min: 1 })
  size: number;

  @Prop({ type: String, required: true, unique: true })
  objectKey: string;

  /** The file of the previous version, deleted once the new one is confirmed. */
  @Prop({ type: String })
  previousObjectKey?: string;

  @Prop({ type: Number, required: true, min: 1 })
  version: number;

  @Prop({ type: String, enum: KNOWLEDGE_STATUSES, required: true })
  status: KnowledgeStatus;

  @Prop({ type: Boolean, required: true, default: false })
  published: boolean;

  @Prop({ type: Date })
  publishedAt?: Date;

  @Prop({ type: String })
  publishedBy?: string;

  @Prop({ type: Number })
  ingestedVersion?: number;

  /** Marks one ingestion run, so a slow, superseded run can't overwrite a newer one. */
  @Prop({ type: String })
  ingestRun?: string;

  @Prop({ type: Number, required: true, default: 0 })
  chunkCount: number;

  @Prop({ type: String })
  embeddingModel?: string;

  @Prop({ type: String })
  error?: string;

  @Prop({ type: String, required: true })
  uploadedBy: string;

  @Prop({ type: Date })
  processingStartedAt?: Date;

  /** Times it was scheduled again after stalling; cleared when a run ends. */
  @Prop({ type: Number })
  sweeps?: number;

  @Prop({ type: Date })
  readyAt?: Date;

  createdAt: Date;
  updatedAt: Date;
}
export const KnowledgeDocumentSchema = SchemaFactory.createForClass(KnowledgeDocumentEntity);
KnowledgeDocumentSchema.index({ status: 1, _id: -1 });
KnowledgeDocumentSchema.index({ published: 1, institution: 1, _id: -1 });

@Schema({ collection: 'knowledge_chunks', timestamps: true })
export class KnowledgeChunkEntity {
  @Prop({ type: String, required: true })
  documentId: string;

  @Prop({ type: Number, required: true })
  documentVersion: number;

  @Prop({ type: String, required: true })
  ingestRun: string;

  @Prop({ type: Number, required: true })
  index: number;

  @Prop({ type: String, required: true })
  text: string;

  /** Atlas Vector Search index `knowledge_chunks_embedding_<size>` (EmbeddingSpacesService). */
  @Prop({ type: [Number], required: true })
  embedding: number[];

  /**
   * What made the vector: `<provider>/<model>@<dimensions>#<version>`. A chunk has one row per
   * embedding model kept; vectors are only ever compared within the same space.
   */
  @Prop({ type: String })
  embeddingSpace?: string;

  @Prop({ type: Number })
  page?: number;

  @Prop({ type: Number })
  pageEnd?: number;

  @Prop({ type: String })
  heading?: string;

  /** Copied from the document, for citations and vector-search filters. */
  @Prop({ type: String, required: true })
  title: string;

  @Prop({ type: String, required: true })
  institution: string;

  @Prop({ type: String, enum: KNOWLEDGE_LANGUAGES, required: true })
  language: KnowledgeLanguage;

  @Prop({ type: Boolean, required: true })
  published: boolean;

  @Prop({ type: Number, required: true })
  tokenCount: number;
}
export const KnowledgeChunkSchema = SchemaFactory.createForClass(KnowledgeChunkEntity);
KnowledgeChunkSchema.index({ documentId: 1, ingestRun: 1, index: 1, embeddingSpace: 1 }, { unique: true });

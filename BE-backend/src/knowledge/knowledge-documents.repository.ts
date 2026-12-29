import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, type QueryFilter } from 'mongoose';
import { KnowledgeDocumentEntity } from './knowledge.schema.js';
import {
  MAX_INGESTION_SWEEPS,
  STALE_PROCESSING_MS,
  type KnowledgeContentType,
  type KnowledgeDocument,
  type KnowledgeLanguage,
  type KnowledgeStatus,
} from './knowledge.types.js';

export interface NewKnowledgeDocument {
  title: string;
  source: string;
  institution: string;
  language: KnowledgeLanguage;
  tags: string[];
  filename: string;
  contentType: KnowledgeContentType;
  size: number;
  objectKey: string;
  uploadedBy: string;
}

export type KnowledgeDocumentChanges = Partial<Pick<KnowledgeDocument, 'title' | 'source' | 'institution' | 'language' | 'tags'>>;

export interface KnowledgeDocumentQuery {
  status?: KnowledgeStatus;
  published?: boolean;
  institution?: string;
  language?: KnowledgeLanguage;
  limit: number;
  cursor?: string;
}

type Row = KnowledgeDocumentEntity & { _id: { toString(): string } };

/** The `knowledge_documents` collection. */
@Injectable()
export class KnowledgeDocumentsRepository implements OnModuleInit {
  constructor(@InjectModel(KnowledgeDocumentEntity.name) private readonly documents: Model<KnowledgeDocumentEntity>) {}

  async onModuleInit() {
    await this.documents.createIndexes();
  }

  /** Version 1, `pending` until the upload is confirmed. */
  async create(data: NewKnowledgeDocument, id?: string): Promise<KnowledgeDocument> {
    const doc = await this.documents.create({
      ...(id && { _id: id }),
      ...data,
      version: 1,
      status: 'pending',
      published: false,
      chunkCount: 0,
    });
    return toDocument(doc.toObject() as Row);
  }

  async findById(id: string): Promise<KnowledgeDocument | null> {
    if (!isValidObjectId(id)) return null;
    const row = await this.documents.findById(id).lean<Row>();
    return row ? toDocument(row) : null;
  }

  /** The previous version's file, deleted once the new one is confirmed. */
  async previousObjectKey(id: string): Promise<string | undefined> {
    const row = await this.documents.findById(id, { previousObjectKey: 1 }).lean<Row>();
    return row?.previousObjectKey;
  }

  /** Newest first, paged by id. */
  async list(query: KnowledgeDocumentQuery): Promise<{ items: KnowledgeDocument[]; nextCursor: string | null }> {
    const filter: QueryFilter<KnowledgeDocumentEntity> = {};
    if (query.status) filter.status = query.status;
    if (query.published !== undefined) filter.published = query.published;
    if (query.institution) filter.institution = query.institution;
    if (query.language) filter.language = query.language;
    if (query.cursor && isValidObjectId(query.cursor)) filter._id = { $lt: query.cursor };
    const rows = await this.documents.find(filter).sort({ _id: -1 }).limit(query.limit + 1).lean<Row[]>();
    const page = rows.slice(0, query.limit);
    return {
      items: page.map(toDocument),
      nextCursor: rows.length > query.limit ? page[page.length - 1]._id.toString() : null,
    };
  }

  async update(id: string, changes: KnowledgeDocumentChanges): Promise<KnowledgeDocument | null> {
    return this.findAndUpdate({ _id: id }, { $set: changes });
  }

  /** A replacement file: next version, back to `pending`; the old file is remembered for deletion. */
  async newVersion(
    id: string,
    file: Pick<KnowledgeDocument, 'filename' | 'contentType' | 'size' | 'objectKey'>,
    by: string,
  ): Promise<KnowledgeDocument | null> {
    const current = await this.findById(id);
    if (!current) return null;
    return this.findAndUpdate(
      { _id: id, version: current.version, status: { $ne: 'processing' } },
      {
        $set: { ...file, status: 'pending', uploadedBy: by, previousObjectKey: current.objectKey },
        $inc: { version: 1 },
        $unset: { error: '', sweeps: '' },
      },
    );
  }

  /** Moves the status only if it is still one of `from`. */
  async transition(
    id: string,
    from: readonly KnowledgeStatus[],
    to: KnowledgeStatus,
    set: Record<string, unknown> = {},
    unset: string[] = [],
  ): Promise<KnowledgeDocument | null> {
    return this.findAndUpdate(
      { _id: id, status: { $in: [...from] } },
      {
        $set: { status: to, ...set },
        ...(unset.length && { $unset: Object.fromEntries(unset.map((field) => [field, ''])) }),
      },
    );
  }

  /**
   * Claims the document for one ingestion run: `uploaded`, or `processing` abandoned for longer
   * than STALE_PROCESSING_MS. Of two concurrent claims, one wins; the other gets null.
   */
  async claimForIngestion(id: string, run: string, now = new Date()): Promise<KnowledgeDocument | null> {
    if (!isValidObjectId(id)) return null;
    return this.findAndUpdate(
      {
        _id: id,
        $or: [
          { status: 'uploaded' },
          { status: 'processing', processingStartedAt: { $lt: new Date(now.getTime() - STALE_PROCESSING_MS) } },
        ],
      },
      { $set: { status: 'processing', ingestRun: run, processingStartedAt: now }, $unset: { error: '' } },
    );
  }

  /** Ends a run, if it is still the current one. */
  async finishIngestion(
    id: string,
    run: string,
    result: { status: 'ready'; version: number; chunkCount: number; embeddingModel: string } | { status: 'failed'; error: string },
  ): Promise<KnowledgeDocument | null> {
    const set =
      result.status === 'ready'
        ? {
            status: 'ready',
            ingestedVersion: result.version,
            chunkCount: result.chunkCount,
            embeddingModel: result.embeddingModel,
            readyAt: new Date(),
          }
        : { status: 'failed', error: result.error };
    return this.findAndUpdate(
      { _id: id, ingestRun: run, status: 'processing' },
      { $set: set, $unset: { processingStartedAt: '', sweeps: '' } },
    );
  }

  /** After switching to another embedding model, which has every chunk. */
  async setEmbeddingModel(embeddingModel: string): Promise<void> {
    await this.documents.updateMany({ embeddingModel: { $exists: true } }, { $set: { embeddingModel } }, { timestamps: false });
  }

  /** Stalled documents with sweeps left, oldest first. */
  async findStalled(before: Date, limit = 50): Promise<string[]> {
    const rows = await this.documents
      .find({ ...stalled(before), sweeps: { $not: { $gte: MAX_INGESTION_SWEEPS } } }, { _id: 1 })
      .sort({ updatedAt: 1 })
      .limit(limit)
      .lean<{ _id: { toString(): string } }[]>();
    return rows.map((row) => row._id.toString());
  }

  /** Counts one more try, if the document is still stalled. Also restarts its wait (`updatedAt`). */
  async countSweep(id: string, before: Date): Promise<boolean> {
    const result = await this.documents.updateOne({ _id: id, ...stalled(before) }, { $inc: { sweeps: 1 } });
    return result.modifiedCount === 1;
  }

  /** Stalled documents out of tries become `failed`; an admin can still re-ingest them. */
  async failStalled(before: Date): Promise<number> {
    const result = await this.documents.updateMany(
      { ...stalled(before), sweeps: { $gte: MAX_INGESTION_SWEEPS } },
      {
        $set: { status: 'failed', error: 'Processing stopped several times without finishing' },
        $unset: { processingStartedAt: '', sweeps: '' },
      },
    );
    return result.modifiedCount;
  }

  async setPublished(id: string, published: boolean, by: string): Promise<KnowledgeDocument | null> {
    const filter: QueryFilter<KnowledgeDocumentEntity> = published ? { _id: id, status: 'ready' } : { _id: id };
    return this.findAndUpdate(
      filter,
      published
        ? { $set: { published: true, publishedAt: new Date(), publishedBy: by } }
        : { $set: { published: false }, $unset: { publishedAt: '', publishedBy: '' } },
    );
  }

  async delete(id: string): Promise<boolean> {
    if (!isValidObjectId(id)) return false;
    return (await this.documents.deleteOne({ _id: id })).deletedCount === 1;
  }

  private async findAndUpdate(filter: QueryFilter<KnowledgeDocumentEntity>, update: object) {
    if (typeof filter._id === 'string' && !isValidObjectId(filter._id)) return null;
    const row = await this.documents
      .findOneAndUpdate(filter, update, { returnDocument: 'after', runValidators: true })
      .lean<Row>();
    return row ? toDocument(row) : null;
  }
}

/** Waiting for a run, or in one, with nothing written since `before`. */
function stalled(before: Date): QueryFilter<KnowledgeDocumentEntity> {
  return { status: { $in: ['uploaded', 'processing'] }, updatedAt: { $lt: before } };
}

function toDocument(row: Row): KnowledgeDocument {
  const document: KnowledgeDocument = {
    id: row._id.toString(),
    title: row.title,
    source: row.source,
    institution: row.institution,
    language: row.language,
    tags: row.tags ?? [],
    filename: row.filename,
    contentType: row.contentType,
    size: row.size,
    objectKey: row.objectKey,
    version: row.version,
    status: row.status,
    published: row.published,
    chunkCount: row.chunkCount ?? 0,
    uploadedBy: row.uploadedBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
  if (row.publishedAt) document.publishedAt = row.publishedAt;
  if (row.publishedBy) document.publishedBy = row.publishedBy;
  if (row.ingestedVersion !== undefined) document.ingestedVersion = row.ingestedVersion;
  if (row.embeddingModel) document.embeddingModel = row.embeddingModel;
  if (row.error) document.error = row.error;
  if (row.processingStartedAt) document.processingStartedAt = row.processingStartedAt;
  if (row.readyAt) document.readyAt = row.readyAt;
  return document;
}

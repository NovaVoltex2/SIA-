import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { AuthenticationContext } from '@nestjs/authentication';
import { InjectDisk, StorageDisk, StorageFileNotFoundError, type StorageFile } from '@nestjs/storage';
import { Types } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { contentMatches, sanitizeFilename } from '../files/attachment-validation.js';
import { DOCUMENTS_DISK } from '../files/documents.disk.js';
import type { User } from '../users/user.types.js';
import { IngestionScheduler } from './ingestion.scheduler.js';
import { KnowledgeChunksRepository } from './knowledge-chunks.repository.js';
import { KnowledgeDocumentsRepository } from './knowledge-documents.repository.js';
import type {
  KnowledgeListQuery,
  KnowledgeNewVersionInput,
  KnowledgeUpdateInput,
  KnowledgeUploadInput,
} from './knowledge.schemas.js';
import {
  KNOWLEDGE_UPLOAD_URL_TTL_MS,
  MAX_KNOWLEDGE_BYTES,
  type KnowledgeContentType,
  type KnowledgeDocument,
} from './knowledge.types.js';
import { knowledgeDocumentView } from './knowledge.views.js';

/**
 * Admin management of the knowledge base. Upload is a presigned PUT then `confirm`, which checks
 * the object (size, type, first bytes) and schedules ingestion. Only `ready` documents can be
 * published; publishing flips the `published` flag on their chunks, which retrieval filters on.
 */
@Injectable()
export class KnowledgeService {
  constructor(
    private readonly documents: KnowledgeDocumentsRepository,
    private readonly chunks: KnowledgeChunksRepository,
    private readonly scheduler: IngestionScheduler,
    @InjectDisk(DOCUMENTS_DISK) private readonly disk: StorageDisk,
    private readonly context: AuthenticationContext,
  ) {}

  async createUploadUrl(input: KnowledgeUploadInput) {
    const id = new Types.ObjectId().toString();
    const document = await this.documents.create(
      {
        title: input.title,
        source: input.source,
        institution: input.institution,
        language: input.language,
        tags: input.tags,
        filename: sanitizeFilename(input.filename),
        contentType: input.contentType,
        size: input.size,
        objectKey: objectKey(id, 1),
        uploadedBy: this.user().id,
      },
      id,
    );
    return this.withUpload(document);
  }

  /** A replacement file for the document: a new version, ingested after confirm (chunks swap when done). */
  async createVersionUploadUrl(id: string, input: KnowledgeNewVersionInput) {
    const current = await this.get(id);
    const document = await this.documents.newVersion(
      id,
      {
        filename: sanitizeFilename(input.filename),
        contentType: input.contentType,
        size: input.size,
        objectKey: objectKey(id, current.version + 1),
      },
      this.user().id,
    );
    if (!document) throw new ConflictException('The document is being processed or changed meanwhile; try again');
    return this.withUpload(document);
  }

  /** Checks the uploaded file, then schedules ingestion. Mismatch: the file is deleted (422). */
  async confirm(id: string) {
    const document = await this.get(id);
    if (document.status !== 'pending') return knowledgeDocumentView(document);
    let stored: StorageFile;
    try {
      stored = await this.disk.stat(document.objectKey);
    } catch (error) {
      if (error instanceof StorageFileNotFoundError) throw new ConflictException('The file has not been uploaded yet');
      throw error;
    }
    const head = stored.size > 0 ? await this.readHead(document.objectKey) : new Uint8Array();
    const reason = rejection(document, stored, head);
    if (reason) {
      await this.disk.delete(document.objectKey);
      throw new UnprocessableEntityException(`${reason}; upload the file again`);
    }
    // The previous version's file goes once this one is accepted (read before it is cleared).
    const previous = await this.documents.previousObjectKey(id);
    const uploaded = await this.documents.transition(id, ['pending'], 'uploaded', {}, ['previousObjectKey']);
    if (!uploaded) throw new ConflictException('The document changed meanwhile; reload and try again');
    if (previous) await this.disk.delete(previous).catch(() => undefined);
    await this.scheduler.schedule(id);
    return knowledgeDocumentView(uploaded);
  }

  async list(query: KnowledgeListQuery) {
    const page = await this.documents.list(query);
    return { items: page.items.map(knowledgeDocumentView), nextCursor: page.nextCursor };
  }

  async view(id: string) {
    return knowledgeDocumentView(await this.get(id));
  }

  async update(id: string, changes: KnowledgeUpdateInput) {
    await this.get(id);
    const updated = await this.documents.update(id, changes);
    if (!updated) throw new NotFoundException('Knowledge document not found');
    const { title, institution, language } = changes;
    await this.chunks.syncDocumentFields(id, {
      ...(title && { title }),
      ...(institution && { institution }),
      ...(language && { language }),
    });
    return knowledgeDocumentView(updated);
  }

  async publish(id: string) {
    const document = await this.get(id);
    if (document.status !== 'ready') {
      throw new ConflictException(`Only a ready document can be published (this one is ${document.status})`);
    }
    const published = await this.documents.setPublished(id, true, this.user().id);
    if (!published) throw new ConflictException('The document changed meanwhile; reload and try again');
    await this.chunks.syncDocumentFields(id, { published: true });
    return knowledgeDocumentView(published);
  }

  async unpublish(id: string) {
    await this.get(id);
    const document = await this.documents.setPublished(id, false, this.user().id);
    if (!document) throw new NotFoundException('Knowledge document not found');
    await this.chunks.syncDocumentFields(id, { published: false });
    return knowledgeDocumentView(document);
  }

  /** Runs ingestion again (after a failure, or a change of embedding model). Chunks swap when it ends. */
  async reingest(id: string) {
    const document = await this.get(id);
    const moved = await this.documents.transition(id, ['ready', 'failed'], 'uploaded');
    if (!moved) throw new ConflictException(`A ${document.status} document cannot be re-ingested now`);
    await this.scheduler.schedule(id);
    return knowledgeDocumentView(moved);
  }

  /** Deletes the file(s), the chunks and the document. */
  async remove(id: string) {
    const document = await this.get(id);
    const previous = await this.documents.previousObjectKey(id);
    await this.disk.delete([document.objectKey, ...(previous ? [previous] : [])]);
    await this.chunks.deleteForDocument(id);
    await this.documents.delete(id);
  }

  private async get(id: string): Promise<KnowledgeDocument> {
    const document = await this.documents.findById(id);
    if (!document) throw new NotFoundException('Knowledge document not found');
    return document;
  }

  private async withUpload(document: KnowledgeDocument) {
    const upload = await this.disk.signedUpload(document.objectKey, {
      contentType: document.contentType,
      contentLength: document.size,
      expiresIn: KNOWLEDGE_UPLOAD_URL_TTL_MS,
    });
    return {
      document: knowledgeDocumentView(document),
      upload: { url: upload.url, method: upload.method, headers: upload.headers, expiresAt: upload.expiresAt },
    };
  }

  private async readHead(key: string): Promise<Uint8Array> {
    const download = await this.disk.get(key, { range: { start: 0, end: 511 } });
    const parts: Buffer[] = [];
    for await (const part of download.body) parts.push(part as Buffer);
    return Buffer.concat(parts);
  }

  private user(): User {
    return this.context.requireUser();
  }
}

/** `knowledge/<id>/v<version>/<uuid>`: server-generated, never from the file name. */
function objectKey(id: string, version: number) {
  return `knowledge/${id}/v${version}/${randomUUID()}`;
}

const essence = (type: string) => type.split(';')[0].trim().toLowerCase();

function rejection(document: KnowledgeDocument, stored: StorageFile, head: Uint8Array): string | null {
  if (stored.size > MAX_KNOWLEDGE_BYTES) return 'The file is larger than the size limit';
  if (stored.size !== document.size) return 'The file size does not match the declared size';
  if (essence(stored.contentType) !== document.contentType) return 'The file type does not match the declared type';
  const sniffAs: Exclude<KnowledgeContentType, 'text/markdown'> =
    document.contentType === 'text/markdown' ? 'text/plain' : document.contentType;
  if (!contentMatches(sniffAs, head)) return 'The file content does not match the declared type';
  return null;
}

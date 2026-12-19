import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AuthenticationContext } from '@nestjs/authentication';
import { AuthorizationService } from '@nestjs/authorization';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDisk, StorageDisk, StorageFileNotFoundError, type StorageFile } from '@nestjs/storage';
import { randomUUID } from 'node:crypto';
import { CaseRecordsRepository } from '../response/case-records.repository.js';
import { ReferralsRepository } from '../response/referrals.repository.js';
import { RequestsRepository } from '../response/requests.repository.js';
import { OPEN_REQUEST_STATUSES, type AssistanceRequest } from '../response/response.types.js';
import type { User } from '../users/user.types.js';
import { rejectionReason, sanitizeFilename } from './attachment-validation.js';
import { AttachmentsRepository } from './attachments.repository.js';
import { DOCUMENTS_DISK } from './documents.disk.js';
import { FilesPolicy } from './files.policy.js';
import type { UploadUrlInput } from './files.schemas.js';
import {
  DOWNLOAD_URL_TTL_MS,
  FileEvents,
  MAX_ATTACHMENTS_PER_REQUEST,
  SNIFF_LENGTH,
  UPLOAD_URL_TTL_MS,
  type Attachment,
  type AttachmentEventPayload,
} from './files.types.js';
import { downloadView, staffAttachmentView, studentAttachmentView } from './files.views.js';

/** Who is asking: each has its own route group and its own way to a request. */
export type Audience = 'student' | 'provider' | 'triage';

/**
 * Attachments on assistance requests. The student uploads straight to S3 with a presigned PUT
 * and confirms; the object is then checked (size, type, first bytes) before it is `ready`.
 * A request (or attachment) the caller may not see is a 404, never a 403.
 */
@Injectable()
export class AttachmentsService {
  private readonly logger = new Logger(AttachmentsService.name);

  constructor(
    private readonly attachments: AttachmentsRepository,
    private readonly requests: RequestsRepository,
    private readonly referrals: ReferralsRepository,
    private readonly records: CaseRecordsRepository,
    @InjectDisk(DOCUMENTS_DISK) private readonly disk: StorageDisk,
    private readonly authorization: AuthorizationService,
    private readonly context: AuthenticationContext,
    private readonly events: EventEmitter2,
  ) {}

  // ── Student ───────────────────────────────────────────────────────────────

  /** Records a pending attachment and signs a PUT for exactly the declared type and size. */
  async createUploadUrl(ref: string, input: UploadUrlInput) {
    const student = this.user();
    const request = await this.openRequest(ref);
    if ((await this.attachments.countHeld(request.id)) >= MAX_ATTACHMENTS_PER_REQUEST) {
      throw new ConflictException(`A request can have at most ${MAX_ATTACHMENTS_PER_REQUEST} attachments`);
    }
    const attachment = await this.attachments.create({
      requestId: request.id,
      ref: request.ref,
      uploadedBy: student.id,
      // Never the client's file name: it could collide, traverse or leak.
      objectKey: `requests/${request.ref}/${randomUUID()}`,
      filename: sanitizeFilename(input.filename),
      contentType: input.contentType,
      size: input.size,
    });
    const upload = await this.disk.signedUpload(attachment.objectKey, {
      contentType: input.contentType,
      contentLength: input.size,
      expiresIn: UPLOAD_URL_TTL_MS,
    });
    return {
      attachment: studentAttachmentView(attachment),
      upload: { url: upload.url, method: upload.method, headers: upload.headers, expiresAt: upload.expiresAt },
    };
  }

  /**
   * Checks the uploaded object and marks it `ready`. Missing object: 409, still pending (upload,
   * then confirm again). An upload expired by the worker (never confirmed within
   * `FILES_PENDING_TTL_HOURS`) is a 409 too, like any attachment no longer pending. Wrong size, type or content: the object is deleted, the attachment is
   * `rejected`, and the answer is a 422 saying why.
   */
  async confirm(ref: string, id: string) {
    const student = this.user();
    const request = await this.openRequest(ref);
    const attachment = await this.attachmentOf(request, id);
    if (attachment.status === 'ready') return studentAttachmentView(attachment);
    if (attachment.status !== 'pending') {
      throw new ConflictException(`This attachment is ${attachment.status}`);
    }

    let stored: StorageFile;
    try {
      stored = await this.disk.stat(attachment.objectKey);
    } catch (error) {
      if (error instanceof StorageFileNotFoundError) {
        throw new ConflictException('The file has not been uploaded yet');
      }
      throw error;
    }
    const head = stored.size > 0 ? await this.readHead(attachment.objectKey) : new Uint8Array();
    const reason = rejectionReason(attachment, stored, head);

    if (reason) {
      await this.disk.delete(attachment.objectKey);
      const rejected = await this.attachments.transition(attachment.id, ['pending'], 'rejected', {
        rejectedReason: reason,
      });
      if (rejected) this.emit(FileEvents.attachmentRejected, rejected, student.id);
      throw new UnprocessableEntityException(reason);
    }

    const ready = await this.attachments.transition(attachment.id, ['pending'], 'ready', { readyAt: new Date() });
    if (!ready) throw new ConflictException('This attachment changed meanwhile; try again');
    this.emit(FileEvents.attachmentUploaded, ready, student.id);
    return studentAttachmentView(ready);
  }

  /** Removes an attachment (and its file) while the request is still open. */
  async remove(ref: string, id: string) {
    const student = this.user();
    const request = await this.openRequest(ref);
    const attachment = await this.attachmentOf(request, id);
    // The file goes first, so a failure leaves the record to retry with.
    await this.disk.delete(attachment.objectKey);
    const deleted = await this.attachments.transition(
      attachment.id,
      ['pending', 'ready', 'rejected'],
      'deleted',
      { deletedAt: new Date() },
    );
    if (!deleted) throw new NotFoundException('Attachment not found');
    this.emit(FileEvents.attachmentDeleted, deleted, student.id);
  }

  // ── Every audience ────────────────────────────────────────────────────────

  async list(audience: Audience, ref: string) {
    const request = await this.readableRequest(audience, ref);
    if (audience === 'student') {
      const items = await this.attachments.listForRequest(request.id, ['pending', 'ready', 'rejected']);
      return items.map(studentAttachmentView);
    }
    return (await this.attachments.listForRequest(request.id, ['ready'])).map(staffAttachmentView);
  }

  /** A short-lived download link, after the same check as the list. Ready files only. */
  async downloadUrl(audience: Audience, ref: string, id: string) {
    const request = await this.readableRequest(audience, ref);
    const attachment = await this.attachmentOf(request, id);
    if (attachment.status !== 'ready') throw new NotFoundException('Attachment not found');
    const expiresAt = new Date(Date.now() + DOWNLOAD_URL_TTL_MS);
    const url = await this.disk.signedUrl(attachment.objectKey, {
      expiresIn: DOWNLOAD_URL_TTL_MS,
      filename: attachment.filename,
      disposition: 'attachment',
    });
    this.emit(FileEvents.attachmentDownloaded, attachment, this.user().id);
    return downloadView(url, expiresAt);
  }

  // ── Access ────────────────────────────────────────────────────────────────

  private user(): User {
    return this.context.requireUser();
  }

  /** The request, if this audience may read its attachments; otherwise 404. */
  private async readableRequest(audience: Audience, ref: string): Promise<AssistanceRequest> {
    const user = this.user();
    const request = await this.requests.findByRef(ref);
    if (request && (await this.mayRead(audience, user, request))) return request;
    throw new NotFoundException('Request not found');
  }

  private async mayRead(audience: Audience, user: User, request: AssistanceRequest): Promise<boolean> {
    switch (audience) {
      case 'student':
        return this.authorization.can(FilesPolicy, 'own', user, request);
      case 'triage':
        // The route already checked the role; any request is in the queue's scope.
        return this.authorization.can(FilesPolicy, 'triage', user);
      case 'provider': {
        if (!user.providerId) return false;
        const referral = await this.referrals.findVisibleToProvider(request.id, user.providerId);
        if (!referral) return false;
        const consent = referral.consentId ? await this.records.findConsent(referral.consentId) : null;
        return this.authorization.can(FilesPolicy, 'readShared', user, { referral, consent });
      }
    }
  }

  /** The student's own request, still open (attachments can't change once it is finished). */
  private async openRequest(ref: string): Promise<AssistanceRequest> {
    const request = await this.readableRequest('student', ref);
    if (!(OPEN_REQUEST_STATUSES as readonly string[]).includes(request.status)) {
      throw new ConflictException(`Attachments can't change on a ${request.status} request`);
    }
    return request;
  }

  /** An attachment of this request, not deleted. */
  private async attachmentOf(request: AssistanceRequest, id: string): Promise<Attachment> {
    const attachment = await this.attachments.findById(id);
    if (!attachment || attachment.requestId !== request.id || attachment.status === 'deleted') {
      throw new NotFoundException('Attachment not found');
    }
    return attachment;
  }

  private async readHead(key: string): Promise<Uint8Array> {
    const download = await this.disk.get(key, { range: { start: 0, end: SNIFF_LENGTH - 1 } });
    const chunks: Buffer[] = [];
    for await (const chunk of download.body) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks);
  }

  private emit(event: string, attachment: Attachment, actorId: string) {
    const payload: AttachmentEventPayload = {
      attachmentId: attachment.id,
      requestId: attachment.requestId,
      ref: attachment.ref,
      actorId,
    };
    try {
      this.events.emit(event, payload);
    } catch (error) {
      // A failing listener must not fail the request that caused the event.
      this.logger.error(`Listener for ${event} failed`, error as Error);
    }
  }
}

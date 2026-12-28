import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDisk, StorageDisk, StorageFileNotFoundError } from '@nestjs/storage';
import type { Env } from '../config/env.schema.js';
import { AttachmentsRepository } from './attachments.repository.js';
import { DOCUMENTS_DISK } from './documents.disk.js';
import {
  EXPIRE_BATCH_SIZE,
  FileEvents,
  type Attachment,
  type AttachmentEventPayload,
} from './files.types.js';

export interface CleanupResult {
  /** Pending uploads moved to `expired` in this run. */
  expired: number;
  /** Objects deleted (or found already missing). */
  purged: number;
  /** Object deletes that failed; retried on the next run. */
  failed: number;
}

/**
 * Expires uploads that got a presigned PUT but were never confirmed within
 * `FILES_PENDING_TTL_HOURS`, and deletes their objects. Run by `PendingUploadsJob` in the worker.
 *
 * The row is claimed first (`pending → expired`, conditional), then the object is deleted: a
 * confirm that is checking the object at the same moment then fails its own `pending → ready`
 * move (409), and an attachment confirmed just before is never touched. Deleting first could
 * remove the object of an attachment that became `ready` in between.
 */
@Injectable()
export class PendingUploadsCleanup {
  private readonly logger = new Logger(PendingUploadsCleanup.name);
  private readonly ttlMs: number;

  constructor(
    private readonly attachments: AttachmentsRepository,
    @InjectDisk(DOCUMENTS_DISK) private readonly disk: StorageDisk,
    private readonly events: EventEmitter2,
    config: ConfigService<Env, true>,
  ) {
    this.ttlMs = config.get('FILES_PENDING_TTL_HOURS', { infer: true }) * 60 * 60 * 1000;
  }

  /** One bounded batch (`EXPIRE_BATCH_SIZE`); the next run picks up the rest. */
  async run(now = new Date(), limit = EXPIRE_BATCH_SIZE): Promise<CleanupResult> {
    const result: CleanupResult = { expired: 0, purged: 0, failed: 0 };
    const work = await this.attachments.findExpirable(new Date(now.getTime() - this.ttlMs), limit);
    for (const attachment of work) {
      let target: Attachment | null = attachment;
      if (attachment.status === 'pending') {
        target = await this.attachments.transition(attachment.id, ['pending'], 'expired', { expiredAt: now });
        if (!target) continue; // confirmed, rejected or removed meanwhile: not ours any more
        result.expired++;
        this.emit(target);
      }
      if (await this.deleteObject(target.objectKey)) {
        await this.attachments.markObjectPurged(target.id, now);
        result.purged++;
      } else {
        result.failed++;
      }
    }
    if (work.length) this.logger.log(`Pending uploads: ${JSON.stringify(result)}`);
    return result;
  }

  /** True when the object is gone, including when it was never uploaded. */
  private async deleteObject(key: string): Promise<boolean> {
    try {
      await this.disk.delete(key);
      return true;
    } catch (error) {
      if (error instanceof StorageFileNotFoundError) return true;
      this.logger.warn(`Could not delete an expired upload's object: ${(error as Error).message}`);
      return false;
    }
  }

  private emit(attachment: Attachment) {
    const payload: AttachmentEventPayload = {
      attachmentId: attachment.id,
      requestId: attachment.requestId,
      ref: attachment.ref,
      actorId: 'system',
    };
    try {
      this.events.emit(FileEvents.attachmentExpired, payload);
    } catch (error) {
      this.logger.error(`Listener for ${FileEvents.attachmentExpired} failed`, error as Error);
    }
  }
}

import type { ConfigService } from '@nestjs/config';
import type { EventEmitter2 } from '@nestjs/event-emitter';
import { StorageFileNotFoundError, type StorageDisk } from '@nestjs/storage';
import type { AttachmentsRepository } from './attachments.repository.js';
import { FileEvents, type Attachment } from './files.types.js';
import { PendingUploadsCleanup } from './pending-uploads.cleanup.js';

const attachment = (id: string, status: Attachment['status'] = 'pending'): Attachment => ({
  id,
  requestId: 'r1',
  ref: 'SIA-2026-000001',
  uploadedBy: 's1',
  objectKey: `requests/SIA-2026-000001/${id}`,
  filename: 'a.pdf',
  contentType: 'application/pdf',
  size: 10,
  status,
  createdAt: new Date(0),
  updatedAt: new Date(0),
});

describe('PendingUploadsCleanup', () => {
  function setup(work: Attachment[], options: { claim?: boolean; deleteError?: Error } = {}) {
    const repo = {
      findExpirable: vi.fn(async () => work),
      transition: vi.fn(async (id: string) =>
        options.claim === false ? null : { ...work.find((a) => a.id === id)!, status: 'expired' as const },
      ),
      markObjectPurged: vi.fn(async () => undefined),
    };
    const disk = {
      delete: vi.fn(async () => {
        if (options.deleteError) throw options.deleteError;
      }),
    };
    const events = { emit: vi.fn() };
    const config = { get: vi.fn(() => 24) };
    const cleanup = new PendingUploadsCleanup(
      repo as unknown as AttachmentsRepository,
      disk as unknown as StorageDisk,
      events as unknown as EventEmitter2,
      config as unknown as ConfigService<never, true>,
    );
    return { cleanup, repo, disk, events };
  }

  it('looks for uploads older than the TTL, claims each, then deletes its object', async () => {
    const now = new Date('2026-12-19T12:00:00Z');
    const { cleanup, repo, disk, events } = setup([attachment('a1')]);
    expect(await cleanup.run(now, 5)).toEqual({ expired: 1, purged: 1, failed: 0 });
    expect(repo.findExpirable).toHaveBeenCalledWith(new Date('2026-12-18T12:00:00Z'), 5);
    expect(repo.transition).toHaveBeenCalledWith('a1', ['pending'], 'expired', { expiredAt: now });
    expect(repo.transition.mock.invocationCallOrder[0]).toBeLessThan(disk.delete.mock.invocationCallOrder[0]);
    expect(repo.markObjectPurged).toHaveBeenCalledWith('a1', now);
    expect(events.emit).toHaveBeenCalledWith(FileEvents.attachmentExpired, {
      attachmentId: 'a1',
      requestId: 'r1',
      ref: 'SIA-2026-000001',
      actorId: 'system',
    });
  });

  it('leaves an attachment alone when a confirm won the race', async () => {
    const { cleanup, disk, events } = setup([attachment('a1')], { claim: false });
    expect(await cleanup.run()).toEqual({ expired: 0, purged: 0, failed: 0 });
    expect(disk.delete).not.toHaveBeenCalled();
    expect(events.emit).not.toHaveBeenCalled();
  });

  it('treats a missing object as deleted', async () => {
    const { cleanup, repo } = setup([attachment('a1')], { deleteError: new StorageFileNotFoundError('k') });
    expect(await cleanup.run()).toEqual({ expired: 1, purged: 1, failed: 0 });
    expect(repo.markObjectPurged).toHaveBeenCalled();
  });

  it('keeps an expired row for retry when the delete fails, without expiring it twice', async () => {
    const failing = setup([attachment('a1')], { deleteError: new Error('S3 down') });
    expect(await failing.cleanup.run()).toEqual({ expired: 1, purged: 0, failed: 1 });
    expect(failing.repo.markObjectPurged).not.toHaveBeenCalled();

    const retry = setup([attachment('a1', 'expired')]);
    expect(await retry.cleanup.run()).toEqual({ expired: 0, purged: 1, failed: 0 });
    expect(retry.repo.transition).not.toHaveBeenCalled();
    expect(retry.events.emit).not.toHaveBeenCalled();
  });
});

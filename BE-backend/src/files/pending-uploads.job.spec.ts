import type { Locks } from '@nestjs/locks';
import type { PendingUploadsCleanup } from './pending-uploads.cleanup.js';
import { PENDING_UPLOADS_LOCK, PendingUploadsJob } from './pending-uploads.job.js';

describe('PendingUploadsJob', () => {
  function setup(lock: { release: () => Promise<boolean> } | null, fails = false) {
    const run = vi.fn(async () => {
      if (fails) throw new Error('boom');
      return { expired: 0, purged: 0, failed: 0 };
    });
    const acquire = vi.fn(async () => lock);
    const job = new PendingUploadsJob({ run } as unknown as PendingUploadsCleanup, { acquire } as unknown as Locks);
    return { job, run, acquire };
  }

  it('runs the cleanup under the lock, then releases it', async () => {
    const release = vi.fn(async () => true);
    const { job, run, acquire } = setup({ release });
    await job.run();
    expect(acquire).toHaveBeenCalledWith(PENDING_UPLOADS_LOCK, expect.anything());
    expect(run).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('releases the lock when the cleanup throws', async () => {
    const release = vi.fn(async () => true);
    const { job } = setup({ release }, true);
    await expect(job.run()).resolves.toBeUndefined();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('skips the run while another instance holds the lock', async () => {
    const { job, run } = setup(null);
    await job.run();
    expect(run).not.toHaveBeenCalled();
  });
});

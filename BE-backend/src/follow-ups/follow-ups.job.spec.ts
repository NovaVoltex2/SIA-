import type { Locks } from '@nestjs/locks';
import { FOLLOW_UPS_LOCK, FollowUpsJob } from './follow-ups.job.js';
import type { FollowUpsService } from './follow-ups.service.js';

describe('FollowUpsJob', () => {
  function setup(lock: { release: () => Promise<boolean> } | null) {
    const runDue = vi.fn(async () => ({ done: 0, cancelled: 0, retried: 0, failed: 0 }));
    const acquire = vi.fn(async () => lock);
    const job = new FollowUpsJob({ runDue } as unknown as FollowUpsService, { acquire } as unknown as Locks);
    return { job, runDue, acquire };
  }

  it('runs the executor under the lock, then releases it', async () => {
    const release = vi.fn(async () => true);
    const { job, runDue, acquire } = setup({ release });
    await job.run();
    expect(acquire).toHaveBeenCalledWith(FOLLOW_UPS_LOCK, expect.anything());
    expect(runDue).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('skips the run while another instance holds the lock', async () => {
    const { job, runDue } = setup(null);
    await job.run();
    expect(runDue).not.toHaveBeenCalled();
  });
});

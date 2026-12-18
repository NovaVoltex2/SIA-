import type { Locks } from '@nestjs/locks';
import type { NotificationsService } from './notifications.service.js';
import { NOTIFICATIONS_SWEEPER_LOCK, NotificationsSweeper } from './notifications.sweeper.js';

describe('NotificationsSweeper', () => {
  function setup(lock: { release: () => Promise<boolean> } | null) {
    const sweep = vi.fn(async () => undefined);
    const acquire = vi.fn(async () => lock);
    const sweeper = new NotificationsSweeper({ sweep } as unknown as NotificationsService, {
      acquire,
    } as unknown as Locks);
    return { sweeper, sweep, acquire };
  }

  it('sweeps under the lock, then releases it', async () => {
    const release = vi.fn(async () => true);
    const { sweeper, sweep, acquire } = setup({ release });
    await sweeper.sweep();
    expect(acquire).toHaveBeenCalledWith(NOTIFICATIONS_SWEEPER_LOCK, expect.anything());
    expect(sweep).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('skips the sweep while another instance holds the lock', async () => {
    const { sweeper, sweep } = setup(null);
    await sweeper.sweep();
    expect(sweep).not.toHaveBeenCalled();
  });

  it('releases the lock even when the sweep fails', async () => {
    const release = vi.fn(async () => true);
    const { sweeper, sweep } = setup({ release });
    sweep.mockRejectedValueOnce(new Error('db down'));
    await sweeper.sweep();
    expect(release).toHaveBeenCalledTimes(1);
  });
});

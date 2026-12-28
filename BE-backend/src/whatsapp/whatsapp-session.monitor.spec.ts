import type { EventEmitter2 } from '@nestjs/event-emitter';
import type { Locks } from '@nestjs/locks';
import type { WhatsAppChannel } from './whatsapp.channel.js';
import { WHATSAPP_SESSION_LOCK, WhatsAppSessionMonitor } from './whatsapp-session.monitor.js';
import { WhatsAppEvents } from './whatsapp.types.js';

describe('WhatsAppSessionMonitor', () => {
  function setup(opts: { enabled?: boolean; loggedIn?: boolean; lock?: boolean } = {}) {
    const release = vi.fn(async () => true);
    const acquire = vi.fn(async () => (opts.lock === false ? null : { release }));
    const sessionStatus = vi.fn(async () => ({ connected: true, loggedIn: opts.loggedIn ?? true }));
    const emit = vi.fn();
    const monitor = new WhatsAppSessionMonitor(
      { enabled: opts.enabled ?? true, sessionStatus } as unknown as WhatsAppChannel,
      { emit } as unknown as EventEmitter2,
      { acquire } as unknown as Locks,
    );
    return { monitor, acquire, release, sessionStatus, emit };
  }

  it('checks the session under the lock, then releases it', async () => {
    const { monitor, acquire, release, sessionStatus } = setup();
    await monitor.check();
    expect(acquire).toHaveBeenCalledWith(WHATSAPP_SESSION_LOCK, expect.anything());
    expect(sessionStatus).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('skips the check while another instance holds the lock', async () => {
    const { monitor, sessionStatus } = setup({ lock: false });
    await monitor.check();
    expect(sessionStatus).not.toHaveBeenCalled();
  });

  it('takes no lock when the channel is disabled', async () => {
    const { monitor, acquire } = setup({ enabled: false });
    await monitor.check();
    expect(acquire).not.toHaveBeenCalled();
  });

  it('emits session_lost once per outage', async () => {
    const { monitor, emit } = setup({ loggedIn: false });
    await monitor.check();
    await monitor.check();
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith(WhatsAppEvents.sessionLost, expect.objectContaining({ loggedIn: false }));
  });

  it('emits session_restored once when the number works again', async () => {
    const { monitor, emit, sessionStatus } = setup({ loggedIn: false });
    await monitor.check();
    sessionStatus.mockResolvedValue({ connected: true, loggedIn: true });
    await monitor.check();
    await monitor.check();
    expect(emit).toHaveBeenCalledTimes(2);
    expect(emit).toHaveBeenLastCalledWith(WhatsAppEvents.sessionRestored, expect.objectContaining({ at: expect.any(Date) }));
  });
});

import { useEffect, useState } from 'react';
import type { WhatsAppStatus } from '@/api/admin-types';
import { ApiError, call } from '@/api/client';
import { ConfirmButton } from '@/components/confirm-button';
import { Facts, Page, Panel } from '@/components/page';
import { Async, ErrorNote } from '@/components/states';
import { Button } from '@/components/ui/button';
import { useAction } from '@/hooks/use-action';
import { useQuery } from '@/hooks/use-query';

const yes = (value: boolean) => (value ? 'Yes' : 'No');
/** The code changes every few seconds. */
const QR_REFRESH_MS = 10_000;

export function WhatsAppPage() {
  const query = useQuery('whatsapp-status', (signal) => call<WhatsAppStatus>('GET /admin/whatsapp/status', { signal }));
  const { busy, error, run } = useAction();
  const [pairing, setPairing] = useState(false);
  return (
    <Page title="WhatsApp" intro="The phone number SIA answers on." actions={<Button variant="ghost" disabled={query.loading} onClick={() => void query.reload()}>Check again</Button>}>
      <ErrorNote error={error} />
      <Panel title="Connection">
        <Async query={query} rows={3}>
          {(status) => (
            <>
              <Facts items={[['Switched on', yes(status.enabled)], ['Gateway answers', yes(status.reachable)], ['Connected', yes(status.connected)], ['Phone paired', yes(status.loggedIn)]]} />
              <div className="flex flex-wrap gap-2 px-5 pb-5">
                {!status.enabled && <p className="text-sm text-muted-foreground">Set the WUZAPI_ values in the backend's .env file to use it.</p>}
                {status.enabled && !status.connected && <Button disabled={busy} onClick={() => void run(async () => query.setData(await call('POST /admin/whatsapp/connect')), 'Gateway connected')}>Connect</Button>}
                {status.connected && !status.loggedIn && <Button disabled={busy} onClick={() => setPairing(!pairing)}>{pairing ? 'Hide the code' : 'Pair a phone'}</Button>}
                {status.loggedIn && (
                  <ConfirmButton variant="destructive" title="Unpair this phone?" description="SIA stops answering on WhatsApp until you pair a phone again." success="Phone unpaired" action={async () => query.setData(await call('POST /admin/whatsapp/logout'))}>Unpair</ConfirmButton>
                )}
              </div>
            </>
          )}
        </Async>
      </Panel>
      {pairing && !query.data?.loggedIn && <Pairing onPaired={() => { setPairing(false); void query.reload(); }} />}
    </Page>
  );
}

function Pairing({ onPaired }: { onPaired: () => void }) {
  const [image, setImage] = useState<string>();
  const [error, setError] = useState<unknown>();
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const next = await call<{ image: string }>('GET /admin/whatsapp/qr', { signal: controller.signal });
        setImage(next.image);
        setError(undefined);
      } catch (cause) {
        if (controller.signal.aborted) return;
        // 409: paired meanwhile, or no code yet. The status tells which.
        const status = cause instanceof ApiError && cause.status === 409 ? await call<WhatsAppStatus>('GET /admin/whatsapp/status').catch(() => undefined) : undefined;
        if (controller.signal.aborted) return;
        if (status?.loggedIn) return onPaired();
        setError(cause);
      }
      if (!controller.signal.aborted) timer = setTimeout(() => void poll(), QR_REFRESH_MS);
    };
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one polling loop for as long as the panel is open
  }, []);
  return (
    <Panel title="Scan this code" intro="On the phone: WhatsApp, Linked devices, Link a device. Anyone who scans it links their phone, so don't share it." className="space-y-3 px-5 pb-5">
      <ErrorNote error={error} />
      {image && <img src={image} alt="WhatsApp pairing code" className="size-64 rounded-lg border" />}
    </Panel>
  );
}

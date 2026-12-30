import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ApiError, call, stream } from '@/api/client';
import type { Notification } from '@/api/types';

type LiveStatus = 'connecting' | 'live' | 'offline';

interface Live {
  status: LiveStatus;
  /** Null until it is known. */
  unread: number | null;
  /** Grows with each live notification, so lists know to reload. */
  received: number;
  refreshUnread: () => Promise<void>;
}

const LiveContext = createContext<Live | null>(null);
const RECONNECT_MS = 5_000;

/** One notification stream for the whole portal while someone is signed in. */
export function LiveNotificationsProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<LiveStatus>('connecting');
  const [unread, setUnread] = useState<number | null>(null);
  const [received, setReceived] = useState(0);

  const refreshUnread = useCallback(async () => {
    try {
      setUnread((await call<{ count: number }>('GET /notifications/unread-count')).count);
    } catch {
      setUnread(null); // The badge disappears; the failed call is in the API log.
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      while (!signal.aborted) {
        setStatus('connecting');
        try {
          await stream('GET /notifications/stream', { signal }, (event, data) => {
            if (event === 'ready') {
              setStatus('live');
              void refreshUnread();
            }
            if (event === 'notification') {
              const { title, body } = data as Notification;
              toast(title, { description: body });
              setReceived((count) => count + 1);
              void refreshUnread();
            }
          });
        } catch (error) {
          if (signal.aborted) return;
          if (error instanceof ApiError && error.status === 401) return; // Signed out.
        }
        if (signal.aborted) return;
        setStatus('offline');
        // The server ends the stream when the access token expires; connect again.
        await new Promise((resolve) => setTimeout(resolve, RECONNECT_MS));
      }
    })();
    return () => controller.abort();
  }, [refreshUnread]);

  const value = useMemo(() => ({ status, unread, received, refreshUnread }), [status, unread, received, refreshUnread]);
  return <LiveContext value={value}>{children}</LiveContext>;
}

export function useLiveNotifications() {
  const live = useContext(LiveContext);
  if (!live) throw new Error('useLiveNotifications needs LiveNotificationsProvider');
  return live;
}

/** Loads a list or page again when a notification arrives while it is open. */
export function useLiveReload(reload: () => Promise<void>) {
  const { received } = useLiveNotifications();
  const seen = useRef(received);
  useEffect(() => {
    if (seen.current === received) return;
    seen.current = received;
    void reload();
  }, [received, reload]);
}

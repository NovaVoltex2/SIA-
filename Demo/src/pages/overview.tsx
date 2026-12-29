import { Link } from 'react-router';
import { API_BASE_URL, call } from '@/api/client';
import type { CursorPage, RequestSummary } from '@/api/types';
import { Page, Panel } from '@/components/page';
import { RequestTable } from '@/components/request-table';
import { Async, EmptyState, ErrorNote } from '@/components/states';
import { StatusBadge } from '@/components/status-badge';
import { Button } from '@/components/ui/button';
import { useQuery } from '@/hooks/use-query';
import { useLiveNotifications } from '@/lib/live-notifications';
import { useSession } from '@/lib/session';

const LIVE = { live: 'connected', connecting: 'connecting', offline: 'reconnecting' } as const;

export function OverviewPage() {
  const { user } = useSession();
  const { unread, status } = useLiveNotifications();
  const recent = useQuery('recent-requests', (signal) => call<CursorPage<RequestSummary>>('GET /requests', { query: { limit: 5 }, signal }));
  const waiting = useQuery('resolved-requests', (signal) => call<CursorPage<RequestSummary>>('GET /requests', { query: { limit: 5, status: 'resolved' }, signal }));
  const health = useQuery('health', (signal) => call<{ status: string }>('GET /health', { auth: false, signal }));
  const ready = useQuery('ready', (signal) => call<{ status: string; details?: Record<string, { status: string }> }>('GET /ready', { auth: false, signal }));

  return (
    <Page title="Overview" intro={`${user?.displayName}, ${user?.student?.institution ?? user?.email}`} actions={<Button asChild><Link to="/requests/new">New request</Link></Button>}>
      <Panel title="Latest requests" actions={<Button asChild size="sm" variant="ghost"><Link to="/requests">See all</Link></Button>}>
        <Async query={recent}>
          {({ items }) => (items.length ? <RequestTable items={items} /> : <EmptyState title="You haven’t asked for help yet">Create a request, or tell the assistant what is going on.</EmptyState>)}
        </Async>
      </Panel>
      <div className="grid items-start gap-4 md:grid-cols-2">
        <Panel title="Waiting for you" intro="Resolved requests to confirm, and unread notifications.">
          <Async query={waiting} rows={1}>
            {({ items }) => (
              <ul className="space-y-2 px-5 pb-5 text-sm">
                {items.map((item) => (
                  <li key={item.ref}><Link to={`/requests/${item.ref}`} className="underline underline-offset-4">Confirm “{item.title}” is done</Link></li>
                ))}
                {!!unread && <li><Link to="/notifications" className="underline underline-offset-4">{unread} unread {unread === 1 ? 'notification' : 'notifications'}</Link></li>}
                {!items.length && !unread && <li className="text-muted-foreground">Nothing right now.</li>}
              </ul>
            )}
          </Async>
        </Panel>
        <Panel title="Backend" intro={API_BASE_URL} actions={<Button size="sm" variant="ghost" onClick={() => { void health.reload(); void ready.reload(); }}>Check again</Button>}>
          <dl className="space-y-2 px-5 pb-5 text-sm">
            <Check label="App running" query={health} value={health.data?.status} />
            <Check label="Ready to serve requests" query={ready} value={ready.data?.status} />
            <div className="flex items-center justify-between"><dt>Live notifications</dt><dd><StatusBadge status={LIVE[status]} /></dd></div>
          </dl>
          <div className="px-5 empty:hidden"><ErrorNote error={health.error ?? ready.error} /></div>
        </Panel>
      </div>
    </Page>
  );
}

function Check({ label, query, value }: { label: string; query: { error: unknown; loading: boolean }; value?: string }) {
  return (
    <div className="flex items-center justify-between">
      <dt>{label}</dt>
      <dd><StatusBadge status={query.error ? 'failed' : query.loading ? 'checking' : (value ?? 'unknown')} /></dd>
    </div>
  );
}

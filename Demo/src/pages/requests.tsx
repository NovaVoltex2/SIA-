import { Link, useSearchParams } from 'react-router';
import { call } from '@/api/client';
import { type CursorPage, REQUEST_STATUSES, type RequestSummary } from '@/api/types';
import { Choice } from '@/components/field';
import { Page, Panel } from '@/components/page';
import { RequestTable } from '@/components/request-table';
import { Async, EmptyState, LoadMore } from '@/components/states';
import { Button } from '@/components/ui/button';
import { usePagedList } from '@/hooks/use-query';
import { humanize } from '@/lib/format';

export function RequestsPage() {
  const [search, setSearch] = useSearchParams();
  const status = search.get('status') ?? '';
  const list = usePagedList<RequestSummary>(`requests:${status}`, (cursor, signal) =>
    call<CursorPage<RequestSummary>>('GET /requests', { query: { limit: 10, status, cursor }, signal }),
  );
  return (
    <Page title="Your requests" intro="Newest first." actions={<Button asChild><Link to="/requests/new">New request</Link></Button>}>
      <Choice
        label="Status"
        className="w-52 px-1"
        value={status}
        onChange={(next) => setSearch(next ? { status: next } : {}, { replace: true })}
        anyLabel="Any status"
        options={REQUEST_STATUSES.map((value) => ({ value, label: humanize(value) }))}
      />
      <Panel>
        <Async query={list}>
          {({ items }) =>
            items.length ? (
              <RequestTable items={items} />
            ) : status ? (
              <EmptyState title={`No requests with the status “${humanize(status)}”`}>Choose another status to see the rest.</EmptyState>
            ) : (
              <EmptyState title="You haven’t asked for help yet">Create a request, or tell the assistant what is going on.</EmptyState>
            )
          }
        </Async>
        <LoadMore list={list} />
      </Panel>
    </Page>
  );
}

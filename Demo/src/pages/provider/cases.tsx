import { Link, useSearchParams } from 'react-router';
import type { CaseSummary } from '@/api/admin-types';
import { call } from '@/api/client';
import type { CursorPage, ReferralStatus } from '@/api/types';
import { Choice } from '@/components/field';
import { Page, Panel } from '@/components/page';
import { Async, EmptyState, LoadMore } from '@/components/states';
import { StatusBadge } from '@/components/status-badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { usePagedList } from '@/hooks/use-query';
import { formatDate, humanize } from '@/lib/format';
import { useLiveReload } from '@/lib/live-notifications';

/** What each status means to the service. A case the student hasn't agreed to share is never listed. */
export const CASE_LABELS: Partial<Record<ReferralStatus, string>> = {
  sent: 'To answer',
  info_requested: 'Waiting for the student',
  accepted: 'Accepted',
  closed: 'Closed',
  declined: 'Declined',
  redirected: 'Passed on',
  cancelled: 'Cancelled',
};

export function CasesPage() {
  const [search, setSearch] = useSearchParams();
  const status = search.get('status') ?? '';
  const list = usePagedList<CaseSummary>(`cases:${status}`, (cursor, signal) =>
    call<CursorPage<CaseSummary>>('GET /portal/referrals', { query: { status, limit: 20, cursor }, signal }),
  );
  useLiveReload(list.reload);

  return (
    <Page title="Cases" intro="Requests students agreed to share with your service, newest first.">
      <Choice
        className="max-w-xs px-1"
        label="Status"
        value={status}
        onChange={(next) => setSearch(next ? { status: next } : {}, { replace: true })}
        anyLabel="Any status"
        options={Object.entries(CASE_LABELS).map(([value, label]) => ({ value, label }))}
      />
      <Panel>
        <Async query={list}>
          {({ items }) =>
            items.length ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Case</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Urgency</TableHead>
                    <TableHead className="pr-5">Received</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell className="pl-5 whitespace-normal">
                        <Link to={`/provider/cases/${item.id}`} className="font-medium underline-offset-4 hover:underline">{item.request ? humanize(item.request.category) : 'Case'}</Link>
                        <span className="block text-xs text-muted-foreground tabular-nums">{item.request?.ref}</span>
                      </TableCell>
                      <TableCell><StatusBadge status={item.status} label={CASE_LABELS[item.status]} /></TableCell>
                      <TableCell>{item.request && <StatusBadge status={item.request.urgency} />}</TableCell>
                      <TableCell className="pr-5 text-muted-foreground">{formatDate(item.sentAt)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <EmptyState title="No cases here">{status ? 'Try another status.' : 'One appears when a student agrees to share their request with you.'}</EmptyState>
            )
          }
        </Async>
        <LoadMore list={list} />
      </Panel>
    </Page>
  );
}

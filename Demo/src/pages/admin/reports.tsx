import { useSearchParams } from 'react-router';
import type { CategoryReport, Count, LoadReport, OutcomesReport, OverviewReport, TimesReport } from '@/api/admin-types';
import { call, download } from '@/api/client';
import type { Category } from '@/api/types';
import { Choice, TextField } from '@/components/field';
import { Page, Panel } from '@/components/page';
import { Async, EmptyState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAction } from '@/hooks/use-action';
import { useQuery } from '@/hooks/use-query';
import { humanize } from '@/lib/format';

const day = (iso: string) => new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(iso));

function duration(ms: number | null) {
  if (ms === null) return 'No data';
  const minutes = ms / 60_000;
  if (minutes < 1) return 'Under a minute';
  if (minutes < 60) return `${Math.round(minutes)} min`;
  if (minutes < 48 * 60) return `${(minutes / 60).toFixed(1)} hours`;
  return `${(minutes / 1440).toFixed(1)} days`;
}

const METRICS: Record<string, string> = {
  submittedToTriaged: 'Sent to triaged',
  submittedToFirstReferralSent: 'Sent to first provider',
  referralSentToAccepted: 'Provider asked to accepted',
  submittedToResolved: 'Sent to resolved',
};

export function ReportsPage() {
  const [search, setSearch] = useSearchParams();
  const filters = { from: search.get('from') ?? '', to: search.get('to') ?? '', categorySlug: search.get('categorySlug') ?? '' };
  const bucket = search.get('bucket') ?? '';
  const update = (changes: Record<string, string>) =>
    setSearch(Object.fromEntries(Object.entries({ ...filters, bucket, ...changes }).filter(([, value]) => value)), { replace: true });

  const key = JSON.stringify(filters);
  const categories = useQuery('categories', (signal) => call<Category[]>('GET /categories', { auth: false, signal }));
  const overview = useQuery(`overview:${key}`, (signal) => call<OverviewReport>('GET /admin/insights/overview', { query: filters, signal }));
  const byCategory = useQuery(`by-category:${key}:${bucket}`, (signal) => call<CategoryReport>('GET /admin/insights/requests-by-category', { query: { ...filters, bucket }, signal }));
  const times = useQuery(`times:${key}`, (signal) => call<TimesReport>('GET /admin/insights/response-times', { query: filters, signal }));
  const outcomes = useQuery(`outcomes:${key}`, (signal) => call<OutcomesReport>('GET /admin/insights/referral-outcomes', { query: filters, signal }));
  const load = useQuery('load', (signal) => call<LoadReport>('GET /admin/insights/providers/load', { signal }));

  const hidden = overview.data?.minCellSize;
  const show = (count: Count) => (count === null ? `Under ${hidden ?? 3}` : count);
  const csv = (dataset: string) => <Csv query={{ ...filters, dataset, ...(dataset === 'requests-by-category' && { bucket }) }} />;

  return (
    <Page
      title="Reports"
      intro={
        <>
          {overview.data ? `${day(overview.data.range.from)} to ${day(overview.data.range.to)}. ` : ''}
          Counts only, never what students wrote.
          {hidden && ` Numbers under ${hidden} are hidden to protect students.`}
        </>
      }
    >
      <div className="grid gap-4 px-1 sm:grid-cols-3">
        <TextField label="From" type="date" value={filters.from} onChange={(event) => update({ from: event.target.value })} />
        <TextField label="To" type="date" value={filters.to} onChange={(event) => update({ to: event.target.value })} />
        <Choice label="Category" value={filters.categorySlug} onChange={(categorySlug) => update({ categorySlug })} anyLabel="Every category" options={(categories.data ?? []).map((item) => ({ value: item.slug, label: item.label }))} />
      </div>
      <Panel title="Requests" actions={csv('overview')}>
        <Async query={overview} rows={2}>
          {(report) => (
            <>
              <dl className="grid grid-cols-2 gap-4 px-5 pb-5 sm:grid-cols-4">
                {([['All', report.total], ['Open', report.open], ['Finished', report.closed], ['Emergencies', report.escalated]] as [string, Count][]).map(([label, count]) => (
                  <div key={label}>
                    <dt className="text-sm text-muted-foreground">{label}</dt>
                    <dd className="mt-0.5 text-2xl tracking-tight tabular-nums">{show(count)}</dd>
                  </div>
                ))}
              </dl>
              <div className="grid border-t sm:grid-cols-2 sm:divide-x">
                <Counts title="Status" counts={report.byStatus} show={show} />
                <Counts title="Urgency" counts={report.byUrgency} show={show} />
              </div>
            </>
          )}
        </Async>
      </Panel>
      <Panel
        title="By category"
        actions={
          <div className="flex items-end gap-2">
            <Choice label="Split by" className="w-36" value={bucket} onChange={(next) => update({ bucket: next })} anyLabel="No split" options={[{ value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }]} />
            {csv('requests-by-category')}
          </div>
        }
      >
        <Async query={byCategory} rows={2}>
          {({ items }) =>
            items.length ? (
              <Table>
                <TableHeader><TableRow><TableHead className="pl-5">Category</TableHead><TableHead className="text-right">Requests</TableHead><TableHead className="pr-5">{bucket ? `Per ${bucket}` : ''}</TableHead></TableRow></TableHeader>
                <TableBody>
                  {items.map((item) => (
                    <TableRow key={item.category}>
                      <TableCell className="pl-5 whitespace-normal">{item.label}</TableCell>
                      <TableCell className="text-right tabular-nums">{show(item.total)}</TableCell>
                      <TableCell className="pr-5 whitespace-normal text-muted-foreground tabular-nums">{item.buckets?.map((cell) => `${day(cell.start)}: ${show(cell.count)}`).join(', ')}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <EmptyState title="No requests in this period" />
            )
          }
        </Async>
      </Panel>
      <Panel title="How long things take" intro="Half were faster than the typical time; nine in ten were faster than the slow one." actions={csv('response-times')}>
        <Async query={times} rows={2}>
          {({ metrics }) => (
            <Table>
              <TableHeader><TableRow><TableHead className="pl-5">Step</TableHead><TableHead className="text-right">Cases</TableHead><TableHead className="text-right">Typical</TableHead><TableHead className="pr-5 text-right">Slow</TableHead></TableRow></TableHeader>
              <TableBody>
                {Object.entries(metrics).map(([metric, value]) => (
                  <TableRow key={metric}>
                    <TableCell className="pl-5 whitespace-normal">{METRICS[metric] ?? humanize(metric)}</TableCell>
                    <TableCell className="text-right tabular-nums">{show(value.count)}</TableCell>
                    <TableCell className="text-right tabular-nums">{duration(value.medianMs)}</TableCell>
                    <TableCell className="pr-5 text-right tabular-nums">{duration(value.p90Ms)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Async>
      </Panel>
      <Panel title="What providers did" intro="Every time a request was proposed to a provider." actions={csv('referral-outcomes')}>
        <Async query={outcomes} rows={2}>
          {(report) =>
            report.byProvider.length ? (
              <>
                <Counts counts={report.byStatus} show={show} />
                <Table className="border-t">
                  <TableHeader><TableRow><TableHead className="pl-5">Provider</TableHead><TableHead className="text-right">Proposed</TableHead><TableHead className="pr-5">Outcome</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {report.byProvider.map((item) => (
                      <TableRow key={item.providerId}>
                        <TableCell className="pl-5 whitespace-normal">{item.name ?? 'Unknown provider'}</TableCell>
                        <TableCell className="text-right tabular-nums">{show(item.total)}</TableCell>
                        <TableCell className="pr-5 whitespace-normal text-muted-foreground">{Object.entries(item.byStatus).filter(([, count]) => count !== 0).map(([status, count]) => `${humanize(status)}: ${show(count)}`).join(', ')}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </>
            ) : (
              <EmptyState title="No provider was proposed in this period" />
            )
          }
        </Async>
      </Panel>
      <Panel title="Providers' load now" intro="Today's open cases. The filters above don't apply." actions={csv('providers-load')}>
        <Async query={load} rows={2}>
          {({ items }) =>
            items.length ? (
              <Table>
                <TableHeader><TableRow><TableHead className="pl-5">Provider</TableHead><TableHead className="text-right">Student to agree</TableHead><TableHead className="text-right">Provider to answer</TableHead><TableHead className="text-right">Accepted</TableHead><TableHead className="pr-5">Takes requests</TableHead></TableRow></TableHeader>
                <TableBody>
                  {items.map((item) => (
                    <TableRow key={item.providerId}>
                      <TableCell className="pl-5 whitespace-normal">{item.name ?? 'Unknown provider'}</TableCell>
                      <TableCell className="text-right tabular-nums">{item.pendingConsent}</TableCell>
                      <TableCell className="text-right tabular-nums">{item.awaitingResponse}</TableCell>
                      <TableCell className="text-right tabular-nums">{item.accepted}</TableCell>
                      <TableCell className="pr-5">{item.acceptingReferrals && item.listed ? 'Yes' : 'No'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <EmptyState title="No provider has an open case" />
            )
          }
        </Async>
      </Panel>
    </Page>
  );
}

function Counts({ title, counts, show }: { title?: string; counts: Record<string, Count>; show: (count: Count) => string | number }) {
  return (
    <div className="px-5 py-4 text-sm">
      {title && <h3 className="mb-2 text-muted-foreground">{title}</h3>}
      <dl className="grid gap-x-6 gap-y-1.5">
        {Object.entries(counts).map(([name, count]) => (
          <div key={name} className="flex justify-between gap-3">
            <dt>{humanize(name)}</dt>
            <dd className="tabular-nums">{show(count)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Csv({ query }: { query: Record<string, string> }) {
  const { busy, run } = useAction();
  return <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => download('GET /admin/insights/export.csv', { query }))}>Download CSV</Button>;
}

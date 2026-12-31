import type { FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import type { AuditEntry } from '@/api/admin-types';
import { call } from '@/api/client';
import type { CursorPage } from '@/api/types';
import { Choice, readForm, TextField } from '@/components/field';
import { Page, Panel } from '@/components/page';
import { Async, EmptyState, LoadMore } from '@/components/states';
import { StatusBadge } from '@/components/status-badge';
import { Button } from '@/components/ui/button';
import { usePagedList } from '@/hooks/use-query';
import { formatDate, humanize } from '@/lib/format';
import { options } from '@/lib/options';

const FIELDS = ['action', 'caseRef', 'actorId', 'resourceType', 'from', 'to', 'outcome'] as const;

export function AuditPage() {
  const [search, setSearch] = useSearchParams();
  const filters = Object.fromEntries(FIELDS.map((key) => [key, search.get(key) ?? ''])) as Record<(typeof FIELDS)[number], string>;
  const apply = (next: Record<string, string>) => setSearch(Object.fromEntries(Object.entries(next).filter(([, value]) => value)), { replace: true });
  const list = usePagedList<AuditEntry>(`audit:${search}`, (cursor, signal) =>
    call<CursorPage<AuditEntry>>('GET /admin/audit-logs', { query: { ...filters, limit: 50, cursor }, signal }),
  );
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    apply({ ...readForm(event.currentTarget), outcome: filters.outcome });
  };
  return (
    <Page title="Audit log" intro="Who did what, and whether it was allowed. Nobody can change or delete an entry here. Reading it is recorded too.">
      <Panel className="p-5">
        <form key={String(search)} onSubmit={submit} className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <TextField label="Action" name="action" defaultValue={filters.action} placeholder="request.viewed" />
          <TextField label="Request" name="caseRef" defaultValue={filters.caseRef} placeholder="SIA-2026-000123" />
          <TextField label="Account id" name="actorId" defaultValue={filters.actorId} />
          <TextField label="Kind of record" name="resourceType" defaultValue={filters.resourceType} placeholder="provider" />
          <TextField label="From" name="from" type="date" defaultValue={filters.from} />
          <TextField label="To" name="to" type="date" defaultValue={filters.to} />
          <Choice label="Outcome" value={filters.outcome} onChange={(outcome) => apply({ ...filters, outcome })} anyLabel="Any outcome" options={options(['success', 'denied', 'not_found', 'failure'])} />
          <div className="flex gap-2">
            <Button type="submit">Search</Button>
            {!!search.size && <Button type="button" variant="ghost" onClick={() => apply({})}>Clear</Button>}
          </div>
        </form>
      </Panel>
      <Panel>
        <Async query={list}>
          {({ items }) =>
            items.length ? (
              <ul className="divide-y text-sm">
                {items.map((entry) => (
                  <li key={entry.id}>
                    <details>
                      <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3 hover:bg-muted">
                        <span className="min-w-52 flex-1 font-medium">{entry.action}</span>
                        {entry.caseRef && <span className="tabular-nums">{entry.caseRef}</span>}
                        <StatusBadge status={entry.outcome} />
                        <span className="text-muted-foreground">{entry.actorRoles.map(humanize).join(', ') || 'Not signed in'}, {formatDate(entry.at)}</span>
                      </summary>
                      <pre className="mx-5 mb-4 overflow-auto rounded-lg bg-muted p-3 text-xs break-words whitespace-pre-wrap">{JSON.stringify(entry, null, 2)}</pre>
                    </details>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title="No entries match">Try fewer filters.</EmptyState>
            )
          }
        </Async>
        <LoadMore list={list} />
      </Panel>
    </Page>
  );
}

import { useSearchParams } from 'react-router';
import type { Approval } from '@/api/admin-types';
import { call } from '@/api/client';
import { type Category, type CursorPage, REQUEST_STATUSES, type RequestSummary, URGENCIES } from '@/api/types';
import { ConfirmButton } from '@/components/confirm-button';
import { Choice, readForm, TextAreaField, TextField } from '@/components/field';
import { FormDialog } from '@/components/form-dialog';
import { Page, Panel } from '@/components/page';
import { PageTabs } from '@/components/page-tabs';
import { RequestTable } from '@/components/request-table';
import { Async, EmptyState, LoadMore } from '@/components/states';
import { StatusBadge } from '@/components/status-badge';
import { usePagedList, useQuery } from '@/hooks/use-query';
import { formatDate, humanize } from '@/lib/format';
import { options } from '@/lib/options';

export function AdminRequestsPage() {
  return (
    <Page title="Requests" intro="Every student's request for help. Opening one is written to the audit log.">
      <PageTabs
        tabs={[
          { value: 'all', label: 'All requests', content: <Queue /> },
          { value: 'approvals', label: 'To approve', content: <Approvals /> },
        ]}
      />
    </Page>
  );
}

function Queue() {
  const [search, setSearch] = useSearchParams();
  const filters = { status: search.get('status') ?? '', urgency: search.get('urgency') ?? '', category: search.get('category') ?? '' };
  const update = (changes: Partial<typeof filters>) =>
    setSearch(Object.fromEntries(Object.entries({ ...filters, ...changes }).filter(([, value]) => value)), { replace: true });
  const categories = useQuery('categories', (signal) => call<Category[]>('GET /categories', { auth: false, signal }));
  const list = usePagedList<RequestSummary>(`triage:${JSON.stringify(filters)}`, (cursor, signal) =>
    call<CursorPage<RequestSummary>>('GET /triage/requests', { query: { ...filters, limit: 20, cursor }, signal }),
  );
  return (
    <>
      <div className="grid gap-4 px-1 sm:grid-cols-3">
        <Choice label="Status" value={filters.status} onChange={(status) => update({ status })} anyLabel="Any status" options={options(REQUEST_STATUSES)} />
        <Choice label="Urgency" value={filters.urgency} onChange={(urgency) => update({ urgency })} anyLabel="Any urgency" options={options(URGENCIES)} />
        <Choice label="Category" value={filters.category} onChange={(category) => update({ category })} anyLabel="Any category" options={(categories.data ?? []).map((item) => ({ value: item.slug, label: item.label }))} />
      </div>
      <Panel>
        <Async query={list}>
          {({ items }) =>
            items.length ? (
              <RequestTable items={items} base="/admin/requests" />
            ) : (
              <EmptyState title="No requests here">{Object.values(filters).some(Boolean) ? 'Try fewer filters.' : 'They appear when a student asks for help.'}</EmptyState>
            )
          }
        </Async>
        <LoadMore list={list} />
      </Panel>
    </>
  );
}

function Approvals() {
  const query = useQuery('approvals', (signal) => call<{ items: Approval[] }>('GET /triage/assistant-approvals', { signal }));
  const decide = async (ref: string, body: object) => {
    await call('POST /triage/requests/:ref/assistant-approval', { params: { ref }, body });
    await query.reload();
  };
  return (
    <Panel title="Summaries waiting for you" intro="Written by the assistant for sensitive categories. The provider sees nothing until you approve.">
      <Async query={query}>
        {({ items }) =>
          items.length ? (
            <ul className="divide-y border-t">
              {items.map((item) => (
                <li key={item.ref} className="space-y-3 px-5 py-4 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{item.title}</span>
                    <StatusBadge status={item.urgency} />
                    <span className="text-muted-foreground tabular-nums">{item.ref}, {humanize(item.category)}, {formatDate(item.requestedAt)}</span>
                  </div>
                  <p className="max-w-prose whitespace-pre-wrap">{item.summary ?? 'The assistant wrote no summary.'}</p>
                  <div className="flex flex-wrap gap-2">
                    <FormDialog
                      size="sm"
                      trigger="Review and approve"
                      title="Approve this summary"
                      description="This is what the provider will read. Change it if it says too much or gets something wrong."
                      submit="Approve"
                      success="Summary approved"
                      action={(form) => {
                        const { summary, note } = readForm(form);
                        return decide(item.ref, { decision: 'approve', ...(summary && summary !== item.summary && { summary }), ...(note && { note }) });
                      }}
                    >
                      <TextAreaField label="Summary" name="summary" defaultValue={item.summary ?? ''} minLength={10} maxLength={2000} rows={7} />
                      <TextField label="Note (optional)" name="note" maxLength={500} />
                    </FormDialog>
                    <ConfirmButton
                      size="sm"
                      variant="ghost"
                      title="Reject this summary?"
                      description="Nothing is sent to the provider, and the student is told in the conversation."
                      note="Note"
                      success="Summary rejected"
                      action={(note) => decide(item.ref, { decision: 'reject', ...(note && { note }) })}
                    >
                      Reject
                    </ConfirmButton>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="Nothing to approve">Summaries appear when the assistant files a request in a sensitive category.</EmptyState>
          )
        }
      </Async>
    </Panel>
  );
}

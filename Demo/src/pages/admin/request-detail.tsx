import { Link, useParams } from 'react-router';
import type { CaseNote, FollowUp, HistoryEntry, StaffFile, TriageRequest } from '@/api/admin-types';
import { call } from '@/api/client';
import { type Category, type ProviderPage, URGENCIES } from '@/api/types';
import { ConfirmButton } from '@/components/confirm-button';
import { FormChoice, readForm, TextField } from '@/components/field';
import { FormDialog } from '@/components/form-dialog';
import { Facts, Page, Panel } from '@/components/page';
import { Async, EmptyState, ErrorNote } from '@/components/states';
import { StatusBadge } from '@/components/status-badge';
import { Button } from '@/components/ui/button';
import { useAction } from '@/hooks/use-action';
import { useQuery } from '@/hooks/use-query';
import { formatBytes, formatDate, humanize } from '@/lib/format';
import { options } from '@/lib/options';
import { useSession } from '@/lib/session';

/** The moves the backend allows (REQUEST_TRANSITIONS and the triage service). */
const CAN_TRIAGE = ['submitted', 'escalated_emergency', 'triaged', 'referred', 'in_progress'];
const CAN_REFER = ['submitted', 'triaged', 'escalated_emergency'];
const CAN_ESCALATE = ['submitted', 'triaged', 'referred', 'in_progress'];
const FINISHED = ['closed', 'withdrawn'];
const ACTIVE_REFERRAL = ['pending_consent', 'sent', 'info_requested', 'accepted'];

export function AdminRequestDetailPage() {
  const { ref = '' } = useParams();
  const { user, isAdmin } = useSession();
  const query = useQuery(`triage:${ref}`, (signal) => call<TriageRequest>('GET /triage/requests/:ref', { params: { ref }, signal }));

  return (
    <Async query={query}>
      {(request) => (
        <Page
          title={request.title}
          intro={
            <span className="flex flex-wrap items-center gap-2">
              <span className="tabular-nums">{request.ref}</span>
              <StatusBadge status={request.status} />
              <StatusBadge status={request.urgency} />
            </span>
          }
          actions={<Actions request={request} onChange={query.setData} />}
        >
          <div className="grid items-start gap-4 lg:grid-cols-[1.6fr_1fr]">
            <div className="space-y-4">
              <Panel title="What the student wrote">
                <p className="px-5 pb-5 text-[0.95rem] leading-relaxed break-words whitespace-pre-wrap">{request.description}</p>
              </Panel>
              {request.summary && (
                <Panel title="Summary for providers" intro="Shared instead of the student's own words.">
                  <p className="px-5 pb-5 text-[0.95rem] leading-relaxed break-words whitespace-pre-wrap">{request.summary}</p>
                </Panel>
              )}
              <Panel title="Providers">
                {request.referrals.length ? (
                  <ul className="divide-y border-t">
                    {request.referrals.map((referral) => (
                      <li key={referral.id} className="px-5 py-3 text-sm">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium">{referral.provider.name}</span>
                          <StatusBadge status={referral.status} label={referral.status === 'pending_consent' ? 'Student to agree' : undefined} />
                        </div>
                        <p className="mt-1 text-muted-foreground">
                          Proposed {formatDate(referral.createdAt)}
                          {referral.fromProvider && `, passed on by ${referral.fromProvider.name}`}
                        </p>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <EmptyState title="No provider yet">Propose one. The student agrees before the provider sees anything.</EmptyState>
                )}
              </Panel>
              <FollowUps requestRef={ref} finished={FINISHED.includes(request.status)} />
              <Files requestRef={ref} />
              {user?.roles.includes('rights_officer') && <Notes requestRef={ref} />}
            </div>
            <div className="space-y-4">
              <Panel title="Details">
                <Facts
                  items={[
                    ['Student', isAdmin && request.student.displayName ? <Link className="underline underline-offset-4" to={`/students/${request.student.id}`}>{request.student.displayName}</Link> : request.student.displayName],
                    ['Email', request.student.email],
                    ['Category', humanize(request.category)],
                    ['With', request.assignedProvider?.name ?? 'Nobody yet'],
                    ['Created', formatDate(request.createdAt)],
                    ['Updated', formatDate(request.updatedAt)],
                  ]}
                />
              </Panel>
              <Panel title="History"><History entries={request.history} /></Panel>
            </div>
          </div>
        </Page>
      )}
    </Async>
  );
}

function Actions({ request, onChange }: { request: TriageRequest; onChange: (request: TriageRequest) => void }) {
  const params = { ref: request.ref };
  const finished = FINISHED.includes(request.status);
  return (
    <>
      {CAN_TRIAGE.includes(request.status) && <Triage request={request} onChange={onChange} />}
      {CAN_REFER.includes(request.status) && !request.referrals.some((referral) => ACTIVE_REFERRAL.includes(referral.status)) && <Refer request={request} onChange={onChange} />}
      {CAN_ESCALATE.includes(request.status) && (
        <ConfirmButton
          variant="destructive"
          title="Escalate as an emergency?"
          description="The urgency becomes critical and the on-call officers are alerted."
          note="Why"
          noteRequired
          success="Request escalated"
          action={async (note) => onChange(await call('POST /triage/requests/:ref/escalate', { params, body: { note } }))}
        >
          Escalate
        </ConfirmButton>
      )}
      {!finished && (
        <ConfirmButton
          variant="ghost"
          title="Close this request?"
          description="The provider loses access and the student is told. A closed request can't be reopened."
          note="Why"
          noteRequired
          success="Request closed"
          action={async (note) => onChange(await call('POST /triage/requests/:ref/close', { params, body: { note } }))}
        >
          Close request
        </ConfirmButton>
      )}
    </>
  );
}

function Triage({ request, onChange }: { request: TriageRequest; onChange: (request: TriageRequest) => void }) {
  const categories = useQuery('categories', (signal) => call<Category[]>('GET /categories', { auth: false, signal }));
  const known = categories.data ?? [];
  const fresh = request.status === 'submitted' || request.status === 'escalated_emergency';
  return (
    <FormDialog
      variant={fresh ? 'default' : 'secondary'}
      trigger={fresh ? 'Triage' : 'Reclassify'}
      title={fresh ? 'Take into triage' : 'Correct the category or urgency'}
      submit={fresh ? 'Triage request' : 'Save'}
      success={fresh ? 'Request triaged' : 'Request reclassified'}
      action={async (form) => onChange(await call('POST /triage/requests/:ref/triage', { params: { ref: request.ref }, body: readForm(form) }))}
    >
      {/* A request can keep a category that was switched off since. */}
      <FormChoice key={known.length} label="Category" name="category" anyLabel="Leave as it is" defaultValue={known.some((item) => item.slug === request.category) ? request.category : undefined} options={known.map((item) => ({ value: item.slug, label: item.label }))} />
      <FormChoice label="Urgency" name="urgency" defaultValue={request.urgency} options={options(URGENCIES)} />
      {fresh && <TextField label="Note (optional)" name="note" maxLength={500} hint="Short and factual. The student sees it in the history." />}
    </FormDialog>
  );
}

function Refer({ request, onChange }: { request: TriageRequest; onChange: (request: TriageRequest) => void }) {
  const providers = useQuery(`refer:${request.category}`, async (signal) => {
    const matching = await call<ProviderPage>('GET /providers', { auth: false, query: { category: request.category, limit: 50 }, signal });
    return matching.items.length ? matching : call<ProviderPage>('GET /providers', { auth: false, query: { limit: 50 }, signal });
  });
  const items = (providers.data?.items ?? []).filter((provider) => provider.acceptingReferrals);
  return (
    <FormDialog
      variant="secondary"
      trigger="Propose a provider"
      title="Propose a provider"
      description="The student is asked first. Nothing is shared until they agree."
      submit="Propose"
      success="Provider proposed"
      action={async (form) => onChange(await call('POST /triage/requests/:ref/referrals', { params: { ref: request.ref }, body: readForm(form) }))}
    >
      <ErrorNote error={providers.error} />
      <FormChoice label="Provider" name="providerId" options={items.map((provider) => ({ value: provider.id, label: provider.name }))} hint={items.length ? "Those for this category that take requests now, or all of them if none match." : 'No verified provider takes requests now.'} />
      <TextField label="Note (optional)" name="note" maxLength={500} />
    </FormDialog>
  );
}

function History({ entries }: { entries: HistoryEntry[] }) {
  return (
    <ol className="space-y-3 px-5 pb-5 text-sm">
      {entries.map((entry, index) => (
        <li key={index}>
          <span className="font-medium">{humanize(entry.status)}</span>
          <span className="block text-muted-foreground">{formatDate(entry.at)}</span>
          {entry.note && <span className="block break-words">{entry.note}</span>}
        </li>
      ))}
    </ol>
  );
}

function FollowUps({ requestRef: ref, finished }: { requestRef: string; finished: boolean }) {
  const query = useQuery(`follow-ups:${ref}`, async (signal) => {
    const data = await call<FollowUp[] | { items: FollowUp[] }>('GET /triage/requests/:ref/follow-ups', { params: { ref }, signal });
    return Array.isArray(data) ? data : data.items;
  });
  return (
    <Panel
      title="Follow-ups"
      intro="Reminders the worker sends when they fall due."
      actions={
        !finished && (
          <FormDialog
            size="sm"
            variant="secondary"
            trigger="Schedule one"
            title="Schedule a follow-up"
            submit="Schedule"
            success="Follow-up scheduled"
            action={async (form) => {
              const { dueAt, ...rest } = readForm(form);
              await call('POST /triage/requests/:ref/follow-ups', { params: { ref }, body: { ...rest, dueAt: new Date(dueAt).toISOString() } });
              await query.reload();
            }}
          >
            <TextField label="When" name="dueAt" type="datetime-local" required hint="Your local time, up to 90 days ahead." />
            <FormChoice label="Who to remind" name="audience" defaultValue="student" options={options(['student', 'provider'])} />
            <TextField label="Note for staff (optional)" name="note" maxLength={200} />
          </FormDialog>
        )
      }
    >
      <Async query={query} rows={1}>
        {(items) =>
          items.length ? (
            <ul className="divide-y border-t text-sm">
              {items.map((item) => (
                <li key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3">
                  <span className="min-w-40 flex-1">
                    <span className="block font-medium">{humanize(item.type)}, for the {item.audience === 'triage' ? 'staff' : item.audience}</span>
                    <span className="text-muted-foreground">{formatDate(item.dueAt)}{item.note && `. ${item.note}`}{item.outcome && `. ${humanize(item.outcome)}`}</span>
                  </span>
                  <StatusBadge status={item.status} />
                  {item.status === 'scheduled' && (
                    <ConfirmButton
                      size="sm"
                      variant="ghost"
                      title="Cancel this follow-up?"
                      description="The reminder isn't sent."
                      success="Follow-up cancelled"
                      action={async () => {
                        await call('DELETE /triage/requests/:ref/follow-ups/:id', { params: { ref, id: item.id } });
                        await query.reload();
                      }}
                    >
                      Cancel follow-up
                    </ConfirmButton>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-5 pb-5 text-sm text-muted-foreground">None scheduled.</p>
          )
        }
      </Async>
    </Panel>
  );
}

function Files({ requestRef: ref }: { requestRef: string }) {
  const query = useQuery(`staff-files:${ref}`, (signal) => call<StaffFile[]>('GET /triage/requests/:ref/attachments', { params: { ref }, signal }));
  const { busy, error, run } = useAction();
  return (
    <Panel title="Files">
      {!!error && <div className="px-5 pb-3"><ErrorNote error={error} /></div>}
      <Async query={query} rows={1}>
        {(files) =>
          files.length ? (
            <ul className="divide-y border-t text-sm">
              {files.map((file) => (
                <li key={file.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                  <span className="min-w-40 flex-1">
                    <span className="block font-medium break-all">{file.filename}</span>
                    <span className="text-muted-foreground">{formatBytes(file.size)}, {formatDate(file.uploadedAt)}</span>
                  </span>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => void run(async () => window.location.assign((await call<{ url: string }>('GET /triage/requests/:ref/attachments/:id/download-url', { params: { ref, id: file.id } })).url))}
                  >
                    Download
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-5 pb-5 text-sm text-muted-foreground">No files attached.</p>
          )
        }
      </Async>
    </Panel>
  );
}

/** Rights officers only: the API refuses admins. */
function Notes({ requestRef: ref }: { requestRef: string }) {
  const query = useQuery(`notes:${ref}`, (signal) => call<CaseNote[]>('GET /triage/requests/:ref/notes', { params: { ref }, signal }));
  return (
    <Panel title="Case notes" intro="Written by providers. Only rights officers can read them all.">
      <Async query={query} rows={1}>
        {(notes) =>
          notes.length ? (
            <ul className="divide-y border-t text-sm">
              {notes.map((note) => (
                <li key={note.id} className="px-5 py-3">
                  <p className="whitespace-pre-wrap">{note.body}</p>
                  <p className="mt-1 text-muted-foreground">{note.provider.name}, {humanize(note.type)}, {formatDate(note.createdAt)}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-5 pb-5 text-sm text-muted-foreground">No case notes.</p>
          )
        }
      </Async>
    </Panel>
  );
}

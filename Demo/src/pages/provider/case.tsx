import { useParams } from 'react-router';
import type { CaseNote, FollowUp, OpenCase, ProviderCase, StaffFile } from '@/api/admin-types';
import { call } from '@/api/client';
import type { ConsentScope, ReferralMessage } from '@/api/types';
import { CaseNotes, History, StaffFiles } from '@/components/case-panels';
import { ConfirmButton } from '@/components/confirm-button';
import { FormChoice, readForm, TextAreaField, TextField } from '@/components/field';
import { FormDialog } from '@/components/form-dialog';
import { MessageThread } from '@/components/message-thread';
import { Facts, Page, Panel } from '@/components/page';
import { ProviderChoice } from '@/components/provider-choice';
import { Async, EmptyState } from '@/components/states';
import { StatusBadge } from '@/components/status-badge';
import { useQuery } from '@/hooks/use-query';
import { formatDate, humanize } from '@/lib/format';
import { useLiveReload } from '@/lib/live-notifications';
import { options } from '@/lib/options';
import { useSession } from '@/lib/session';
import { CASE_LABELS } from './cases';

const SHARED: Record<ConsentScope, string> = { share_summary: 'the request', share_contact: 'name and email', share_documents: 'files' };
const UNANSWERED = ['sent', 'info_requested'];

export function CasePage() {
  const { id = '' } = useParams();
  const query = useQuery(`case:${id}`, (signal) => call<ProviderCase>('GET /portal/referrals/:id', { params: { id }, signal }));
  // The student's answer changes the case's status.
  useLiveReload(query.reload);

  return (
    <Async query={query}>
      {(item) => (
        <Page
          title={item.consent ? item.request.title : `Case ${item.request.ref}`}
          intro={
            <span className="flex flex-wrap items-center gap-2">
              <span className="tabular-nums">{item.request.ref}</span>
              <StatusBadge status={item.status} label={CASE_LABELS[item.status]} />
              {item.consent && <StatusBadge status={item.request.urgency} />}
              {item.consent && item.request.status !== 'in_progress' && item.status === 'accepted' && <StatusBadge status={item.request.status} />}
            </span>
          }
          actions={item.consent && <Actions item={item} onChange={query.setData} />}
        >
          <div className="grid items-start gap-4 lg:grid-cols-[1.6fr_1fr]">
            {item.consent ? (
              <OpenPanels item={item} />
            ) : (
              <Panel><EmptyState title="You no longer have this case">Its details, messages, notes and files are hidden from your service.</EmptyState></Panel>
            )}
            <div className="space-y-4">
              {item.consent && (
                <Panel title="Details">
                  <Facts
                    items={[
                      ['Student', item.request.student?.displayName ?? 'Not shared'],
                      ['Email', item.request.student?.email ?? 'Not shared'],
                      ['Category', humanize(item.request.category)],
                      ['Passed on by', item.fromProvider?.name ?? 'Nobody'],
                      ['You may see', item.consent.scopes.map((scope) => SHARED[scope]).join(', ')],
                      ['Shared on', formatDate(item.consent.grantedAt)],
                    ]}
                  />
                </Panel>
              )}
              <Panel title="History"><History entries={item.history} /></Panel>
            </div>
          </div>
        </Page>
      )}
    </Async>
  );
}

function OpenPanels({ item }: { item: OpenCase }) {
  const { ref } = item.request;
  const params = { id: item.id };
  // Asking for information adds a message, and every move can cancel or add a reminder.
  const version = `${item.id}:${item.history.length}:${item.request.status}`;
  return (
    <div className="min-w-0 space-y-4">
      <Panel title="What it is about">
        <p className="px-5 pb-5 text-[0.95rem] leading-relaxed break-words whitespace-pre-wrap">{item.request.description}</p>
      </Panel>
      <Panel title="Messages with the student" className="px-5 pb-5">
        <MessageThread
          id={version}
          me="provider"
          other={item.request.student?.displayName ?? 'the student'}
          open={item.status !== 'closed'}
          load={(signal) => call<ReferralMessage[]>('GET /portal/referrals/:id/messages', { params, signal })}
          send={(body) => call('POST /portal/referrals/:id/messages', { params, body: { body } })}
        />
      </Panel>
      <Notes requestRef={ref} writable={item.status === 'accepted'} />
      {item.consent.scopes.includes('share_documents') ? (
        <StaffFiles
          id={item.id}
          load={(signal) => call<StaffFile[]>('GET /portal/requests/:ref/attachments', { params: { ref }, signal })}
          link={(id) => call<{ url: string }>('GET /portal/requests/:ref/attachments/:id/download-url', { params: { ref, id } })}
        />
      ) : (
        <Panel title="Files"><p className="px-5 pb-5 text-sm text-muted-foreground">The student chose not to share their files.</p></Panel>
      )}
      <FollowUps requestRef={ref} version={version} />
    </div>
  );
}

function Actions({ item, onChange }: { item: OpenCase; onChange: (item: ProviderCase) => void }) {
  const params = { id: item.id };
  const setStatus = async (status: string, note?: string) => onChange(await call('PATCH /portal/requests/:ref/status', { params: { ref: item.request.ref }, body: { status, note } }));
  const accepted = item.status === 'accepted';
  const { status } = item.request;
  return (
    <>
      {UNANSWERED.includes(item.status) && (
        <ConfirmButton
          title="Accept this case?"
          description="It becomes yours, and the student is told."
          success="Case accepted"
          action={async () => onChange(await call('POST /portal/referrals/:id/accept', { params }))}
        >
          Accept
        </ConfirmButton>
      )}
      {item.status === 'sent' && (
        <FormDialog
          variant="secondary"
          trigger="Ask for information"
          title="Ask the student for information"
          description="Sent as a message. The case waits for their reply."
          submit="Send question"
          success="Question sent"
          action={async (form) => onChange(await call('POST /portal/referrals/:id/request-info', { params, body: readForm(form) }))}
        >
          <TextAreaField label="Your question" name="message" maxLength={2000} rows={4} required />
        </FormDialog>
      )}
      {accepted && status === 'in_progress' && (
        <ConfirmButton
          title="Mark this case as resolved?"
          description="The student is told and can close it. You can reopen it until then."
          note="What was done (the student sees this)"
          success="Case resolved"
          action={(note) => setStatus('resolved', note)}
        >
          Mark as resolved
        </ConfirmButton>
      )}
      {accepted && (status === 'resolved' || status === 'escalated_emergency') && (
        <ConfirmButton
          variant="secondary"
          title={status === 'resolved' ? 'Reopen this case?' : 'Carry on with this case?'}
          description="It goes back to in progress."
          note="Why (the student sees this)"
          success="Case in progress"
          action={(note) => setStatus('in_progress', note)}
        >
          {status === 'resolved' ? 'Reopen' : 'Carry on'}
        </ConfirmButton>
      )}
      {(UNANSWERED.includes(item.status) || accepted) && status !== 'resolved' && <PassOn item={item} onChange={onChange} />}
      {UNANSWERED.includes(item.status) && (
        <ConfirmButton
          variant="ghost"
          title="Decline this case?"
          description="It goes back to SIA staff and you lose access to it."
          note="Why (SIA staff may read this)"
          noteRequired
          success="Case declined"
          action={async (note) => onChange(await call('POST /portal/referrals/:id/decline', { params, body: { note } }))}
        >
          Decline
        </ConfirmButton>
      )}
    </>
  );
}

function PassOn({ item, onChange }: { item: OpenCase; onChange: (item: ProviderCase) => void }) {
  const { user } = useSession();
  return (
    <FormDialog
      variant="secondary"
      trigger="Pass on"
      title="Pass this case to another service"
      description="You lose access to it. The student must agree before the other service sees anything."
      submit="Pass on"
      success="Case passed on"
      action={async (form) => onChange(await call('POST /portal/referrals/:id/redirect', { params: { id: item.id }, body: readForm(form) }))}
    >
      <ProviderChoice category={item.request.category} exclude={user?.providerId} />
      <TextField label="Why" name="note" maxLength={500} required hint="The other service and SIA staff may read it. Leave out private details." />
    </FormDialog>
  );
}

function Notes({ requestRef: ref, writable }: { requestRef: string; writable: boolean }) {
  const query = useQuery(`case-notes:${ref}`, (signal) => call<CaseNote[]>('GET /portal/requests/:ref/notes', { params: { ref }, signal }));
  return (
    <Panel
      title="Case notes"
      intro={writable ? 'For your service. Rights officers can read them; the student and admins can’t.' : 'You can write notes while the case is accepted.'}
      actions={
        writable && (
          <FormDialog
            size="sm"
            variant="secondary"
            trigger="Add a note"
            title="Add a case note"
            description="Notes can't be changed or deleted here."
            submit="Add note"
            success="Note added"
            action={async (form) => {
              await call('POST /portal/requests/:ref/notes', { params: { ref }, body: readForm(form) });
              await query.reload();
            }}
          >
            <FormChoice label="Type" name="type" defaultValue="note" options={options(['note', 'intervention', 'contact_attempt'])} />
            <TextAreaField label="Note" name="body" maxLength={5000} rows={5} required />
          </FormDialog>
        )
      }
    >
      <CaseNotes query={query} />
    </Panel>
  );
}

function FollowUps({ requestRef: ref, version }: { requestRef: string; version: string }) {
  const query = useQuery(`case-follow-ups:${version}`, (signal) => call<FollowUp[]>('GET /portal/requests/:ref/follow-ups', { params: { ref }, signal }));
  return (
    <Panel title="Follow-ups" intro="Reminders SIA sends about this case.">
      <Async query={query} rows={1}>
        {(items) =>
          items.length ? (
            <ul className="divide-y border-t text-sm">
              {items.map((entry) => (
                <li key={entry.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                  <span className="min-w-40 flex-1">
                    <span className="block font-medium">{humanize(entry.type)}, for {entry.audience === 'provider' ? 'your service' : `the ${entry.audience}`}</span>
                    <span className="text-muted-foreground">{formatDate(entry.dueAt)}{entry.outcome && `. ${humanize(entry.outcome)}`}</span>
                  </span>
                  <StatusBadge status={entry.status} />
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

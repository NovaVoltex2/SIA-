import { type FormEvent, useState } from 'react';
import { useParams } from 'react-router';
import { call } from '@/api/client';
import type { ConsentScope, Referral, ReferralMessage, RequestDetail } from '@/api/types';
import { ConfirmButton } from '@/components/confirm-button';
import { ConsentScopes, SCOPE_LABELS } from '@/components/consent-scopes';
import { Facts, Page, Panel } from '@/components/page';
import { RequestFiles } from '@/components/request-files';
import { Async, EmptyState, ErrorNote } from '@/components/states';
import { StatusBadge } from '@/components/status-badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useAction } from '@/hooks/use-action';
import { useQuery } from '@/hooks/use-query';
import { formatDate, humanize } from '@/lib/format';
import { cn } from '@/lib/utils';

const FINISHED = ['closed', 'withdrawn'];
/** The provider can read and answer messages. */
const CAN_MESSAGE = ['sent', 'info_requested', 'accepted'];

export function RequestDetailPage() {
  const { ref = '' } = useParams();
  const query = useQuery(`request:${ref}`, (signal) => call<RequestDetail>('GET /requests/:ref', { params: { ref }, signal }));

  return (
    <Async query={query}>
      {(request) => {
        const finished = FINISHED.includes(request.status);
        return (
          <Page
            title={request.title}
            intro={
              <span className="flex flex-wrap items-center gap-2">
                <span className="tabular-nums">{request.ref}</span>
                <StatusBadge status={request.status} />
              </span>
            }
            actions={
              <>
                <Button variant="ghost" onClick={() => void query.reload()} disabled={query.loading}>Refresh</Button>
                {request.status === 'resolved' && (
                  <ConfirmButton
                    title="Close this request?"
                    description="This confirms the help is done. A closed request can't be reopened."
                    note="Note"
                    success="Request closed"
                    action={async (note) => query.setData(await call('POST /requests/:ref/close', { params: { ref }, body: { note } }))}
                  >
                    Close request
                  </ConfirmButton>
                )}
                {!finished && request.status !== 'resolved' && (
                  <ConfirmButton
                    variant="destructive"
                    title="Withdraw this request?"
                    description="Services lose access to it and your consents end. You can't undo this."
                    note="Reason"
                    success="Request withdrawn"
                    action={async (note) => query.setData(await call('POST /requests/:ref/withdraw', { params: { ref }, body: { note } }))}
                  >
                    Withdraw request
                  </ConfirmButton>
                )}
              </>
            }
          >
            <div className="grid items-start gap-4 lg:grid-cols-[1.6fr_1fr]">
              <div className="space-y-4">
                <Panel title="What you wrote">
                  <p className="px-5 pb-5 text-[0.95rem] leading-relaxed break-words whitespace-pre-wrap">{request.description}</p>
                </Panel>
                <Panel title="Services" intro="Who your request was proposed to, and what they may see.">
                  {request.referrals.length ? (
                    <div className="divide-y border-t">
                      {request.referrals.map((referral) => (
                        <ReferralItem key={referral.id} requestRef={ref} referral={referral} onChange={query.setData} />
                      ))}
                    </div>
                  ) : (
                    <EmptyState title="No service yet">{finished ? 'This request ended before one was proposed.' : 'SIA staff will propose one, and you decide whether to share.'}</EmptyState>
                  )}
                </Panel>
                <RequestFiles requestRef={ref} editable={!finished} />
              </div>
              <div className="space-y-4">
                <Panel title="Details">
                  <Facts
                    items={[
                      ['Category', humanize(request.category)],
                      ['Urgency', <StatusBadge status={request.urgency} />],
                      ['Created', formatDate(request.createdAt)],
                      ['Updated', formatDate(request.updatedAt)],
                    ]}
                  />
                </Panel>
                <Panel title="History">
                  <ol className="space-y-3 px-5 pb-5 text-sm">
                    {request.history.map((entry, index) => (
                      <li key={index}>
                        <span className="font-medium">{humanize(entry.status)}</span>
                        <span className="block text-muted-foreground">{formatDate(entry.at)}</span>
                        {entry.note && <span className="block break-words">{entry.note}</span>}
                      </li>
                    ))}
                  </ol>
                </Panel>
              </div>
            </div>
          </Page>
        );
      }}
    </Async>
  );
}

function ReferralItem({ requestRef, referral, onChange }: { requestRef: string; referral: Referral; onChange: (request: RequestDetail) => void }) {
  const [scopes, setScopes] = useState<ConsentScope[]>(['share_summary']);
  const [showMessages, setShowMessages] = useState(false);
  const { busy, error, run } = useAction();
  const params = { ref: requestRef, referralId: referral.id };
  const { consent } = referral;
  const canRevoke = consent && !consent.revokedAt && CAN_MESSAGE.includes(referral.status);

  return (
    <article className="space-y-3 px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">{referral.provider.name}</h3>
        <StatusBadge status={referral.status} />
      </div>
      {consent && (
        <p className="text-sm text-muted-foreground">
          {consent.revokedAt ? `You took back your consent on ${formatDate(consent.revokedAt)}.` : `They may see: ${consent.scopes.map((scope) => SCOPE_LABELS[scope].toLowerCase()).join(', ')}.`}
        </p>
      )}
      {referral.needsConsent && (
        <div className="space-y-4 rounded-lg bg-muted p-4">
          <ConsentScopes value={scopes} onChange={setScopes} />
          <ErrorNote error={error} />
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy} onClick={() => void run(async () => onChange(await call('POST /requests/:ref/referrals/:referralId/consent', { params, body: { scopes } })), 'Request shared')}>
              Share my request
            </Button>
            <Button variant="outline" className="bg-card" disabled={busy} onClick={() => void run(async () => onChange(await call('POST /requests/:ref/referrals/:referralId/decline-consent', { params })), 'Not shared')}>
              Don’t share
            </Button>
          </div>
        </div>
      )}
      {!referral.needsConsent && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" aria-expanded={showMessages} onClick={() => setShowMessages(!showMessages)}>
            {showMessages ? 'Hide messages' : 'Messages'}
          </Button>
          {canRevoke && (
            <ConfirmButton
              size="sm"
              variant="ghost"
              title="Take back your consent?"
              description={`${referral.provider.name} loses access and stops working on your request.`}
              success="Consent taken back"
              action={async () => onChange(await call('POST /requests/:ref/consents/:consentId/revoke', { params: { ref: requestRef, consentId: consent.id } }))}
            >
              Take back consent
            </ConfirmButton>
          )}
        </div>
      )}
      {showMessages && <Thread params={params} open={CAN_MESSAGE.includes(referral.status)} providerName={referral.provider.name} />}
    </article>
  );
}

function Thread({ params, open, providerName }: { params: { ref: string; referralId: string }; open: boolean; providerName: string }) {
  const query = useQuery(`thread:${params.referralId}`, (signal) =>
    call<ReferralMessage[]>('GET /requests/:ref/referrals/:referralId/messages', { params, signal }),
  );
  const { busy, error, run } = useAction();
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const body = String(new FormData(form).get('body')).trim();
    if (!body) return;
    void run(async () => {
      await call('POST /requests/:ref/referrals/:referralId/messages', { params, body: { body } });
      form.reset();
      await query.reload();
    }, 'Message sent');
  };
  return (
    <div className="rounded-lg bg-muted">
      <Async query={query} rows={2}>
        {(messages) =>
          messages.length ? (
            <ul className="max-h-80 space-y-3 overflow-y-auto p-4 text-sm">
              {messages.map((message) => (
                <li key={message.id} className={cn('w-fit max-w-[85%] rounded-xl px-3 py-2', message.from === 'student' ? 'ml-auto bg-primary text-primary-foreground' : 'bg-card')}>
                  <p className="break-words whitespace-pre-wrap">{message.body}</p>
                  <p className="mt-1 text-xs opacity-75">{message.from === 'student' ? 'You' : providerName}, {formatDate(message.createdAt)}</p>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="No messages yet" />
          )
        }
      </Async>
      {open ? (
        <form onSubmit={submit} className="space-y-2 border-t p-3">
          <Textarea name="body" aria-label={`Message to ${providerName}`} placeholder={`Write to ${providerName}`} maxLength={2000} required className="bg-card" />
          <ErrorNote error={error} />
          <Button type="submit" size="sm" disabled={busy}>Send message</Button>
        </form>
      ) : (
        <p className="border-t p-3 text-sm text-muted-foreground">Messages are possible only while the service has your request.</p>
      )}
    </div>
  );
}

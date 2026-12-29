import { type FormEvent, useState } from 'react';
import { call, refreshTokens } from '@/api/client';
import { ConfirmButton } from '@/components/confirm-button';
import { TextField } from '@/components/field';
import { Facts, Page, Panel } from '@/components/page';
import { Async, ErrorNote } from '@/components/states';
import { TwoStepPanel } from '@/components/two-step-panel';
import { StatusBadge } from '@/components/status-badge';
import { Button } from '@/components/ui/button';
import { useAction } from '@/hooks/use-action';
import { useQuery } from '@/hooks/use-query';
import { formatDate, humanize } from '@/lib/format';
import { useSession } from '@/lib/session';

export function AccountPage() {
  const { user, isStudent, signOut, reload, forget } = useSession();
  const { busy, error, run } = useAction();
  const password = useAction();
  if (!user) return null;

  const changePassword = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void password.run(async () => {
      await call('POST /auth/password/change', { body: { currentPassword: form.get('currentPassword'), newPassword: form.get('newPassword') } });
      forget(); // The server signed every device out.
    }, 'Password changed. Sign in with the new one.');
  };

  return (
    <Page
      title="Account"
      actions={
        <>
          <Button variant="ghost" onClick={() => void reload()}>Reload account</Button>
          <Button variant="outline" className="bg-card" disabled={busy} onClick={() => void run(signOut, 'Signed out')}>Sign out</Button>
        </>
      }
    >
      <ErrorNote error={error} />
      <Panel title={user.displayName}>
        <Facts
          items={[
            ['Email', user.email],
            ['Status', <StatusBadge status={user.status} />],
            ['Role', user.roles.map(humanize).join(', ')],
            ...(user.student
              ? ([
                  ['Institution', user.student.institution],
                  ['Matricule', user.student.matricule],
                  ['Faculty', user.student.faculty],
                ] as [string, string | undefined][])
              : []),
            ['Last sign-in', formatDate(user.lastLoginAt)],
            ['Created', formatDate(user.createdAt)],
          ]}
        />
      </Panel>
      <div className="grid items-start gap-4 md:grid-cols-2">
        <Panel title="Change password" intro="Signs you out everywhere, here too." className="px-5 pb-5">
          <form onSubmit={changePassword} className="space-y-4">
            <TextField label="Current password" name="currentPassword" type="password" autoComplete="current-password" required />
            <TextField label="New password" name="newPassword" type="password" autoComplete="new-password" minLength={10} maxLength={128} hint="At least 10 characters." required />
            <ErrorNote error={password.error} />
            <Button type="submit" disabled={password.busy}>Change password</Button>
          </form>
        </Panel>
        <div className="space-y-4">
          {isStudent ? <WhatsAppPanel /> : <TwoStepPanel />}
          <Panel title="Session" intro="The portal renews your access by itself. You can also do it now to test it." className="px-5 pb-5">
            <Button variant="secondary" disabled={busy} onClick={() => void run(refreshTokens, 'New access token received')}>Get a new access token</Button>
          </Panel>
        </div>
      </div>
    </Page>
  );
}

interface LinkCode {
  code: string;
  expiresAt: string;
  instructions: { en: string; fr: string };
}

function WhatsAppPanel() {
  const query = useQuery('whatsapp', (signal) => call<{ linked: boolean; available: boolean }>('GET /me/whatsapp', { signal }));
  const [code, setCode] = useState<LinkCode>();
  const { busy, error, run } = useAction();
  return (
    <Panel title="WhatsApp" className="space-y-3 px-5 pb-5 text-sm">
      <Async query={query} rows={1}>
        {({ linked, available }) => (
          <>
            <p>{linked ? 'A WhatsApp number is linked to your account.' : 'No WhatsApp number is linked.'}</p>
            {!available && <p className="text-muted-foreground">This backend has no WhatsApp connection, so a code can be created but not used.</p>}
            {code && (
              <div className="rounded-lg bg-muted p-3" role="status">
                <p className="text-2xl tracking-widest tabular-nums">{code.code}</p>
                <p className="mt-1">{code.instructions.en}</p>
                <p className="text-muted-foreground">Expires {formatDate(code.expiresAt)}</p>
              </div>
            )}
            <ErrorNote error={error} />
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" disabled={busy} onClick={() => void run(async () => setCode(await call<LinkCode>('POST /me/whatsapp/link-code')))}>Get a link code</Button>
              <Button variant="ghost" onClick={() => void query.reload()}>Check again</Button>
              <ConfirmButton
                variant="ghost"
                title="Unlink WhatsApp?"
                description="SIA stops answering that number as you. Your requests and conversations stay."
                success="WhatsApp unlinked"
                action={async () => {
                  await call('DELETE /me/whatsapp');
                  setCode(undefined);
                  await query.reload();
                }}
              >
                Unlink
              </ConfirmButton>
            </div>
          </>
        )}
      </Async>
    </Panel>
  );
}

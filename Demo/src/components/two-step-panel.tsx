import { type FormEvent, useState } from 'react';
import { call } from '@/api/client';
import { ConfirmButton } from '@/components/confirm-button';
import { readForm, TextField } from '@/components/field';
import { FormDialog } from '@/components/form-dialog';
import { Panel } from '@/components/page';
import { Async, ErrorNote } from '@/components/states';
import { Button } from '@/components/ui/button';
import { useAction } from '@/hooks/use-action';
import { useQuery } from '@/hooks/use-query';
import { useSession } from '@/lib/session';

interface Mfa {
  enabled: boolean;
  required: boolean;
  recoveryCodesLeft: number;
}
interface Enrollment {
  secret: string;
  uri: string;
}

/** Staff only: students have no two-step login. */
export function TwoStepPanel() {
  const { forget } = useSession();
  const query = useQuery('mfa', (signal) => call<Mfa>('GET /auth/mfa', { signal }));
  const [enrollment, setEnrollment] = useState<Enrollment>();
  const [codes, setCodes] = useState<{ list: string[]; signedOut: boolean }>();
  const { busy, error, run } = useAction();

  const confirm = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const { code } = readForm(event.currentTarget);
    void run(async () => {
      const { recoveryCodes } = await call<{ recoveryCodes: string[] }>('POST /auth/mfa/confirm', { body: { code } });
      setEnrollment(undefined);
      setCodes({ list: recoveryCodes, signedOut: true });
    }, 'Two-step login is on');
  };
  const askPassword = <TextField label="Your password" name="password" type="password" autoComplete="current-password" required />;

  if (codes) {
    return (
      <Panel title="Save your recovery codes" intro="Each one signs you in once if you lose your phone. They are not shown again." className="space-y-3 px-5 pb-5">
        <ul className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-3 text-sm tabular-nums">{codes.list.map((code) => <li key={code}>{code}</li>)}</ul>
        <Button
          onClick={() => {
            if (codes.signedOut) return forget(); // The server ended every session, this one too.
            setCodes(undefined);
            void query.reload();
          }}
        >
          {codes.signedOut ? 'I saved them, sign in again' : 'I saved them'}
        </Button>
      </Panel>
    );
  }
  if (enrollment) {
    return (
      <Panel title="Add SIA to your authenticator app" className="space-y-4 px-5 pb-5 text-sm">
        <p>In the app, choose to enter a key by hand, and type this one:</p>
        <p className="rounded-lg bg-muted p-3 break-all">{enrollment.secret}</p>
        <p>On a phone, you can <a className="underline underline-offset-4" href={enrollment.uri}>open it in the app</a> instead.</p>
        <form onSubmit={confirm} className="space-y-4">
          <TextField label="Code from the app" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} hint="If it is refused, wait for the next code. Confirming signs you out everywhere, here too." required />
          <ErrorNote error={error} />
          <div className="flex gap-2">
            <Button type="submit" disabled={busy}>Confirm</Button>
            <Button type="button" variant="ghost" onClick={() => setEnrollment(undefined)}>Cancel</Button>
          </div>
        </form>
      </Panel>
    );
  }
  return (
    <Panel title="Two-step login" className="space-y-3 px-5 pb-5 text-sm">
      <Async query={query} rows={1}>
        {(mfa) =>
          mfa.enabled ? (
            <>
              <p>On. {mfa.recoveryCodesLeft} recovery codes left.</p>
              <div className="flex flex-wrap gap-2">
                <ConfirmButton
                  variant="secondary"
                  title="Get new recovery codes?"
                  description="The old ones stop working."
                  success="New codes created"
                  action={async () => setCodes({ list: (await call<{ recoveryCodes: string[] }>('POST /auth/mfa/recovery-codes')).recoveryCodes, signedOut: false })}
                >
                  New recovery codes
                </ConfirmButton>
                <FormDialog variant="secondary" trigger="Change phone" title="Move to another authenticator" description="The current one works until you confirm the new one." submit="Continue" success="Add the new key to your app" action={async (form) => setEnrollment(await call('POST /auth/mfa/replace', { body: readForm(form) }))}>
                  {askPassword}
                </FormDialog>
                <FormDialog
                  variant="ghost"
                  trigger="Turn off"
                  title="Turn off two-step login?"
                  description="Your password alone will be enough to sign in."
                  submit="Turn off"
                  success="Two-step login is off"
                  action={async (form) => {
                    await call('POST /auth/mfa/disable', { body: readForm(form) });
                    await query.reload();
                  }}
                >
                  {askPassword}
                </FormDialog>
              </div>
            </>
          ) : (
            <>
              <p>{mfa.required ? 'This backend requires it: the staff pages stay closed until you set it up.' : 'Off. With it, signing in also needs a code from your phone.'}</p>
              <FormDialog trigger="Set it up" title="Set up two-step login" description="You need an authenticator app on your phone." submit="Continue" success="Add the key to your app" action={async (form) => setEnrollment(await call('POST /auth/mfa/enroll', { body: readForm(form) }))}>
                {askPassword}
              </FormDialog>
            </>
          )
        }
      </Async>
    </Panel>
  );
}

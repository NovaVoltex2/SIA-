import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router';
import { ApiError, call, type Tokens } from '@/api/client';
import type { User } from '@/api/types';
import { ApiLogButton } from '@/components/api-log';
import { TextField } from '@/components/field';
import { SparkMark } from '@/components/spark-mark';
import { RegisterFields, readRegisterForm } from '@/components/register-fields';
import { ErrorNote } from '@/components/states';
import { Button } from '@/components/ui/button';
import { useAction } from '@/hooks/use-action';
import { useSession } from '@/lib/session';

type SignInResult = Tokens & { user: User };

function AuthPage({ title, intro, children, footer }: { title: string; intro?: string; children: ReactNode; footer: ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-4 py-10">
      <SparkMark />
      <h1 className="mt-4 text-center text-2xl tracking-tight">{title}</h1>
      {intro && <p className="mt-1 max-w-sm text-center text-sm text-muted-foreground">{intro}</p>}
      <div className="mt-6 w-full max-w-md rounded-xl bg-card p-5">{children}</div>
      <div className="mt-4 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-sm">
        {footer}
        <ApiLogButton className="text-muted-foreground underline-offset-4 hover:underline" />
      </div>
    </main>
  );
}

const link = 'underline-offset-4 hover:underline';

export function SignInPage() {
  const { user, signIn } = useSession();
  const location = useLocation();
  const navigate = useNavigate();
  const { busy, error, run } = useAction();
  const needsCode = error instanceof ApiError && error.error === 'mfa_required';
  const [askCode, setAskCode] = useState(false);
  useEffect(() => {
    if (needsCode) setAskCode(true);
  }, [needsCode]);

  const from = (location.state as { from?: string } | null)?.from ?? '/';
  if (user) return <Navigate to={from} replace />;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const code = String(form.get('code') ?? '').trim();
    void run(async () => {
      signIn(
        await call<SignInResult>('POST /auth/sign-in', {
          auth: false,
          body: {
            email: form.get('email'),
            password: form.get('password'),
            ...(code && (/^\d{6}$/.test(code) ? { code } : { recoveryCode: code })),
          },
        }),
      );
      navigate(from, { replace: true });
    }, 'Signed in');
  };

  return (
    <AuthPage
      title="Sign in to the SIA demo"
      intro="For trying the student, provider, staff and admin sides of SIA. What you see depends on your account."
      footer={
        <>
          <Link to="/register" className={link}>Create a student account</Link>
          <Link to="/forgot-password" className={link}>Forgot password</Link>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4">
        <TextField label="Email" name="email" type="email" autoComplete="username" required />
        <TextField label="Password" name="password" type="password" autoComplete="current-password" required />
        {askCode && <TextField label="Two-step code" name="code" autoComplete="one-time-code" hint="6 digits from the authenticator app, or a recovery code." autoFocus required />}
        <ErrorNote error={error} />
        <Button type="submit" size="lg" className="w-full" disabled={busy}>Sign in</Button>
      </form>
    </AuthPage>
  );
}

/** Where the emailed staff invite leads. */
export function AcceptInvitePage() {
  const [search] = useSearchParams();
  const navigate = useNavigate();
  const token = search.get('token') ?? '';
  const { busy, error, run } = useAction();
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(async () => {
      await call('POST /invites/accept', { auth: false, body: { token, name: form.get('name'), password: form.get('password') } });
      navigate('/sign-in', { replace: true });
    }, 'Account created. Sign in with your email and new password.');
  };
  return (
    <AuthPage title="Join SIA" intro="Choose your name and password. Your email and role come from the invite." footer={<Link to="/sign-in" className={link}>Sign in</Link>}>
      {token ? (
        <form onSubmit={submit} className="space-y-4">
          <TextField label="Full name" name="name" autoComplete="name" minLength={2} maxLength={100} required />
          <TextField label="Password" name="password" type="password" autoComplete="new-password" minLength={10} maxLength={128} hint="At least 10 characters." required />
          <ErrorNote error={error} />
          <Button type="submit" size="lg" className="w-full" disabled={busy}>Create account</Button>
        </form>
      ) : (
        <p className="text-sm">Open the link from your invite email. It holds the code this page needs.</p>
      )}
    </AuthPage>
  );
}

export function RegisterPage() {
  const { user, signIn } = useSession();
  const { busy, error, run } = useAction();
  if (user) return <Navigate to="/" replace />;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const body = readRegisterForm(event.currentTarget);
    void run(async () => signIn(await call<SignInResult>('POST /auth/register', { auth: false, body })), 'Account created');
  };

  return (
    <AuthPage title="Create a student account" footer={<Link to="/sign-in" className={link}>I already have an account</Link>}>
      <form onSubmit={submit} className="space-y-4">
        <RegisterFields />
        <ErrorNote error={error} />
        <Button type="submit" size="lg" className="w-full" disabled={busy}>Create account</Button>
      </form>
    </AuthPage>
  );
}

export function ForgotPasswordPage() {
  const { busy, error, run } = useAction();
  const [sent, setSent] = useState(false);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const email = new FormData(event.currentTarget).get('email');
    void run(async () => {
      setSent(false);
      await call('POST /auth/password/forgot', { auth: false, body: { email } });
      setSent(true);
    });
  };
  return (
    <AuthPage title="Reset your password" intro="We email you a link that works once, for an hour." footer={<Link to="/sign-in" className={link}>Back to sign in</Link>}>
      <form onSubmit={submit} className="space-y-4">
        <TextField label="Email" name="email" type="email" autoComplete="username" required />
        <ErrorNote error={error} />
        {sent && <p role="status" className="text-sm">If that address has an account, a link is on its way. Locally, open it in Mailpit at http://localhost:8025.</p>}
        <Button type="submit" size="lg" className="w-full" disabled={busy}>Send the link</Button>
      </form>
    </AuthPage>
  );
}

export function ResetPasswordPage() {
  const [search, setSearch] = useSearchParams();
  const [token] = useState(() => search.get('token') ?? '');
  const navigate = useNavigate();
  const { forget } = useSession();
  const { busy, error, run } = useAction();
  // Keep the token out of the address bar and the browser history.
  useEffect(() => {
    if (search.has('token')) setSearch({}, { replace: true });
  }, [search, setSearch]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(async () => {
      await call('POST /auth/password/reset', { auth: false, body: { token: token || form.get('token'), password: form.get('password') } });
      forget(); // Every device was signed out.
      navigate('/sign-in', { replace: true });
    }, 'Password changed. Sign in with the new one.');
  };
  return (
    <AuthPage title="Choose a new password" footer={<Link to="/forgot-password" className={link}>Get a new link</Link>}>
      <form onSubmit={submit} className="space-y-4">
        {!token && <TextField label="Token from the emailed link" name="token" hint="The part after token= in the link." required />}
        <TextField label="New password" name="password" type="password" autoComplete="new-password" minLength={10} maxLength={128} hint="At least 10 characters." required />
        <ErrorNote error={error} />
        <Button type="submit" size="lg" className="w-full" disabled={busy}>Change password</Button>
      </form>
    </AuthPage>
  );
}

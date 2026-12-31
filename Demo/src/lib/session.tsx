import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { call, getTokens, setSignedOutHandler, setTokens, type Tokens } from '@/api/client';
import type { User } from '@/api/types';

interface Session {
  user: User | null;
  /** Checking a saved sign-in. */
  loading: boolean;
  /** The saved sign-in could not be checked (backend down). */
  error: unknown;
  isStudent: boolean;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  /** Rights officers and admins: the request queue and the reports. */
  isTriage: boolean;
  /** Staff of a service: the cases sent to it and its listing. */
  isProvider: boolean;
  signIn: (result: Tokens & { user: User }) => void;
  signOut: () => Promise<void>;
  /** Forgets the sign-in here, when the server already ended it. */
  forget: () => void;
  reload: () => Promise<void>;
}

const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(() => !!getTokens());
  const [error, setError] = useState<unknown>();

  const forget = useCallback(() => {
    setTokens(null);
    setUser(null);
  }, []);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(undefined);
    try {
      setUser(await call<User>('GET /auth/me'));
    } catch (cause) {
      if (getTokens()) setError(cause);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setSignedOutHandler(() => {
      setUser(null);
      toast.error('Your session ended. Sign in again.');
    });
    if (getTokens()) void reload();
  }, [reload]);

  const value = useMemo<Session>(
    () => ({
      user,
      loading,
      error,
      isStudent: !!user?.roles.includes('student'),
      isAdmin: !!user?.roles.some((role) => role === 'admin' || role === 'super_admin'),
      isSuperAdmin: !!user?.roles.includes('super_admin'),
      isTriage: !!user?.roles.some((role) => role === 'rights_officer' || role === 'admin' || role === 'super_admin'),
      isProvider: !!user?.providerId && user.roles.some((role) => role === 'provider' || role === 'rights_officer'),
      signIn: ({ user: next, ...tokens }) => {
        setTokens(tokens);
        setUser(next);
      },
      signOut: async () => {
        const refreshToken = getTokens()?.refreshToken;
        try {
          if (refreshToken) await call('POST /auth/sign-out', { body: { refreshToken }, auth: false });
        } finally {
          forget();
        }
      },
      forget,
      reload,
    }),
    [user, loading, error, forget, reload],
  );
  return <SessionContext value={value}>{children}</SessionContext>;
}

export function useSession() {
  const session = useContext(SessionContext);
  if (!session) throw new Error('useSession needs SessionProvider');
  return session;
}

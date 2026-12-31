import { useState } from 'react';
import { toast } from 'sonner';
import { ApiError } from '@/api/client';

export function errorText(error: unknown) {
  if (error instanceof ApiError) return error.status ? `${error.status} ${error.message}` : error.message;
  return error instanceof Error ? error.message : String(error);
}

/** Runs a change: tracks progress, keeps the error for the form, and tells the user how it went. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();

  async function run<T>(action: () => Promise<T>, success?: string): Promise<T | undefined> {
    setBusy(true);
    setError(undefined);
    try {
      const result = await action();
      if (success) toast.success(success);
      return result;
    } catch (cause) {
      setError(cause);
      toast.error(errorText(cause));
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  return { busy, error, run, setError };
}

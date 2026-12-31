import { useCallback, useEffect, useRef, useState } from 'react';
import type { CursorPage } from '@/api/types';

/** Loads data when `key` changes. The latest call wins; `reload` keeps the old data on screen. */
export function useQuery<T>(key: string, load: (signal: AbortSignal) => Promise<T>) {
  const [state, setState] = useState<{ key: string; data?: T; error?: unknown; loading: boolean }>({ key, loading: true });
  const loadRef = useRef(load);
  loadRef.current = load;
  const controller = useRef<AbortController>(undefined);

  const reload = useCallback(async () => {
    controller.current?.abort();
    const current = (controller.current = new AbortController());
    setState((old) => ({ key, data: old.key === key ? old.data : undefined, loading: true }));
    try {
      const data = await loadRef.current(current.signal);
      if (!current.signal.aborted) setState({ key, data, loading: false });
    } catch (error) {
      if (!current.signal.aborted) setState((old) => ({ key, data: old.data, error, loading: false }));
    }
  }, [key]);

  useEffect(() => {
    void reload();
    return () => controller.current?.abort();
  }, [reload]);

  const setData = useCallback((data: T) => setState({ key, data, loading: false }), [key]);
  // Never show one key's data under another, not even for the render before the effect runs.
  const current = state.key === key;
  return { data: current ? state.data : undefined, error: current ? state.error : undefined, loading: !current || state.loading, reload, setData };
}

/** A cursor-paged list with "Load more". */
export function usePagedList<T>(key: string, load: (cursor: string | undefined, signal: AbortSignal) => Promise<CursorPage<T>>) {
  const first = useQuery(key, (signal) => load(undefined, signal));
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<unknown>();

  const loadMore = async () => {
    const page = first.data;
    if (!page?.nextCursor) return;
    setLoadingMore(true);
    setMoreError(undefined);
    try {
      const next = await load(page.nextCursor, new AbortController().signal);
      first.setData({ items: [...page.items, ...next.items], nextCursor: next.nextCursor });
    } catch (error) {
      setMoreError(error);
    } finally {
      setLoadingMore(false);
    }
  };

  return { ...first, items: first.data?.items, nextCursor: first.data?.nextCursor, loadMore, loadingMore, moreError };
}

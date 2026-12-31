import { CircleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { ApiError } from '@/api/client';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';

/** What the API said, in full: status, every validation message, and the id to find it in the server log. */
export function ErrorNote({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  if (!error) return null;
  const api = error instanceof ApiError ? error : null;
  const messages = api?.messages ?? [error instanceof Error ? error.message : String(error)];
  return (
    <Alert variant="destructive" className="bg-destructive/5">
      <CircleAlert />
      <AlertTitle>{api?.status ? `${api.status} ${api.error}` : (api?.error ?? 'Something went wrong')}</AlertTitle>
      <AlertDescription>
        {messages.length > 1 ? (
          <ul className="list-disc pl-4">
            {messages.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        ) : (
          <p>{messages[0]}</p>
        )}
        {api?.requestId && <p className="mt-1 text-xs break-all opacity-80">Request id: {api.requestId}</p>}
        {onRetry && (
          <Button size="sm" variant="outline" className="mt-2 bg-card text-foreground" onClick={onRetry}>
            Try again
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="px-6 py-12 text-center">
      <p className="font-medium">{title}</p>
      {children && <div className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">{children}</div>}
    </div>
  );
}

export function LoadingRows({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3 p-4" role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton key={index} className="h-10 w-full" />
      ))}
    </div>
  );
}

interface AsyncProps<T> {
  query: { data: T | undefined; error: unknown; loading: boolean; reload: () => void };
  rows?: number;
  children: (data: T) => ReactNode;
}

/** Loading, error and loaded states of a query. An error never hides data already on screen. */
export function Async<T>({ query, rows, children }: AsyncProps<T>) {
  return (
    <>
      {!!query.error && (
        <div className="p-4">
          <ErrorNote error={query.error} onRetry={query.reload} />
        </div>
      )}
      {query.data !== undefined ? children(query.data) : query.loading ? <LoadingRows rows={rows} /> : null}
    </>
  );
}

export function LoadMore({
  list,
}: {
  list: { nextCursor?: string | null; loadMore: () => void; loadingMore: boolean; moreError: unknown };
}) {
  if (!list.nextCursor && !list.moreError) return null;
  return (
    <div className="space-y-3 border-t p-3 text-center">
      <ErrorNote error={list.moreError} />
      <Button variant="ghost" onClick={list.loadMore} disabled={list.loadingMore}>
        {list.loadingMore ? 'Loading' : 'Load more'}
      </Button>
    </div>
  );
}

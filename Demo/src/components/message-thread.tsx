import { type FormEvent } from 'react';
import type { ReferralMessage } from '@/api/types';
import { Async, EmptyState, ErrorNote } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useAction } from '@/hooks/use-action';
import { useQuery } from '@/hooks/use-query';
import { formatDate } from '@/lib/format';
import { useLiveReload } from '@/lib/live-notifications';
import { cn } from '@/lib/utils';

/** The messages between a student and the service handling their request, seen from either side. */
export function MessageThread({ id, me, other, open, load, send }: {
  /** Loads the thread again when it changes. */
  id: string;
  me: ReferralMessage['from'];
  /** Who the messages go to. */
  other: string;
  open: boolean;
  load: (signal: AbortSignal) => Promise<ReferralMessage[]>;
  send: (body: string) => Promise<unknown>;
}) {
  const query = useQuery(`thread:${id}`, load);
  const { busy, error, run } = useAction();
  const { reload } = query;
  // A new message arrives as a notification.
  useLiveReload(reload);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const body = String(new FormData(form).get('body')).trim();
    if (!body) return;
    void run(async () => {
      await send(body);
      form.reset();
      await reload();
    }, 'Message sent');
  };
  return (
    <div className="rounded-lg bg-muted">
      <Async query={query} rows={2}>
        {(messages) =>
          messages.length ? (
            <ul className="max-h-80 space-y-3 overflow-y-auto p-4 text-sm">
              {messages.map((message) => (
                <li key={message.id} className={cn('w-fit max-w-[85%] rounded-xl px-3 py-2', message.from === me ? 'ml-auto bg-primary text-primary-foreground' : 'bg-card')}>
                  <p className="break-words whitespace-pre-wrap">{message.body}</p>
                  <p className="mt-1 text-xs opacity-75">{message.from !== me ? other : me === 'student' ? 'You' : 'Your service'}, {formatDate(message.createdAt)}</p>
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
          <Textarea name="body" aria-label={`Message to ${other}`} placeholder={`Write to ${other}`} maxLength={2000} required className="bg-card" />
          <ErrorNote error={error} />
          <Button type="submit" size="sm" disabled={busy}>Send message</Button>
        </form>
      ) : (
        <p className="border-t p-3 text-sm text-muted-foreground">Messages are possible only while the service has the request.</p>
      )}
    </div>
  );
}

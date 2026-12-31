import { Link } from 'react-router';
import { call } from '@/api/client';
import type { Conversation, CursorPage } from '@/api/types';
import { Page, Panel } from '@/components/page';
import { Async, EmptyState, LoadMore } from '@/components/states';
import { Button } from '@/components/ui/button';
import { usePagedList } from '@/hooks/use-query';
import { formatDate } from '@/lib/format';

export function ConversationsPage() {
  const list = usePagedList<Conversation>('conversations', (cursor, signal) =>
    call<CursorPage<Conversation>>('GET /conversations', { query: { limit: 20, cursor }, signal }),
  );
  return (
    <Page title="Past conversations" intro="Most recently active first." actions={<Button asChild><Link to="/">New conversation</Link></Button>}>
      <Panel>
        <Async query={list}>
          {({ items }) =>
            items.length ? (
              <ul className="divide-y">
                {items.map((item) => (
                  <li key={item.id}>
                    <Link to={`/conversations/${item.id}`} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 text-sm outline-none hover:bg-muted focus-visible:bg-muted">
                      <span className="font-medium">{item.title ?? `Conversation from ${formatDate(item.createdAt)}`}</span>
                      <span className="text-muted-foreground">
                        {item.channel === 'whatsapp' && 'On WhatsApp. '}
                        {item.pendingConsent && 'Waiting for your answer. '}
                        Last active {formatDate(item.lastMessageAt)}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title="No conversations yet">Ask the assistant something and it will be kept here.</EmptyState>
            )
          }
        </Async>
        <LoadMore list={list} />
      </Panel>
    </Page>
  );
}

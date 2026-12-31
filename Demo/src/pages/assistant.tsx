import { BookOpen, HeartHandshake, type LucideIcon, MessageCircleQuestion } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { ApiError, call, stream } from '@/api/client';
import type { ChatMessage, ConsentScope, Conversation } from '@/api/types';
import { Composer } from '@/components/composer';
import { ConsentScopes } from '@/components/consent-scopes';
import { SparkMark } from '@/components/spark-mark';
import { ErrorNote, LoadingRows } from '@/components/states';
import { Button } from '@/components/ui/button';
import { useAction } from '@/hooks/use-action';
import { humanize } from '@/lib/format';
import { useSession } from '@/lib/session';
import { cn } from '@/lib/utils';

const STARTERS: { icon: LucideIcon; title: string; text: string; prompt: string }[] = [
  { icon: BookOpen, title: 'Ask a question', text: 'Answers come from documents your institution published.', prompt: 'When is the scholarship deadline?' },
  { icon: HeartHandshake, title: 'Get help from a person', text: 'The assistant suggests a service, and shares only if you agree.', prompt: 'I need help, my landlord wants to evict me from the hostel.' },
  { icon: MessageCircleQuestion, title: 'Check on a request', text: 'See where the requests you already made stand.', prompt: 'What is the status of my request?' },
];

export function HomePage() {
  const { user } = useSession();
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const { busy, error, run } = useAction();

  const start = (first: string) =>
    void run(async () => {
      const conversation = await call<Conversation>('POST /conversations', { body: {} });
      navigate(`/conversations/${conversation.id}`, { state: { first } });
    });

  return (
    <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col items-center justify-center py-8">
      <SparkMark />
      <p className="mt-5 text-center text-xl tracking-tight">Hi {user?.displayName}</p>
      <h1 className="mt-1 bg-linear-to-r from-neutral-500 via-black to-neutral-500 bg-clip-text pb-1 text-center text-3xl tracking-tight text-transparent md:text-[2rem]">
        Let’s find you the right help
      </h1>
      <div className="mt-10 grid w-full gap-3 sm:grid-cols-3">
        {STARTERS.map(({ icon: Icon, title, text: detail, prompt }) => (
          <button
            key={title}
            type="button"
            onClick={() => setText(prompt)}
            className="flex flex-col items-start rounded-xl bg-card p-4 text-left outline-none hover:bg-white/60 focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="flex size-9 items-center justify-center rounded-full bg-background">
              <Icon className="size-4" strokeWidth={1.75} />
            </span>
            <span className="mt-4 block font-medium">{title}</span>
            <span className="mt-1 block text-sm text-muted-foreground">{detail}</span>
          </button>
        ))}
      </div>
      <div className="mt-3 w-full space-y-3">
        <ErrorNote error={error} />
        <Composer value={text} onChange={setText} onSend={start} busy={busy} />
      </div>
    </div>
  );
}

interface History {
  conversation: Conversation;
  items: ChatMessage[];
  before: string | null;
}

/** Remounts per conversation, so nothing leaks from one to the next. */
export function ChatPage() {
  const { id } = useParams();
  return <Chat key={id} id={id!} />;
}

function Chat({ id }: { id: string }) {
  const location = useLocation();
  const navigate = useNavigate();
  const first = useRef((location.state as { first?: string } | null)?.first);
  const [history, setHistory] = useState<History>();
  const [loadError, setLoadError] = useState<unknown>();
  const [text, setText] = useState('');
  /** The reply as it is written; null when the assistant isn't answering. */
  const [writing, setWriting] = useState<string | null>(null);
  const [sendError, setSendError] = useState<unknown>();
  const earlier = useAction();
  const end = useRef<HTMLDivElement>(null);

  const append = (messages: ChatMessage[], conversation?: Conversation) =>
    setHistory((old) => old && { ...old, items: [...old.items, ...messages], conversation: conversation ?? old.conversation });

  const load = useCallback(async () => {
    setLoadError(undefined);
    try {
      const page = await call<History>('GET /conversations/:id/messages', { params: { id }, query: { limit: 50 } });
      setHistory(page);
      return true;
    } catch (error) {
      setLoadError(error);
      return false;
    }
  }, [id]);

  const send = useCallback(
    async (content: string) => {
      const localId = `local-${Date.now()}`;
      setSendError(undefined);
      setText('');
      setWriting('');
      append([{ id: localId, role: 'student', kind: 'text', content, citations: [], createdAt: new Date().toISOString() }]);
      let finished = false;
      let accepted = false;
      try {
        await stream('POST /conversations/:id/messages', { params: { id }, body: { content } }, (event, data) => {
          if (event === 'meta') accepted = true;
          if (event === 'token') setWriting((old) => (old ?? '') + (data as { text: string }).text);
          if (event === 'done' || event === 'error') {
            finished = true;
            const { message, conversation } = data as { message: ChatMessage | null; conversation?: Conversation };
            append(message ? [message] : [], conversation);
          }
        });
        if (!finished) throw new ApiError(0, 'The reply was cut off', ['The connection ended before the assistant finished. Reload to see what was saved.']);
      } catch (error) {
        setSendError(error);
        if (!accepted) {
          // The server never took the message: give it back.
          setHistory((old) => old && { ...old, items: old.items.filter((item) => item.id !== localId) });
          setText(content);
        }
      } finally {
        setWriting(null);
      }
    },
    [id],
  );

  useEffect(() => {
    void load().then((loaded) => {
      const message = first.current;
      if (!loaded || !message) return;
      first.current = undefined;
      navigate('.', { replace: true, state: null }); // A page reload must not send it again.
      void send(message);
    });
  }, [load, navigate, send]);

  const lastId = history?.items.at(-1)?.id;
  useEffect(() => {
    // Braces matter: newer browsers return a promise here, which React would take for a cleanup.
    end.current?.scrollIntoView({ block: 'end' });
  }, [lastId, writing]);

  if (loadError) return <div className="mx-auto max-w-3xl py-8"><ErrorNote error={loadError} onRetry={() => void load()} /></div>;
  if (!history) return <LoadingRows />;
  const { conversation, items, before } = history;

  return (
    <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col">
      <h1 className="sr-only">Conversation with the assistant</h1>
      <div className="flex-1 space-y-4 py-6" aria-live="polite">
        {before && (
          <div className="text-center">
            <Button
              variant="ghost"
              disabled={earlier.busy}
              onClick={() =>
                void earlier.run(async () => {
                  const page = await call<History>('GET /conversations/:id/messages', { params: { id }, query: { limit: 50, before } });
                  setHistory((old) => old && { ...old, items: [...page.items, ...old.items], before: page.before });
                })
              }
            >
              Load earlier messages
            </Button>
          </div>
        )}
        {items.map((message) => <Message key={message.id} message={message} />)}
        {writing !== null && (
          <Bubble>
            {writing || <span className="text-muted-foreground">Thinking…</span>}
          </Bubble>
        )}
        {conversation.pendingConsent && writing === null && (
          <ConsentOffer
            key={items.at(-1)?.id}
            id={id}
            pending={conversation.pendingConsent}
            onAnswered={(result) => append(result.messages, result.conversation)}
          />
        )}
        {conversation.awaitingStaffReview.length > 0 && (
          <p className="text-center text-sm text-muted-foreground">
            Waiting for SIA staff to review {conversation.awaitingStaffReview.join(', ')} before it is shared.
          </p>
        )}
        <div ref={end} />
      </div>
      <div className="sticky bottom-0 space-y-3 bg-background pb-2">
        <ErrorNote error={sendError} />
        <Composer value={text} onChange={setText} onSend={(content) => void send(content)} busy={writing !== null} />
      </div>
    </div>
  );
}

function Bubble({ student, crisis, children }: { student?: boolean; crisis?: boolean; children: ReactNode }) {
  return (
    <div className={cn('flex', student && 'justify-end')}>
      <div
        className={cn(
          'max-w-[85%] rounded-2xl px-4 py-3 text-[0.95rem] leading-relaxed break-words whitespace-pre-wrap',
          student ? 'bg-primary text-primary-foreground' : 'bg-card',
          crisis && 'ring-2 ring-red-600',
        )}
      >
        {children}
      </div>
    </div>
  );
}

function Message({ message }: { message: ChatMessage }) {
  const student = message.role === 'student';
  return (
    <Bubble student={student} crisis={message.kind === 'crisis'}>
      {message.content}
      {message.citations.length > 0 && (
        <ul className="mt-3 space-y-1 border-t pt-2 text-xs text-muted-foreground">
          {message.citations.map((citation) => (
            <li key={citation.n}>
              [{citation.n}] {citation.title}
              {citation.heading && `, ${citation.heading}`}
              {citation.page !== undefined && `, page ${citation.page}`}
            </li>
          ))}
        </ul>
      )}
      {!student && (
        <span className="mt-2 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
          <span title="The kind of message the API returned">{humanize(message.kind)}</span>
          {message.requestRef && <Link to={`/requests/${message.requestRef}`} className="text-foreground underline underline-offset-2">Open {message.requestRef}</Link>}
        </span>
      )}
    </Bubble>
  );
}

function ConsentOffer({ id, pending, onAnswered }: {
  id: string;
  pending: NonNullable<Conversation['pendingConsent']>;
  onAnswered: (result: { messages: ChatMessage[]; conversation: Conversation }) => void;
}) {
  const [providerId, setProviderId] = useState(pending.providers[0]?.id);
  const [scopes, setScopes] = useState<ConsentScope[]>(['share_summary']);
  const { busy, error, run } = useAction();
  const answer = (body: object, success: string) =>
    void run(async () => onAnswered(await call('POST /conversations/:id/consent', { params: { id }, body })), success);

  return (
    <section aria-label="Share your request" className="max-w-[85%] space-y-4 rounded-2xl bg-card p-4">
      <fieldset className="space-y-2">
        <legend className="mb-2 text-sm font-medium">Share your request with one of these services?</legend>
        {pending.providers.map((provider) => (
          <label key={provider.id} className="flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-sm has-checked:border-foreground">
            <input type="radio" name="provider" className="accent-black" checked={providerId === provider.id} onChange={() => setProviderId(provider.id)} />
            <span className="flex-1">{provider.name}</span>
            <span className="text-muted-foreground">{humanize(provider.type)}</span>
          </label>
        ))}
      </fieldset>
      <ConsentScopes value={scopes} onChange={setScopes} />
      <ErrorNote error={error} />
      <div className="flex gap-2">
        <Button disabled={busy || !providerId} onClick={() => answer({ decision: 'accept', providerId, scopes }, 'Answer sent')}>Share my request</Button>
        <Button variant="secondary" disabled={busy} onClick={() => answer({ decision: 'decline' }, 'Answer sent')}>Don’t share</Button>
      </div>
    </section>
  );
}

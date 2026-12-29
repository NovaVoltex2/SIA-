import { ArrowUp, ClipboardList, Search } from 'lucide-react';
import { type FormEvent, useEffect, useRef } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';

const MAX_MESSAGE_LENGTH = 4000;

export function Composer({ value, onChange, onSend, busy }: { value: string; onChange: (value: string) => void; onSend: (text: string) => void; busy: boolean }) {
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!busy) input.current?.focus();
  }, [busy]);

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (value.trim() && !busy) onSend(value.trim());
  };

  return (
    <form onSubmit={submit} className="rounded-2xl bg-card p-3 focus-within:ring-2 focus-within:ring-ring/40">
      <textarea
        ref={input}
        aria-label="Your message"
        placeholder="Describe what's going on, in English or French"
        className="field-sizing-content max-h-48 min-h-16 w-full resize-none bg-transparent px-1.5 py-1 text-[0.95rem] outline-none placeholder:text-muted-foreground"
        value={value}
        maxLength={MAX_MESSAGE_LENGTH}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            submit();
          }
        }}
      />
      <div className="mt-1 flex items-center gap-1.5">
        <Button asChild size="sm" variant="secondary"><Link to="/services"><Search />Find a service</Link></Button>
        <Button asChild size="sm" variant="secondary"><Link to="/requests/new"><ClipboardList />Request form</Link></Button>
        <span className="flex-1" />
        <Button type="submit" size="icon-lg" className="rounded-full" aria-label="Send" disabled={busy || !value.trim()}>
          <ArrowUp />
        </Button>
      </div>
    </form>
  );
}

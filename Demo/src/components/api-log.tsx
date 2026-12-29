import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { clearLog, type LogEntry, useLog } from '@/api/log';
import { EmptyState } from '@/components/states';
import { HttpBadge } from '@/components/status-badge';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';

const failed = (entry: LogEntry) => entry.status !== undefined && (entry.status === 0 || entry.status >= 400);

function Body({ title, value }: { title: string; value: unknown }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{title}</p>
      <pre className="mt-1 max-h-80 overflow-auto rounded-lg bg-muted p-3 text-xs break-words whitespace-pre-wrap">
        {typeof value === 'string' ? value : JSON.stringify(value, null, 2)}
      </pre>
    </div>
  );
}

function Entry({ entry }: { entry: LogEntry }) {
  return (
    <li>
      <details className="group border-b">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-2.5 text-sm hover:bg-muted focus-visible:bg-muted">
          <ChevronRight className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
          <HttpBadge status={entry.status} streaming={entry.streaming} />
          <span className="min-w-0 flex-1 truncate" title={entry.url}>
            <span className="font-medium">{entry.method}</span> {entry.url.replace(/^\/api\/v1/, '')}
          </span>
          <span className="text-xs text-muted-foreground tabular-nums">
            {entry.durationMs !== undefined && !entry.streaming && `${Math.round(entry.durationMs)} ms`}
          </span>
        </summary>
        <div className="space-y-3 px-4 pt-1 pb-4">
          <p className="text-xs break-all text-muted-foreground">
            {new Date(entry.startedAt).toLocaleTimeString()}
            {entry.requestId && `, request id ${entry.requestId}`}
          </p>
          <p className="text-xs break-all">{entry.url}</p>
          {entry.request !== undefined && <Body title="Sent" value={entry.request} />}
          {entry.response !== undefined && <Body title="Received" value={entry.response} />}
        </div>
      </details>
    </li>
  );
}

export function ApiLogList({ entries }: { entries: LogEntry[] }) {
  if (!entries.length) return <EmptyState title="No calls to show">Use the portal and each call to the backend appears here.</EmptyState>;
  return (
    <ul>
      {entries.map((entry) => (
        <Entry key={entry.id} entry={entry} />
      ))}
    </ul>
  );
}

/** Every request and response of this tab, from any page. */
export function ApiLogButton({ className }: { className?: string }) {
  const log = useLog();
  const [onlyFailed, setOnlyFailed] = useState(false);
  const failures = log.filter(failed).length;
  return (
    <Sheet>
      <SheetTrigger asChild>
        <button type="button" className={className}>
          API log
          {failures > 0 && (
            <span className="ml-1.5 rounded-full bg-red-100 px-1.5 text-xs text-red-900 tabular-nums" aria-label={`${failures} failed calls`}>
              {failures}
            </span>
          )}
        </button>
      </SheetTrigger>
      <SheetContent className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>API log</SheetTitle>
          <SheetDescription>Calls made by this tab, newest first. Passwords, tokens and codes are hidden.</SheetDescription>
          <div className="flex gap-2 pt-2">
            <Button size="sm" variant="secondary" className={cn(onlyFailed && 'bg-primary text-primary-foreground hover:bg-primary/80')} aria-pressed={onlyFailed} onClick={() => setOnlyFailed(!onlyFailed)}>
              Failed only ({failures})
            </Button>
            <Button size="sm" variant="ghost" onClick={clearLog}>
              Clear
            </Button>
          </div>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto border-t">
          <ApiLogList entries={onlyFailed ? log.filter(failed) : log} />
        </div>
      </SheetContent>
    </Sheet>
  );
}

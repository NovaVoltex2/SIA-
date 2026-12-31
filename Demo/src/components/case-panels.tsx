import type { CaseNote, StaffFile } from '@/api/admin-types';
import { Panel } from '@/components/page';
import { Async, ErrorNote } from '@/components/states';
import { Button } from '@/components/ui/button';
import { useAction } from '@/hooks/use-action';
import { useQuery } from '@/hooks/use-query';
import { formatBytes, formatDate, humanize } from '@/lib/format';

/** A request's files, read only. */
export function StaffFiles({ id, load, link }: { id: string; load: (signal: AbortSignal) => Promise<StaffFile[]>; link: (fileId: string) => Promise<{ url: string }> }) {
  const query = useQuery(`staff-files:${id}`, load);
  const { busy, error, run } = useAction();
  return (
    <Panel title="Files">
      {!!error && <div className="px-5 pb-3"><ErrorNote error={error} /></div>}
      <Async query={query} rows={1}>
        {(files) =>
          files.length ? (
            <ul className="divide-y border-t text-sm">
              {files.map((file) => (
                <li key={file.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                  <span className="min-w-40 flex-1">
                    <span className="block font-medium break-all">{file.filename}</span>
                    <span className="text-muted-foreground">{formatBytes(file.size)}, {formatDate(file.uploadedAt)}</span>
                  </span>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => void run(async () => window.location.assign((await link(file.id)).url))}
                  >
                    Download
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-5 pb-5 text-sm text-muted-foreground">No files attached.</p>
          )
        }
      </Async>
    </Panel>
  );
}

export function CaseNotes({ query }: { query: ReturnType<typeof useQuery<CaseNote[]>> }) {
  return (
    <Async query={query} rows={1}>
      {(notes) =>
        notes.length ? (
          <ul className="divide-y border-t text-sm">
            {notes.map((note) => (
              <li key={note.id} className="px-5 py-3">
                <p className="whitespace-pre-wrap">{note.body}</p>
                <p className="mt-1 text-muted-foreground">{note.provider.name}, {humanize(note.type)}, {formatDate(note.createdAt)}</p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-5 pb-5 text-sm text-muted-foreground">No case notes.</p>
        )
      }
    </Async>
  );
}

export function History({ entries }: { entries: { status: string; at: string; note?: string }[] }) {
  return (
    <ol className="space-y-3 px-5 pb-5 text-sm">
      {entries.map((entry, index) => (
        <li key={index}>
          <span className="font-medium">{humanize(entry.status)}</span>
          <span className="block text-muted-foreground">{formatDate(entry.at)}</span>
          {entry.note && <span className="block break-words">{entry.note}</span>}
        </li>
      ))}
    </ol>
  );
}

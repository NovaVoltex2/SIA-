import { type ChangeEvent, useRef } from 'react';
import { call, uploadToStorage } from '@/api/client';
import type { Attachment } from '@/api/types';
import { ConfirmButton } from '@/components/confirm-button';
import { Panel } from '@/components/page';
import { Async, ErrorNote } from '@/components/states';
import { StatusBadge } from '@/components/status-badge';
import { Button } from '@/components/ui/button';
import { useAction } from '@/hooks/use-action';
import { useQuery } from '@/hooks/use-query';
import { formatBytes } from '@/lib/format';

/** By extension: browsers leave `type` empty for some files (HEIC). */
const TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
  txt: 'text/plain',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

interface UploadUrl {
  attachment: Attachment;
  upload: { url: string; method: string; headers: Record<string, string>; expiresAt: string };
}

export function RequestFiles({ requestRef: ref, editable }: { requestRef: string; editable: boolean }) {
  const query = useQuery(`files:${ref}`, (signal) => call<Attachment[]>('GET /requests/:ref/attachments', { params: { ref }, signal }));
  const input = useRef<HTMLInputElement>(null);
  const { busy, error, run } = useAction();

  const upload = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const contentType = file.type || TYPES[file.name.split('.').pop()?.toLowerCase() ?? ''] || 'application/octet-stream';
    void run(async () => {
      try {
        const started = await call<UploadUrl>('POST /requests/:ref/attachments/upload-url', { params: { ref }, body: { filename: file.name, contentType, size: file.size } });
        await uploadToStorage(started.upload, file);
        await call('POST /requests/:ref/attachments/:id/confirm', { params: { ref, id: started.attachment.id } });
      } finally {
        void query.reload(); // A failed upload leaves a pending or rejected file to see.
      }
    }, 'File added');
  };

  const download = (id: string) =>
    void run(async () => {
      const { url } = await call<{ url: string }>('GET /requests/:ref/attachments/:id/download-url', { params: { ref, id } });
      // The link answers with "save as", so the page stays where it is.
      window.location.assign(url);
    });

  return (
    <Panel
      title="Files"
      intro="PDF, image, text or Word, up to 10 MB each and 10 per request."
      actions={
        editable && (
          <>
            <input ref={input} type="file" aria-label="File to add" className="sr-only" tabIndex={-1} accept={Object.keys(TYPES).map((extension) => `.${extension}`).join(',')} onChange={upload} />
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Working' : 'Add a file'}</Button>
          </>
        )
      }
    >
      {!!error && <div className="px-5 pb-3"><ErrorNote error={error} /></div>}
      <Async query={query} rows={1}>
        {(files) =>
          files.length ? (
            <ul className="divide-y border-t">
              {files.map((file) => (
                <li key={file.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3 text-sm">
                  <span className="min-w-40 flex-1">
                    <span className="block font-medium break-all">{file.filename}</span>
                    <span className="text-muted-foreground">{formatBytes(file.size)}{file.rejectedReason && `. ${file.rejectedReason}`}</span>
                  </span>
                  <StatusBadge status={file.status} />
                  {file.status === 'ready' && <Button size="sm" variant="secondary" disabled={busy} onClick={() => download(file.id)}>Download</Button>}
                  {editable && (
                    <ConfirmButton
                      size="sm"
                      variant="ghost"
                      title="Delete this file?"
                      description={`${file.filename} is removed for you and for any service that could see it.`}
                      success="File deleted"
                      action={async () => {
                        await call('DELETE /requests/:ref/attachments/:id', { params: { ref, id: file.id } });
                        await query.reload();
                      }}
                    >
                      Delete
                    </ConfirmButton>
                  )}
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

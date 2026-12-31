import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import type { GroundedAnswer, KnowledgeDocument, SearchPreview } from '@/api/admin-types';
import { call, uploadToStorage } from '@/api/client';
import type { CursorPage } from '@/api/types';
import { ConfirmButton } from '@/components/confirm-button';
import { CheckList, Choice, Field, FormChoice, readForm, readList, TextAreaField, TextField } from '@/components/field';
import { FormDialog } from '@/components/form-dialog';
import { Facts, Page, Panel } from '@/components/page';
import { PageTabs } from '@/components/page-tabs';
import { Async, EmptyState, ErrorNote, LoadMore } from '@/components/states';
import { StatusBadge } from '@/components/status-badge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAction } from '@/hooks/use-action';
import { usePagedList, useQuery } from '@/hooks/use-query';
import { formatBytes, formatDate } from '@/lib/format';
import { options } from '@/lib/options';

const LANGUAGES = [{ value: 'en', label: 'English' }, { value: 'fr', label: 'French' }];
const STATUSES = ['pending', 'uploaded', 'processing', 'ready', 'failed'];
/** By extension: browsers leave `type` empty for Markdown. */
const TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
  md: 'text/markdown',
};

interface Started {
  document: KnowledgeDocument;
  upload: { url: string; method: string; headers: Record<string, string> };
}

function chosenFile(form: HTMLFormElement) {
  const file = new FormData(form).get('file') as File;
  const contentType = TYPES[file.name.split('.').pop()?.toLowerCase() ?? ''] ?? (file.type || 'application/octet-stream');
  return { file, body: { filename: file.name, contentType, size: file.size } };
}

async function send(started: Started, file: File) {
  await uploadToStorage(started.upload, file);
  return call<KnowledgeDocument>('POST /admin/knowledge/:id/confirm', { params: { id: started.document.id } });
}

const audience = ({ institution }: KnowledgeDocument) => (!institution || institution === 'all' ? 'Every institution' : institution);
const tagList = (tags = '') => tags.split(',').map((tag) => tag.trim()).filter(Boolean);

function FileField() {
  return (
    <Field label="File" hint="PDF, Word, text or Markdown, up to 20 MB.">
      {(id, hintId) => <Input id={id} aria-describedby={hintId} name="file" type="file" accept=".pdf,.docx,.txt,.md" required />}
    </Field>
  );
}

function DetailFields({ document }: { document?: KnowledgeDocument }) {
  return (
    <>
      <TextField label="Title" name="title" defaultValue={document?.title} maxLength={200} required />
      <TextField label="Source" name="source" defaultValue={document?.source} maxLength={300} hint="Where it comes from, such as an office or a web address." required />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Institution" name="institution" defaultValue={document?.institution ?? 'all'} maxLength={150} hint="all, or a short code such as ub." />
        <FormChoice label="Language" name="language" defaultValue={document?.language ?? 'en'} options={LANGUAGES} />
      </div>
      <TextField label="Tags" name="tags" defaultValue={document?.tags.join(', ')} hint="Separated by commas." />
    </>
  );
}

export function KnowledgePage() {
  return (
    <Page title="Knowledge" intro="The documents the assistant answers from. Students only get answers from published ones.">
      <PageTabs
        tabs={[
          { value: 'documents', label: 'Documents', content: <Documents /> },
          { value: 'test', label: 'Try it', content: <TryIt /> },
        ]}
      />
    </Page>
  );
}

function Documents() {
  const navigate = useNavigate();
  const [search, setSearch] = useSearchParams();
  const filters = { status: search.get('status') ?? '', published: search.get('published') ?? '', language: search.get('language') ?? '' };
  const update = (changes: Partial<typeof filters>) => setSearch(Object.fromEntries(Object.entries({ ...filters, ...changes }).filter(([, value]) => value)), { replace: true });
  const list = usePagedList<KnowledgeDocument>(`knowledge:${JSON.stringify(filters)}`, (cursor, signal) =>
    call<CursorPage<KnowledgeDocument>>('GET /admin/knowledge', { query: { ...filters, limit: 20, cursor }, signal }),
  );
  return (
    <>
      <div className="grid gap-4 px-1 sm:grid-cols-3">
        <Choice label="Status" value={filters.status} onChange={(status) => update({ status })} anyLabel="Any status" options={options(STATUSES)} />
        <Choice label="Published" value={filters.published} onChange={(published) => update({ published })} anyLabel="Both" options={[{ value: 'true', label: 'Published' }, { value: 'false', label: 'Not published' }]} />
        <Choice label="Language" value={filters.language} onChange={(language) => update({ language })} anyLabel="Any language" options={LANGUAGES} />
      </div>
      <Panel
        title="Documents"
        actions={
          <FormDialog
            trigger="Add a document"
            title="Add a document"
            description="The worker reads it after the upload. Publish it once it is ready."
            submit="Upload"
            success="Document uploaded"
            action={async (form) => {
              const { file, body } = chosenFile(form);
              const { tags, ...details } = readForm(form);
              const started = await call<Started>('POST /admin/knowledge/upload-url', { body: { ...details, tags: tagList(tags), ...body } });
              await send(started, file);
              navigate(`/admin/knowledge/${started.document.id}`);
            }}
          >
            <FileField />
            <DetailFields />
          </FormDialog>
        }
      >
        <Async query={list}>
          {({ items }) =>
            items.length ? (
              <ul className="divide-y border-t text-sm">
                {items.map((item) => (
                  <li key={item.id} className="flex flex-wrap items-center gap-2 px-5 py-3">
                    <Link to={`/admin/knowledge/${item.id}`} className="font-medium underline-offset-4 hover:underline">{item.title}</Link>
                    <StatusBadge status={item.status} />
                    {item.published && <Badge variant="outline">Published</Badge>}
                    <span className="w-full text-muted-foreground">{item.source}. {audience(item)}. Added {formatDate(item.createdAt)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title="No documents">{Object.values(filters).some(Boolean) ? 'Try fewer filters.' : 'Until you add and publish one, the assistant says it has no information.'}</EmptyState>
            )
          }
        </Async>
        <LoadMore list={list} />
      </Panel>
    </>
  );
}

function TryIt() {
  const [found, setFound] = useState<SearchPreview>();
  const [answer, setAnswer] = useState<GroundedAnswer>();
  const { busy, error, run } = useAction();
  const ask = (form: HTMLFormElement, kind: 'search' | 'answer') => {
    if (!form.reportValidity()) return;
    const body = { ...readForm(form), includeUnpublished: readList(form, 'includeUnpublished').length > 0 };
    void run(async () => {
      if (kind === 'search') setFound(await call<SearchPreview>('POST /admin/knowledge/search', { body }));
      else setAnswer(await call<GroundedAnswer>('POST /admin/knowledge/answer', { body }));
    });
  };
  return (
    <>
      <Panel title="Ask as a student would" className="px-5 pb-5">
        <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); ask(event.currentTarget, 'search'); }}>
          <TextAreaField label="Question" name="query" maxLength={1000} rows={2} required />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="Institution (optional)" name="institution" maxLength={150} />
            <FormChoice label="Language" name="language" anyLabel="Any language" options={LANGUAGES} />
          </div>
          <CheckList label="Documents" name="includeUnpublished" options={[{ value: 'yes', label: 'Include unpublished ones' }]} />
          <ErrorNote error={error} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="secondary" disabled={busy}>Show what is found</Button>
            <Button type="button" disabled={busy} onClick={(event) => ask(event.currentTarget.form!, 'answer')}>Get the answer</Button>
          </div>
          <p className="text-sm text-muted-foreground">An answer uses the chat model in use, so it can cost money.</p>
        </form>
      </Panel>
      {answer && (
        <Panel title="Answer" intro={answer.grounded ? 'Based on the documents below.' : 'Nothing relevant was found, so the assistant declines.'} className="space-y-3 px-5 pb-5 text-sm">
          <p className="max-w-prose text-[0.95rem] leading-relaxed whitespace-pre-wrap">{answer.answer}</p>
          <ul className="space-y-1">
            {answer.citations.map((source) => (
              <li key={source.n}>[{source.n}] <Link className="underline underline-offset-4" to={`/admin/knowledge/${source.documentId}`}>{source.title}</Link>{source.page && `, page ${source.page}`}</li>
            ))}
          </ul>
        </Panel>
      )}
      {found && (
        <Panel title="Passages found" intro={`From closest to furthest. The assistant uses those scoring ${found.threshold} or more.`}>
          {found.hits.length ? (
            <ul className="divide-y border-t text-sm">
              {found.hits.map((hit) => (
                <li key={`${hit.documentId}:${hit.chunkIndex}`} className="px-5 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link className="font-medium underline-offset-4 hover:underline" to={`/admin/knowledge/${hit.documentId}`}>{hit.title}</Link>
                    <Badge variant={hit.relevant ? 'secondary' : 'outline'}>{hit.relevant ? 'Used' : 'Too far'}</Badge>
                    <span className="text-muted-foreground tabular-nums">Score {hit.score.toFixed(3)}{hit.page && `, page ${hit.page}`}{!hit.published && ', unpublished'}</span>
                  </div>
                  <p className="mt-1 max-w-prose whitespace-pre-wrap">{hit.text}</p>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="Nothing found">No document matches these choices.</EmptyState>
          )}
        </Panel>
      )}
    </>
  );
}

export function KnowledgeDocumentPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const query = useQuery(`knowledge:${id}`, (signal) => call<KnowledgeDocument>('GET /admin/knowledge/:id', { params: { id }, signal }));
  const { busy, error, run } = useAction();
  const params = { id };

  return (
    <Async query={query}>
      {(document) => (
        <Page
          title={document.title}
          intro={<span className="flex flex-wrap items-center gap-2">{document.source}<StatusBadge status={document.status} />{document.published && <Badge variant="outline">Published</Badge>}</span>}
          actions={
            <>
              <Button variant="ghost" disabled={query.loading} onClick={() => void query.reload()}>Refresh</Button>
              {document.published ? (
                <ConfirmButton title="Unpublish this document?" description="The assistant stops using it at once." success="Document unpublished" action={async () => query.setData(await call('POST /admin/knowledge/:id/unpublish', { params }))}>Unpublish</ConfirmButton>
              ) : (
                <Button disabled={busy} onClick={() => void run(async () => query.setData(await call('POST /admin/knowledge/:id/publish', { params })), 'Document published')}>Publish</Button>
              )}
              <FormDialog
                variant="secondary"
                trigger="Edit"
                title="Edit the details"
                submit="Save"
                success="Document saved"
                action={async (form) => {
                  const { tags, ...details } = readForm(form);
                  query.setData(await call('PATCH /admin/knowledge/:id', { params, body: { ...details, tags: tagList(tags) } }));
                }}
              >
                <DetailFields document={document} />
              </FormDialog>
              <ConfirmButton
                variant="destructive"
                title="Delete this document?"
                description="The file and everything read from it are deleted. You can't undo this."
                success="Document deleted"
                action={async () => {
                  await call('DELETE /admin/knowledge/:id', { params });
                  navigate('/admin/knowledge', { replace: true });
                }}
              >
                Delete
              </ConfirmButton>
            </>
          }
        >
          <ErrorNote error={error} />
          {document.error && <Panel title="It could not be read" className="px-5 pb-5 text-sm">{document.error}</Panel>}
          <div className="grid items-start gap-4 md:grid-cols-2">
            <Panel title="Details">
              <Facts
                items={[
                  ['For', audience(document)],
                  ['Language', document.language === 'fr' ? 'French' : 'English'],
                  ['Tags', document.tags.join(', ') || 'None'],
                  ['Published', document.publishedAt ? formatDate(document.publishedAt) : 'No'],
                  ['Added', formatDate(document.createdAt)],
                  ['Updated', formatDate(document.updatedAt)],
                ]}
              />
            </Panel>
            <Panel title="File">
              <Facts
                items={[
                  ['Name', document.filename],
                  ['Size', formatBytes(document.size)],
                  ['Version', document.version],
                  ['Passages', document.chunkCount],
                  ['Search model', document.embeddingModel],
                ]}
              />
              <div className="flex flex-wrap gap-2 px-5 pb-5">
                <FormDialog
                  size="sm"
                  variant="secondary"
                  trigger="Replace the file"
                  title="Replace the file"
                  description="The old version stays in use until the new one is ready."
                  submit="Upload"
                  success="New version uploaded"
                  action={async (form) => {
                    const { file, body } = chosenFile(form);
                    query.setData(await send(await call<Started>('POST /admin/knowledge/:id/upload-url', { params, body }), file));
                  }}
                >
                  <FileField />
                </FormDialog>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(async () => query.setData(await call('POST /admin/knowledge/:id/reingest', { params })), 'Reading it again')}>Read it again</Button>
              </div>
            </Panel>
          </div>
        </Page>
      )}
    </Async>
  );
}

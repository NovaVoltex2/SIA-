import { useState } from 'react';
import type { AiModelStatus, AiOverview, AiProvider, AiRoute, AiUsage, EmbeddingStatus } from '@/api/admin-types';
import { call } from '@/api/client';
import { ConfirmButton } from '@/components/confirm-button';
import { Choice, FormChoice, readForm, TextField } from '@/components/field';
import { FormDialog } from '@/components/form-dialog';
import { Page, Panel } from '@/components/page';
import { PageTabs } from '@/components/page-tabs';
import { Async, EmptyState, ErrorNote } from '@/components/states';
import { StatusBadge } from '@/components/status-badge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAction } from '@/hooks/use-action';
import { useQuery } from '@/hooks/use-query';
import { formatDate, humanize } from '@/lib/format';

const useOverview = () => useQuery('ai', (signal) => call<AiOverview>('GET /admin/ai', { signal }));

export function AiPage() {
  return (
    <Page title="AI" intro="Which company's models read student messages, and what they cost. Changes apply at once.">
      <PageTabs
        tabs={[
          { value: 'models', label: 'Models', content: <Models /> },
          { value: 'providers', label: 'Providers', content: <Providers /> },
          { value: 'embeddings', label: 'Document search', content: <Embeddings /> },
          { value: 'usage', label: 'Usage', content: <Usage /> },
        ]}
      />
    </Page>
  );
}

function Models() {
  const overview = useOverview();
  const chat = useQuery('ai-model', (signal) => call<AiModelStatus>('GET /admin/ai-model', { signal }));
  const { busy, error, run } = useAction();
  const reload = () => Promise.all([overview.reload(), chat.reload()]);
  return (
    <>
      <ErrorNote error={error} />
      <Panel title="Chat" intro="The quick way to switch who answers students.">
        <Async query={chat} rows={2}>
          {(status) => (
            <>
              <p className="px-5 pb-4 text-sm">Now: <span className="font-medium">{status.provider}, {status.model}</span>. Default: {status.default.provider}, {status.default.model}.</p>
              <ul className="divide-y border-t text-sm">
                {status.options.map((option) => (
                  <li key={option.provider} className="flex flex-wrap items-center gap-3 px-5 py-3">
                    <span className="min-w-52 flex-1">
                      <span className="block font-medium">{option.provider}</span>
                      <span className="text-muted-foreground">{option.model}{option.problem && `. ${option.problem}`}</span>
                    </span>
                    {option.provider === status.provider ? (
                      <Badge variant="secondary">In use</Badge>
                    ) : (
                      <Button size="sm" variant="secondary" disabled={busy || !option.ready} onClick={() => void run(async () => { await call('PUT /admin/ai-model', { body: { provider: option.provider } }); await reload(); }, 'Chat provider switched')}>Use this</Button>
                    )}
                  </li>
                ))}
              </ul>
              <div className="border-t px-5 py-3">
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(async () => { await call('DELETE /admin/ai-model'); await reload(); }, 'Back to the default')}>Back to the default</Button>
              </div>
            </>
          )}
        </Async>
      </Panel>
      <Panel title="Every task" intro="Each task has its own model, and up to three others to try when it is down.">
        <Async query={overview}>
          {({ routes, providers }) => (
            <ul className="divide-y border-t text-sm">
              {routes.map((route) => (
                <li key={route.capability} className="flex flex-wrap items-center gap-3 px-5 py-3">
                  <span className="min-w-52 flex-1">
                    <span className="block font-medium">{humanize(route.capability)}</span>
                    <span className="text-muted-foreground">
                      {route.configured ? `${route.provider}, ${route.model}` : 'Off'}
                      {route.configured && !!route.fallbacks.length && `. Then ${route.fallbacks.map((target) => `${target.provider}, ${target.model}`).join('; ')}`}
                      {route.configured && route.problem && `. ${route.problem}`}
                    </span>
                  </span>
                  {route.capability === 'embedding' ? <span className="text-muted-foreground">Changed under Document search</span> : <RouteActions route={route} providers={providers} onChange={reload} />}
                </li>
              ))}
            </ul>
          )}
        </Async>
      </Panel>
    </>
  );
}

function RouteActions({ route, providers, onChange }: { route: AiRoute; providers: AiProvider[]; onChange: () => Promise<unknown> }) {
  const params = { capability: route.capability };
  const targets = providers.flatMap((provider) =>
    provider.models.filter((model) => model.capabilities.includes(route.capability)).map((model) => ({ value: `${provider.name} ${model.name}`, label: `${provider.label}, ${model.name}${provider.ready ? '' : ' (not set up)'}` })),
  );
  const parse = (value: string) => ({ provider: value.slice(0, value.indexOf(' ')), model: value.slice(value.indexOf(' ') + 1) });
  return (
    <>
      <FormDialog
        size="sm"
        variant="secondary"
        trigger="Change"
        title={`Model for ${humanize(route.capability).toLowerCase()}`}
        description="Each one is checked before it is saved."
        submit="Save"
        success="Model saved"
        disabled={!targets.length}
        action={async (form) => {
          const { target, fallback } = readForm(form);
          const next = parse(target);
          // Settings such as temperature belong to the model: keep them only while it stays.
          const same = route.configured && route.provider === next.provider && route.model === next.model;
          const kept = route.configured ? route.fallbacks : [];
          const first = fallback && parse(fallback);
          const fallbacks = first ? [kept.find((item) => item.provider === first.provider && item.model === first.model) ?? first, ...kept.slice(1)] : [];
          await call('PUT /admin/ai/routes/:capability', { params, body: { ...next, ...(same && route.parameters && { parameters: route.parameters }), fallbacks } });
          await onChange();
        }}
      >
        <FormChoice label="Model" name="target" defaultValue={route.configured ? `${route.provider} ${route.model}` : undefined} options={targets} />
        <FormChoice label="If it is down" name="fallback" anyLabel="Try nothing else" defaultValue={route.configured && route.fallbacks[0] ? `${route.fallbacks[0].provider} ${route.fallbacks[0].model}` : undefined} options={targets} />
      </FormDialog>
      <ConfirmButton
        size="sm"
        variant="ghost"
        title="Go back to the default?"
        description="The model from the backend's settings is used. A task without one is switched off."
        success="Back to the default"
        action={async () => {
          await call('DELETE /admin/ai/routes/:capability', { params });
          await onChange();
        }}
      >
        Reset
      </ConfirmButton>
    </>
  );
}

interface Check {
  ok: boolean;
  latencyMs: number;
  problem?: string;
  models: string[] | null;
}

function Providers() {
  const query = useOverview();
  const [checks, setChecks] = useState<Record<string, Check>>({});
  const { busy, error, run } = useAction();
  const save = async (name: string, body: object) => {
    await call('PUT /admin/ai/providers/:name', { params: { name }, body });
    await query.reload();
  };
  return (
    <Panel
      title="Providers"
      intro="Keys are stored encrypted and never shown again, here or in the API log."
      actions={
        <FormDialog
          trigger="Add a provider"
          title="Add a provider"
          description="For a service that speaks the OpenAI API and isn't in the list."
          submit="Add provider"
          success="Provider added"
          action={(form) => {
            const { name, label, baseUrl, apiKey, model } = readForm(form);
            return save(name, { adapter: 'openai_compatible', label, baseUrl, ...(apiKey && { apiKey }), models: [{ name: model, capabilities: ['chat'] }] });
          }}
        >
          <TextField label="Short name" name="name" pattern="[a-z0-9][a-z0-9\-]*" maxLength={40} hint="Lowercase, like my-provider." required />
          <TextField label="Label" name="label" maxLength={80} required />
          <TextField label="Address" name="baseUrl" type="url" maxLength={300} placeholder="https://" required />
          <TextField label="API key" name="apiKey" type="password" autoComplete="off" maxLength={500} hint="Leave empty if it needs none." />
          <TextField label="Chat model" name="model" maxLength={200} required />
        </FormDialog>
      }
    >
      {!!error && <div className="px-5 pb-3"><ErrorNote error={error} /></div>}
      <Async query={query}>
        {({ providers, allowedProviders }) => (
          <>
            {allowedProviders && <p className="px-5 pb-4 text-sm text-muted-foreground">This backend only allows: {allowedProviders.join(', ')}.</p>}
            <ul className="divide-y border-t text-sm">
              {providers.map((provider) => {
                const check = checks[provider.name];
                // The API calls these ready without a key, because a self-hosted one may need none.
                const noKey = provider.ready && !provider.hasKey && provider.builtIn && provider.adapter === 'openai_compatible';
                return (
                  <li key={provider.name} className="space-y-2 px-5 py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{provider.label}</span>
                      <Badge variant="secondary" className={provider.ready && !noKey ? 'bg-emerald-100 text-emerald-900' : undefined}>{noKey ? 'No key' : provider.ready ? 'Ready' : 'Not set up'}</Badge>
                      {provider.health.status !== 'ok' && <StatusBadge status={provider.health.status} />}
                      {provider.hasKey && <span className="text-muted-foreground">Has a key</span>}
                    </div>
                    {provider.problem && <p className="text-muted-foreground">{provider.problem}</p>}
                    <p className="break-words text-muted-foreground">{provider.models.map((model) => model.name).join(', ') || 'No models'}</p>
                    {check && (
                      <p role="status">
                        {check.ok ? `It answered in ${check.latencyMs} ms.` : check.problem}
                        {check.models && ` ${check.models.length} models available.`}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="secondary" disabled={busy} onClick={() => void run(async () => { const result = await call<Check>('POST /admin/ai/providers/:name/test', { params: { name: provider.name } }); setChecks((all) => ({ ...all, [provider.name]: result })); })}>Test</Button>
                      <FormDialog
                        size="sm"
                        variant="secondary"
                        trigger="Set up"
                        title={`Set up ${provider.label}`}
                        description="Leave a field empty to keep what is there."
                        submit="Save"
                        success="Provider saved"
                        action={(form) => {
                          const { apiKey, baseUrl, requestsPerMinute, model } = readForm(form);
                          return save(provider.name, {
                            ...(apiKey && { apiKey }),
                            ...(baseUrl && baseUrl !== provider.baseUrl && { baseUrl }),
                            ...(requestsPerMinute && { requestsPerMinute: Number(requestsPerMinute) }),
                            // `models` replaces the ones added before, so they go along.
                            ...(model && { models: [...provider.models.filter((item) => item.name !== model), { name: model, capabilities: ['chat'] }] }),
                          });
                        }}
                      >
                        <TextField label="API key" name="apiKey" type="password" autoComplete="off" maxLength={500} hint={provider.hasKey ? 'It has one. A new one replaces it.' : 'None yet.'} />
                        {['openai_compatible', 'ollama'].includes(provider.adapter) && <TextField label="Address" name="baseUrl" type="url" defaultValue={provider.baseUrl} maxLength={300} hint="Changing it removes the saved key." />}
                        {provider.capabilities.includes('chat') && <TextField label="Add a chat model" name="model" maxLength={200} hint="Its exact name at the provider. Then choose it under Models." />}
                        <TextField label="Requests a minute" name="requestsPerMinute" type="number" min={1} max={100000} defaultValue={provider.requestsPerMinute} hint="The most this backend sends." />
                      </FormDialog>
                      <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => save(provider.name, { enabled: !provider.enabled }), provider.enabled ? 'Provider switched off' : 'Provider switched on')}>{provider.enabled ? 'Switch off' : 'Switch on'}</Button>
                      <ConfirmButton
                        size="sm"
                        variant="ghost"
                        title={provider.builtIn ? 'Undo every change?' : 'Remove this provider?'}
                        description={provider.builtIn ? "The key and settings saved here are deleted. The backend's own settings apply again." : 'It is deleted with its key.'}
                        success={provider.builtIn ? 'Provider reset' : 'Provider removed'}
                        action={async () => {
                          await call('DELETE /admin/ai/providers/:name', { params: { name: provider.name } });
                          await query.reload();
                        }}
                      >
                        {provider.builtIn ? 'Reset' : 'Remove'}
                      </ConfirmButton>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </Async>
    </Panel>
  );
}

function Embeddings() {
  const query = useQuery('embeddings', (signal) => call<EmbeddingStatus>('GET /admin/ai/embeddings', { signal }));
  const overview = useOverview();
  const targets = (overview.data?.providers ?? []).flatMap((provider) =>
    provider.models.filter((model) => model.capabilities.includes('embedding')).map((model) => ({ value: `${provider.name} ${model.name}`, label: `${provider.label}, ${model.name}` })),
  );
  return (
    <Panel
      title="Document search"
      intro="A new model has to read every document before you switch to it. The current one keeps working meanwhile."
      actions={
        <FormDialog
          trigger="Prepare another model"
          title="Prepare another model"
          description="Every document is sent to it, which can cost money."
          submit="Start"
          success="The worker is preparing it"
          disabled={!targets.length}
          action={async (form) => {
            const { target, dimensions, minScore } = readForm(form);
            const space = target.indexOf(' ');
            await call('POST /admin/ai/embeddings/reindex', { body: { provider: target.slice(0, space), model: target.slice(space + 1), dimensions: Number(dimensions), ...(minScore && { minScore: Number(minScore) }) } });
            await query.reload();
          }}
        >
          <FormChoice label="Model" name="target" options={targets} />
          <TextField label="Dimensions" name="dimensions" type="number" min={8} defaultValue={768} hint="The size of the model's vectors." required />
          <TextField label="Lowest score to use (optional)" name="minScore" type="number" min={0} max={1} step="0.01" />
        </FormDialog>
      }
    >
      <Async query={query}>
        {({ chunks, spaces }) => (
          <>
            <p className="px-5 pb-4 text-sm">{chunks} passages stored.</p>
            <ul className="divide-y border-t text-sm">
              {spaces.map((space) => (
                <li key={space.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                  <span className="min-w-52 flex-1">
                    <span className="block font-medium break-all">{space.id}</span>
                    <span className="text-muted-foreground">{space.chunks} passages done, {space.missing} to go{space.lastError && `. ${space.lastError}`}</span>
                  </span>
                  <StatusBadge status={space.status} />
                  {space.status === 'ready' && (
                    <ConfirmButton size="sm" title="Switch to this model?" description="Every search uses it from now on. You can switch back until you discard the old one." success="Model switched" action={async () => { await call('POST /admin/ai/embeddings/activate', { body: { space: space.id } }); await query.reload(); }}>Switch to it</ConfirmButton>
                  )}
                  {space.status !== 'active' && (
                    <ConfirmButton size="sm" variant="ghost" title="Discard this model?" description="What it prepared is deleted. Using it again means starting over." success="Model discarded" action={async () => { await call('POST /admin/ai/embeddings/discard', { body: { space: space.id } }); await query.reload(); }}>Discard</ConfirmButton>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </Async>
    </Panel>
  );
}

const usd = (value: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 4 }).format(value);

function Usage() {
  const [days, setDays] = useState('7');
  const query = useQuery(`ai-usage:${days}`, (signal) => call<AiUsage>('GET /admin/ai/usage', { query: { days }, signal }));
  return (
    <>
      <Choice label="Period" className="w-48 px-1" value={days} onChange={setDays} options={[{ value: '1', label: 'Today' }, { value: '7', label: '7 days' }, { value: '30', label: '30 days' }]} />
      <Panel title="Usage" intro={query.data ? `Since ${formatDate(query.data.since)}. Estimated cost ${usd(query.data.estimatedCostUsd)}, counting only models with a price.` : undefined}>
        <Async query={query}>
          {({ items }) =>
            items.length ? (
              <Table>
                <TableHeader><TableRow><TableHead className="pl-5">Model</TableHead><TableHead className="text-right">Requests</TableHead><TableHead className="text-right">Failed</TableHead><TableHead className="text-right">Tokens in</TableHead><TableHead className="text-right">Tokens out</TableHead><TableHead className="text-right">Average time</TableHead><TableHead className="pr-5 text-right">Cost</TableHead></TableRow></TableHeader>
                <TableBody>
                  {items.map((item) => (
                    <TableRow key={`${item.capability}:${item.provider}:${item.model}`}>
                      <TableCell className="pl-5">{item.provider}, {item.model}<span className="block text-muted-foreground">{humanize(item.capability)}</span></TableCell>
                      <TableCell className="text-right tabular-nums">{item.requests}</TableCell>
                      <TableCell className="text-right tabular-nums">{item.failures}</TableCell>
                      <TableCell className="text-right tabular-nums">{item.inputTokens.toLocaleString('en-GB')}</TableCell>
                      <TableCell className="text-right tabular-nums">{item.outputTokens.toLocaleString('en-GB')}</TableCell>
                      <TableCell className="text-right tabular-nums">{Math.round(item.averageLatencyMs)} ms</TableCell>
                      <TableCell className="pr-5 text-right tabular-nums">{item.estimatedCostUsd === null ? 'No price' : usd(item.estimatedCostUsd)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <EmptyState title="No AI calls in this period" />
            )
          }
        </Async>
      </Panel>
    </>
  );
}

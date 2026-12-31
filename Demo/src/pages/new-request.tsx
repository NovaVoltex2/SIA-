import { type FormEvent, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { call } from '@/api/client';
import { type Category, type ConsentScope, type Provider, type ProviderPage, type RequestDetail, URGENCIES } from '@/api/types';
import { ConsentScopes } from '@/components/consent-scopes';
import { Choice, Field, TextField } from '@/components/field';
import { Page, Panel } from '@/components/page';
import { ErrorNote } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useAction } from '@/hooks/use-action';
import { useQuery } from '@/hooks/use-query';
import { humanize } from '@/lib/format';

export function NewRequestPage() {
  const [search] = useSearchParams();
  const navigate = useNavigate();
  const [category, setCategory] = useState(search.get('category') ?? '');
  const [urgency, setUrgency] = useState('');
  const [providerId, setProviderId] = useState(search.get('provider') ?? '');
  const [agree, setAgree] = useState(false);
  const [scopes, setScopes] = useState<ConsentScope[]>(['share_summary']);
  const { busy, error, run } = useAction();

  const categories = useQuery('categories', (signal) => call<Category[]>('GET /categories', { auth: false, signal }));
  const providers = useQuery(`providers:${category}`, (signal) =>
    call<ProviderPage>('GET /providers', { auth: false, query: { category, limit: 50 }, signal }),
  );
  // The service a student came from may not be in the filtered list.
  const wanted = search.get('provider') ?? '';
  const chosen = useQuery(`provider:${wanted}`, (signal) =>
    wanted ? call<Provider>('GET /providers/:id', { auth: false, params: { id: wanted }, signal }) : Promise.resolve(null),
  );
  const options = [...(chosen.data ? [chosen.data] : []), ...(providers.data?.items ?? []).filter((item) => item.id !== chosen.data?.id)];
  const selected = categories.data?.find((item) => item.slug === category);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(async () => {
      const request = await call<RequestDetail>('POST /requests', {
        body: {
          category,
          title: form.get('title'),
          description: form.get('description'),
          ...(urgency && { urgency }),
          ...(providerId && { providerId }),
          ...(providerId && agree && { consent: { scopes } }),
        },
      });
      navigate(`/requests/${request.ref}`);
    }, 'Request sent');
  };

  return (
    <Page title="Ask for help" intro="SIA staff read every request. Nothing goes to a service until you agree.">
      <Panel className="p-5">
        <form onSubmit={submit} className="max-w-2xl space-y-5">
          <ErrorNote error={categories.error ?? providers.error ?? chosen.error} onRetry={() => { void categories.reload(); void providers.reload(); void chosen.reload(); }} />
          <div className="grid gap-5 sm:grid-cols-2">
            <Choice label="Category" value={category} onChange={setCategory} hint={selected?.description} required options={(categories.data ?? []).map((item) => ({ value: item.slug, label: item.label }))} />
            <Choice
              label="Urgency"
              value={urgency}
              onChange={setUrgency}
              anyLabel={selected ? `Usual for this category (${selected.defaultUrgency})` : 'Usual for the category'}
              options={URGENCIES.map((value) => ({ value, label: humanize(value) }))}
            />
          </div>
          <TextField label="Title" name="title" maxLength={150} required />
          <Field label="What happened?" hint="Up to 5,000 characters.">
            {(id, hintId) => <Textarea id={id} aria-describedby={hintId} name="description" maxLength={5000} required className="min-h-32" />}
          </Field>
          <Choice
            label="Service (optional)"
            value={providerId}
            onChange={setProviderId}
            anyLabel="Let SIA staff suggest one"
            hint={category ? 'Services that handle this category.' : 'Choose a category to narrow this list.'}
            options={options.map((item) => ({ value: item.id, label: item.acceptingReferrals ? item.name : `${item.name} (not taking requests now)` }))}
          />
          {providerId && (
            <div className="space-y-4 rounded-lg bg-muted p-4">
              <Label>
                <Checkbox checked={agree} onCheckedChange={(checked) => setAgree(checked === true)} />
                Share my request with this service now
              </Label>
              {agree ? <ConsentScopes value={scopes} onChange={setScopes} /> : <p className="text-sm text-muted-foreground">Without this, you can still agree later from the request.</p>}
            </div>
          )}
          <ErrorNote error={error} />
          <Button type="submit" size="lg" disabled={busy || !category}>Send request</Button>
        </form>
      </Panel>
    </Page>
  );
}

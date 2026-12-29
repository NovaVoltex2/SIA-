import { type FormEvent } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { call } from '@/api/client';
import { type Category, type Provider, PROVIDER_TYPES, type ProviderPage } from '@/api/types';
import { Choice, TextField } from '@/components/field';
import { Facts, Page, Panel } from '@/components/page';
import { Async, EmptyState } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useQuery } from '@/hooks/use-query';
import { formatDate, humanize } from '@/lib/format';
import { useSession } from '@/lib/session';

const PAGE_SIZE = 10;

export function ServicesPage() {
  const [search, setSearch] = useSearchParams();
  const get = (key: string) => search.get(key) ?? '';
  const page = Number(get('page')) || 1;
  const filters = { q: get('q'), category: get('category'), type: get('type'), city: get('city') };

  const categories = useQuery('categories', (signal) => call<Category[]>('GET /categories', { auth: false, signal }));
  const results = useQuery(`services:${search}`, (signal) =>
    call<ProviderPage>('GET /providers', { auth: false, query: { ...filters, page, limit: PAGE_SIZE }, signal }),
  );

  const update = (changes: Record<string, string>) => {
    const next = Object.entries({ ...filters, page: '', ...changes }).filter(([, value]) => value);
    setSearch(Object.fromEntries(next), { replace: true });
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    update({ q: String(form.get('q')).trim(), city: String(form.get('city')).trim() });
  };
  const filtered = Object.values(filters).some(Boolean);

  return (
    <Page title="Services" intro="Verified services only. A search sorts by relevance, otherwise by name.">
      <Panel className="p-5">
        <form key={`${filters.q}|${filters.city}`} onSubmit={submit} className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr_auto]">
          <TextField label="Search" name="q" type="search" defaultValue={filters.q} maxLength={100} placeholder="Name or what they do" />
          <Choice label="Category" value={filters.category} onChange={(category) => update({ category })} anyLabel="Any category" options={(categories.data ?? []).map((item) => ({ value: item.slug, label: item.label }))} />
          <Choice label="Type" value={filters.type} onChange={(type) => update({ type })} anyLabel="Any type" options={PROVIDER_TYPES.map((value) => ({ value, label: humanize(value) }))} />
          <TextField label="City" name="city" defaultValue={filters.city} maxLength={80} />
          <div className="flex gap-2">
            <Button type="submit">Search</Button>
            {filtered && <Button type="button" variant="ghost" onClick={() => setSearch({}, { replace: true })}>Clear</Button>}
          </div>
        </form>
      </Panel>
      <Panel>
        <Async query={results}>
          {({ items, total, limit }) =>
            items.length ? (
              <>
                <ul className="divide-y">
                  {items.map((provider) => (
                    <li key={provider.id} className="px-5 py-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link to={`/services/${provider.id}`} className="font-medium underline-offset-4 hover:underline">{provider.name}</Link>
                        <Badge variant="secondary">{humanize(provider.type)}</Badge>
                        {!provider.acceptingReferrals && <Badge variant="outline">Not taking requests now</Badge>}
                      </div>
                      {provider.description && <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{provider.description}</p>}
                      <p className="mt-1 text-sm">{[...new Set(provider.locations.map((location) => location.city))].join(', ')}</p>
                    </li>
                  ))}
                </ul>
                <div className="flex items-center justify-between gap-2 border-t px-5 py-3 text-sm text-muted-foreground">
                  <span>{total} {total === 1 ? 'service' : 'services'}, page {page} of {Math.ceil(total / limit)}</span>
                  <span className="flex gap-2">
                    <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => update({ page: String(page - 1) })}>Previous</Button>
                    <Button size="sm" variant="secondary" disabled={page * limit >= total} onClick={() => update({ page: String(page + 1) })}>Next</Button>
                  </span>
                </div>
              </>
            ) : filtered ? (
              <EmptyState title="No service matches">Try fewer filters.</EmptyState>
            ) : (
              <EmptyState title="The directory is empty">Run <code>pnpm run seed:network -- --samples</code> in BE-backend to add sample services.</EmptyState>
            )
          }
        </Async>
      </Panel>
    </Page>
  );
}

export function ServiceDetailPage() {
  const { id = '' } = useParams();
  const { isStudent } = useSession();
  const query = useQuery(`service:${id}`, (signal) => call<Provider>('GET /providers/:id', { auth: false, params: { id }, signal }));
  return (
    <Async query={query}>
      {(provider) => (
        <Page
          title={provider.name}
          intro={provider.description}
          actions={isStudent && provider.acceptingReferrals && <Button asChild><Link to={`/requests/new?provider=${provider.id}&category=${provider.categories[0] ?? ''}`}>Ask them for help</Link></Button>}
        >
          <Panel title="Details">
            <Facts
              items={[
                ['Type', humanize(provider.type)],
                ['Taking requests', provider.acceptingReferrals ? 'Yes' : 'Not now'],
                ['Categories', provider.categories.map(humanize).join(', ')],
                ['Verified', formatDate(provider.verifiedAt)],
                ['Email', provider.contact.email],
                ['Phone', provider.contact.phone],
                ['WhatsApp', provider.contact.whatsapp],
                ['Website', provider.contact.website],
                ...provider.locations.map((location): [string, string] => [location.label, [location.address, location.city, location.region].filter(Boolean).join(', ')]),
              ]}
            />
          </Panel>
          <Panel title="What they offer">
            {provider.services.length ? (
              <ul className="divide-y border-t">
                {provider.services.map((service) => (
                  <li key={service.id} className="space-y-1 px-5 py-4 text-sm">
                    <p className="font-medium">{service.name}</p>
                    {service.description && <p>{service.description}</p>}
                    {service.eligibility && <p className="text-muted-foreground">Who can use it: {service.eligibility}</p>}
                    {service.hours && <p className="text-muted-foreground">Hours: {service.hours}</p>}
                    {service.howToAccess && <p className="text-muted-foreground">How to access it: {service.howToAccess}</p>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-5 pb-5 text-sm text-muted-foreground">No services listed.</p>
            )}
          </Panel>
        </Page>
      )}
    </Async>
  );
}

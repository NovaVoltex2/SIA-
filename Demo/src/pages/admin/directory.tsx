import { type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { type AdminCategory, type AdminProvider, type AdminProviderPage, type ProviderService, SENSITIVITIES } from '@/api/admin-types';
import { call } from '@/api/client';
import { PROVIDER_TYPES, URGENCIES } from '@/api/types';
import { ConfirmButton } from '@/components/confirm-button';
import { CheckList, Choice, FormChoice, readForm, readList, TextAreaField, TextField } from '@/components/field';
import { FormDialog } from '@/components/form-dialog';
import { Facts, Page, Panel } from '@/components/page';
import { PageTabs } from '@/components/page-tabs';
import { Pager } from '@/components/pager';
import { Async, EmptyState, ErrorNote } from '@/components/states';
import { StatusBadge } from '@/components/status-badge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useAction } from '@/hooks/use-action';
import { useQuery } from '@/hooks/use-query';
import { formatDate, humanize } from '@/lib/format';
import { options } from '@/lib/options';

const useCategories = () => useQuery('admin-categories', (signal) => call<AdminCategory[]>('GET /admin/categories', { signal }));
const VERIFICATION = ['pending', 'verified', 'rejected'];

export function DirectoryPage() {
  return (
    <Page title="Directory" intro="The providers students can be sent to. Only verified ones are public.">
      <PageTabs
        tabs={[
          { value: 'providers', label: 'Providers', content: <Providers /> },
          { value: 'categories', label: 'Categories', content: <Categories /> },
        ]}
      />
    </Page>
  );
}

function ProviderFields({ provider }: { provider?: AdminProvider }) {
  const categories = useCategories();
  const place = provider?.locations[0];
  return (
    <>
      <TextField label="Name" name="name" defaultValue={provider?.name} maxLength={150} required />
      <FormChoice label="Type" name="type" defaultValue={provider?.type ?? 'department'} options={options(PROVIDER_TYPES)} />
      <TextAreaField label="What they do" name="description" defaultValue={provider?.description} maxLength={2000} rows={3} />
      <ErrorNote error={categories.error} />
      <CheckList
        key={categories.data?.length ?? 0}
        label="Categories (at least one)"
        name="categories"
        defaultValue={provider?.categories}
        options={(categories.data ?? []).filter((item) => item.active || provider?.categories.includes(item.slug)).map((item) => ({ value: item.slug, label: item.label }))}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Place" name="placeLabel" defaultValue={place?.label} maxLength={120} placeholder="Main campus, Block B" />
        <TextField label="City" name="placeCity" defaultValue={place?.city} maxLength={80} />
        <TextField label="Email" name="email" type="email" defaultValue={provider?.contact.email} />
        <TextField label="Phone" name="phone" type="tel" defaultValue={provider?.contact.phone} placeholder="+237670000000" />
        <TextField label="WhatsApp" name="whatsapp" type="tel" defaultValue={provider?.contact.whatsapp} placeholder="+237670000000" />
        <TextField label="Website" name="website" type="url" defaultValue={provider?.contact.website} placeholder="https://" />
      </div>
      <p className="text-sm text-muted-foreground">A place needs both a name and a city. Verifying needs at least one way to contact them.</p>
    </>
  );
}

function readProvider(form: HTMLFormElement, current?: AdminProvider) {
  const { name, type, description, placeLabel, placeCity, email, phone, whatsapp, website } = readForm(form);
  // Only the first place is edited here: the others, and its region and address, are sent back as they were.
  const place = placeLabel || placeCity ? [{ ...current?.locations[0], label: placeLabel ?? '', city: placeCity ?? '' }] : [];
  return {
    name,
    type,
    ...(description && { description }),
    categories: readList(form, 'categories'),
    locations: [...place, ...(current?.locations.slice(1) ?? [])],
    contact: { ...(email && { email }), ...(phone && { phone }), ...(whatsapp && { whatsapp }), ...(website && { website }) },
  };
}

function Providers() {
  const navigate = useNavigate();
  const [search, setSearch] = useSearchParams();
  const get = (key: string) => search.get(key) ?? '';
  const page = Number(get('page')) || 1;
  const filters = { q: get('q'), verification: get('verification'), type: get('type'), archived: get('archived') };
  const update = (changes: Record<string, string>) =>
    setSearch(Object.fromEntries(Object.entries({ ...filters, page: '', ...changes }).filter(([, value]) => value)), { replace: true });
  const results = useQuery(`admin-providers:${JSON.stringify(filters)}:${page}`, (signal) =>
    call<AdminProviderPage>('GET /admin/providers', { query: { ...filters, page, limit: 20 }, signal }),
  );
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    update({ q: readForm(event.currentTarget).q ?? '' });
  };
  return (
    <>
      <Panel className="p-5">
        <form key={filters.q} onSubmit={submit} className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr_auto]">
          <TextField label="Search" name="q" type="search" defaultValue={filters.q} maxLength={100} />
          <Choice label="Verification" value={filters.verification} onChange={(verification) => update({ verification })} anyLabel="Any" options={options(VERIFICATION)} />
          <Choice label="Type" value={filters.type} onChange={(type) => update({ type })} anyLabel="Any type" options={options(PROVIDER_TYPES)} />
          <Choice label="Archived" value={filters.archived} onChange={(archived) => update({ archived })} anyLabel="Not archived" options={[{ value: 'true', label: 'Archived' }]} />
          <Button type="submit">Search</Button>
        </form>
      </Panel>
      <Panel
        title="Providers"
        actions={
          <FormDialog
            trigger="Register a provider"
            title="Register a provider"
            description="They stay out of the public directory until you verify them."
            submit="Register"
            success="Provider registered"
            action={async (form) => {
              const created = await call<AdminProvider>('POST /admin/providers', { body: readProvider(form) });
              navigate(`/admin/directory/${created.id}`);
            }}
          >
            <ProviderFields />
          </FormDialog>
        }
      >
        <Async query={results}>
          {({ items, total, limit }) =>
            items.length ? (
              <>
                <ul className="divide-y border-t">
                  {items.map((provider) => (
                    <li key={provider.id} className="flex flex-wrap items-center gap-2 px-5 py-3 text-sm">
                      <Link to={`/admin/directory/${provider.id}`} className="font-medium underline-offset-4 hover:underline">{provider.name}</Link>
                      <StatusBadge status={provider.verification.status} />
                      {provider.archivedAt && <Badge variant="outline">Archived</Badge>}
                      {!provider.active && <Badge variant="outline">Hidden</Badge>}
                      {!provider.acceptingReferrals && <Badge variant="outline">Not taking requests</Badge>}
                      <span className="w-full text-muted-foreground">{humanize(provider.type)}. {provider.categories.map(humanize).join(', ')}</span>
                    </li>
                  ))}
                </ul>
                <Pager page={page} limit={limit} total={total} onPage={(next) => update({ page: String(next) })} />
              </>
            ) : (
              <EmptyState title="No provider matches">Try fewer filters, or register one.</EmptyState>
            )
          }
        </Async>
      </Panel>
    </>
  );
}

function CategoryFields({ category }: { category?: AdminCategory }) {
  return (
    <>
      {!category && <TextField label="Short name" name="slug" maxLength={60} pattern="[a-z0-9]+(-[a-z0-9]+)*" hint="Lowercase words joined by hyphens, like mental-health. It can't change later." required />}
      <TextField label="Label" name="label" defaultValue={category?.label} maxLength={80} required />
      <TextAreaField label="Description" name="description" defaultValue={category?.description} maxLength={500} rows={3} />
      <div className="grid gap-4 sm:grid-cols-2">
        <FormChoice label="Sensitivity" name="sensitivity" defaultValue={category?.sensitivity ?? 'low'} options={options(SENSITIVITIES)} />
        <FormChoice label="Usual urgency" name="defaultUrgency" defaultValue={category?.defaultUrgency ?? 'medium'} options={options(URGENCIES)} />
      </div>
    </>
  );
}

function Categories() {
  const query = useCategories();
  const { busy, error, run } = useAction();
  const update = async (slug: string, body: object) => {
    await call('PATCH /admin/categories/:slug', { params: { slug }, body });
    await query.reload();
  };
  return (
    <Panel
      title="Categories"
      intro="High and critical ones need staff approval before the assistant shares a summary."
      actions={
        <FormDialog
          trigger="Add a category"
          title="Add a category"
          submit="Add category"
          success="Category added"
          action={async (form) => {
            await call('POST /admin/categories', { body: readForm(form) });
            await query.reload();
          }}
        >
          <CategoryFields />
        </FormDialog>
      }
    >
      {!!error && <div className="px-5 pb-3"><ErrorNote error={error} /></div>}
      <Async query={query}>
        {(items) =>
          items.length ? (
            <ul className="divide-y border-t text-sm">
              {items.map((item) => (
                <li key={item.slug} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3">
                  <span className="min-w-52 flex-1">
                    <span className="font-medium">{item.label}</span>
                    {!item.active && <Badge variant="outline" className="ml-2">Switched off</Badge>}
                    <span className="block text-muted-foreground">Sensitivity {item.sensitivity}, usual urgency {item.defaultUrgency}{item.description && `. ${item.description}`}</span>
                  </span>
                  <FormDialog size="sm" variant="secondary" trigger="Edit" title={`Edit ${item.label}`} submit="Save" success="Category saved" action={(form) => update(item.slug, readForm(form))}>
                    <CategoryFields category={item} />
                  </FormDialog>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => update(item.slug, { active: !item.active }), item.active ? 'Category switched off' : 'Category switched on')}>
                    {item.active ? 'Switch off' : 'Switch on'}
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="No categories yet">Add one, or run <code>pnpm run seed:network</code> in BE-backend.</EmptyState>
          )
        }
      </Async>
    </Panel>
  );
}

export function AdminProviderPageView() {
  const { id = '' } = useParams();
  const query = useQuery(`admin-provider:${id}`, (signal) => call<AdminProvider>('GET /admin/providers/:id', { params: { id }, signal }));
  const { busy, error, run } = useAction();
  const patch = async (body: object) => query.setData(await call('PATCH /admin/providers/:id', { params: { id }, body }));

  return (
    <Async query={query}>
      {(provider) => (
        <Page
          title={provider.name}
          intro={<span className="flex flex-wrap items-center gap-2">{humanize(provider.type)}<StatusBadge status={provider.verification.status} />{provider.archivedAt && <Badge variant="outline">Archived</Badge>}</span>}
          actions={
            !provider.archivedAt && (
              <>
                <FormDialog variant="secondary" trigger="Edit" title="Edit this provider" submit="Save" success="Provider saved" action={(form) => patch(readProvider(form, provider))}>
                  <ProviderFields provider={provider} />
                </FormDialog>
                {provider.verification.status !== 'verified' && (
                  <ConfirmButton
                    variant="default"
                    title="Verify this provider?"
                    description="They appear in the public directory and can be sent requests."
                    note="Note"
                    success="Provider verified"
                    action={async (note) => query.setData(await call('POST /admin/providers/:id/verify', { params: { id }, body: note ? { note } : {} }))}
                  >
                    Verify
                  </ConfirmButton>
                )}
                {provider.verification.status !== 'rejected' && (
                  <ConfirmButton
                    variant="ghost"
                    title="Reject this provider?"
                    description="They leave the public directory."
                    note="Why"
                    noteRequired
                    success="Provider rejected"
                    action={async (note) => query.setData(await call('POST /admin/providers/:id/reject', { params: { id }, body: { note } }))}
                  >
                    Reject
                  </ConfirmButton>
                )}
                <ConfirmButton
                  variant="destructive"
                  title="Archive this provider?"
                  description="They are hidden everywhere and can't be brought back here. Past requests still show their name."
                  success="Provider archived"
                  action={async () => {
                    await call('DELETE /admin/providers/:id', { params: { id } });
                    await query.reload();
                  }}
                >
                  Archive
                </ConfirmButton>
              </>
            )
          }
        >
          <ErrorNote error={error} />
          <div className="grid items-start gap-4 lg:grid-cols-[1.6fr_1fr]">
            <div className="space-y-4">
              {provider.description && <Panel title="What they do"><p className="px-5 pb-5 text-[0.95rem] leading-relaxed whitespace-pre-wrap">{provider.description}</p></Panel>}
              <Services provider={provider} onChange={query.reload} />
            </div>
            <div className="space-y-4">
              <Panel title="Details">
                <Facts
                  items={[
                    ['Categories', provider.categories.map(humanize).join(', ')],
                    ['Places', provider.locations.map((place) => `${place.label}, ${place.city}`).join('; ') || 'None'],
                    ['Email', provider.contact.email],
                    ['Phone', provider.contact.phone],
                    ['WhatsApp', provider.contact.whatsapp],
                    ['Website', provider.contact.website],
                    ['Decision', provider.verification.at ? `${humanize(provider.verification.status)} ${formatDate(provider.verification.at)}` : 'Not reviewed yet'],
                    ['Note', provider.verification.note],
                  ]}
                />
              </Panel>
              {!provider.archivedAt && (
                <Panel title="Availability" className="space-y-3 px-5 pb-5 text-sm">
                  <p>{provider.active ? 'Shown in the directory once verified.' : 'Hidden from the directory.'} {provider.acceptingReferrals ? 'Takes new requests.' : 'Takes no new requests.'}</p>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" disabled={busy} onClick={() => void run(() => patch({ active: !provider.active }), 'Saved')}>{provider.active ? 'Hide' : 'Show again'}</Button>
                    <Button size="sm" variant="secondary" disabled={busy} onClick={() => void run(() => patch({ acceptingReferrals: !provider.acceptingReferrals }), 'Saved')}>{provider.acceptingReferrals ? 'Stop new requests' : 'Take new requests'}</Button>
                  </div>
                </Panel>
              )}
            </div>
          </div>
        </Page>
      )}
    </Async>
  );
}

function ServiceFields({ service }: { service?: ProviderService }) {
  return (
    <>
      <TextField label="Name" name="name" defaultValue={service?.name} maxLength={150} required />
      <TextAreaField label="Description" name="description" defaultValue={service?.description} maxLength={2000} rows={3} />
      <TextField label="Who can use it" name="eligibility" defaultValue={service?.eligibility} maxLength={500} />
      <TextField label="Hours" name="hours" defaultValue={service?.hours} maxLength={200} />
      <TextField label="How to get it" name="howToAccess" defaultValue={service?.howToAccess} maxLength={1000} />
    </>
  );
}

function Services({ provider, onChange }: { provider: AdminProvider; onChange: () => Promise<unknown> }) {
  const editable = !provider.archivedAt;
  const { busy, error, run } = useAction();
  const save = async (serviceId: string, body: object) => {
    await call('PATCH /admin/providers/:id/services/:serviceId', { params: { id: provider.id, serviceId }, body });
    await onChange();
  };
  return (
    <Panel
      title="Services"
      actions={
        editable && (
          <FormDialog
            size="sm"
            variant="secondary"
            trigger="Add a service"
            title="Add a service"
            submit="Add service"
            success="Service added"
            action={async (form) => {
              await call('POST /admin/providers/:id/services', { params: { id: provider.id }, body: readForm(form) });
              await onChange();
            }}
          >
            <ServiceFields />
          </FormDialog>
        )
      }
    >
      {!!error && <div className="px-5 pb-3"><ErrorNote error={error} /></div>}
      {provider.services.length ? (
        <ul className="divide-y border-t text-sm">
          {provider.services.map((service) => (
            <li key={service.id} className="space-y-2 px-5 py-3">
              <div>
                <span className="font-medium">{service.name}</span>
                {!service.active && <Badge variant="outline" className="ml-2">Hidden</Badge>}
                {service.description && <p className="text-muted-foreground">{service.description}</p>}
                {service.hours && <p className="text-muted-foreground">{service.hours}</p>}
              </div>
              {editable && (
                <div className="flex flex-wrap gap-2">
                  <FormDialog size="sm" variant="secondary" trigger="Edit" title={`Edit ${service.name}`} submit="Save" success="Service saved" action={(form) => save(service.id, readForm(form))}>
                    <ServiceFields service={service} />
                  </FormDialog>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => save(service.id, { active: !service.active }), 'Saved')}>{service.active ? 'Hide' : 'Show again'}</Button>
                  <ConfirmButton
                    size="sm"
                    variant="ghost"
                    title="Remove this service?"
                    description="It is deleted from this provider. You can't undo this."
                    success="Service removed"
                    action={async () => {
                      await call('DELETE /admin/providers/:id/services/:serviceId', { params: { id: provider.id, serviceId: service.id } });
                      await onChange();
                    }}
                  >
                    Remove
                  </ConfirmButton>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-5 pb-5 text-sm text-muted-foreground">No services listed.</p>
      )}
    </Panel>
  );
}

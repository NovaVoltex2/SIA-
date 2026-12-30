import type { AdminProvider } from '@/api/admin-types';
import { call } from '@/api/client';
import { readForm, TextAreaField } from '@/components/field';
import { FormDialog } from '@/components/form-dialog';
import { Facts, Page, Panel } from '@/components/page';
import { ContactFields, ProviderServices, readContact } from '@/components/provider-listing';
import { Async, ErrorNote } from '@/components/states';
import { StatusBadge } from '@/components/status-badge';
import { Button } from '@/components/ui/button';
import { useAction } from '@/hooks/use-action';
import { useQuery } from '@/hooks/use-query';
import { humanize } from '@/lib/format';

/** A provider's own staff keep its public page current. Name, type and categories stay with admins. */
export function ListingPage() {
  const query = useQuery('own-listing', (signal) => call<AdminProvider>('GET /portal/provider', { signal }));
  const { busy, error, run } = useAction();
  const patch = async (body: object) => query.setData(await call('PATCH /portal/provider', { body }));

  return (
    <Async query={query}>
      {(provider) => (
        <Page
          title={provider.name}
          intro={<span className="flex flex-wrap items-center gap-2">{humanize(provider.type)}<StatusBadge status={provider.verification.status} /></span>}
          actions={
            <FormDialog
              variant="secondary"
              trigger="Edit"
              title="Edit your listing"
              description="An admin changes the name, type and categories."
              submit="Save"
              success="Listing saved"
              action={(form) => {
                const { description } = readForm(form);
                return patch({ ...(description && { description }), ...readContact(form, provider) });
              }}
            >
              <TextAreaField label="What you do" name="description" defaultValue={provider.description} maxLength={2000} rows={4} />
              <ContactFields provider={provider} />
              <p className="text-sm text-muted-foreground">A place needs both a name and a city.</p>
            </FormDialog>
          }
        >
          <div className="grid items-start gap-4 lg:grid-cols-[1.6fr_1fr]">
            <div className="space-y-4">
              {provider.description && <Panel title="What you do"><p className="px-5 pb-5 text-[0.95rem] leading-relaxed break-words whitespace-pre-wrap">{provider.description}</p></Panel>}
              <ProviderServices
                services={provider.services}
                editable
                onChange={query.reload}
                add={(body) => call('POST /portal/provider/services', { body })}
                update={(serviceId, body) => call('PATCH /portal/provider/services/:serviceId', { params: { serviceId }, body })}
                remove={(serviceId) => call('DELETE /portal/provider/services/:serviceId', { params: { serviceId } })}
              />
            </div>
            <div className="space-y-4">
              <Panel title="New cases" className="space-y-3 px-5 pb-5 text-sm">
                <p>{provider.acceptingReferrals ? 'You take new cases.' : 'You take no new cases. Those you already have stay open.'}</p>
                {!(provider.active && provider.verification.status === 'verified') && <p>Students can’t find you yet: an admin must verify and show your listing.</p>}
                <ErrorNote error={error} />
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => void run(() => patch({ acceptingReferrals: !provider.acceptingReferrals }), 'Saved')}>
                  {provider.acceptingReferrals ? 'Stop new cases' : 'Take new cases'}
                </Button>
              </Panel>
              <Panel title="Details">
                <Facts
                  items={[
                    ['Categories', provider.categories.map(humanize).join(', ')],
                    ['Places', provider.locations.map((place) => `${place.label}, ${place.city}`).join('; ') || 'None'],
                    ['Email', provider.contact.email],
                    ['Phone', provider.contact.phone],
                    ['WhatsApp', provider.contact.whatsapp],
                    ['Website', provider.contact.website],
                  ]}
                />
              </Panel>
            </div>
          </div>
        </Page>
      )}
    </Async>
  );
}

import type { AdminProvider, ProviderService } from '@/api/admin-types';
import { ConfirmButton } from '@/components/confirm-button';
import { readForm, TextAreaField, TextField } from '@/components/field';
import { FormDialog } from '@/components/form-dialog';
import { Panel } from '@/components/page';
import { ErrorNote } from '@/components/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useAction } from '@/hooks/use-action';

/** Where a provider is and how to reach it. Read them with `readContact`. */
export function ContactFields({ provider }: { provider?: AdminProvider }) {
  const place = provider?.locations[0];
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <TextField label="Place" name="placeLabel" defaultValue={place?.label} maxLength={120} placeholder="Main campus, Block B" />
      <TextField label="City" name="placeCity" defaultValue={place?.city} maxLength={80} />
      <TextField label="Email" name="email" type="email" defaultValue={provider?.contact.email} />
      <TextField label="Phone" name="phone" type="tel" defaultValue={provider?.contact.phone} placeholder="+237670000000" />
      <TextField label="WhatsApp" name="whatsapp" type="tel" defaultValue={provider?.contact.whatsapp} placeholder="+237670000000" />
      <TextField label="Website" name="website" type="url" defaultValue={provider?.contact.website} placeholder="https://" />
    </div>
  );
}

export function readContact(form: HTMLFormElement, current?: AdminProvider) {
  const { placeLabel, placeCity, email, phone, whatsapp, website } = readForm(form);
  // Only the first place is edited here: the others, and its region and address, are sent back as they were.
  const place = placeLabel || placeCity ? [{ ...current?.locations[0], label: placeLabel ?? '', city: placeCity ?? '' }] : [];
  return {
    locations: [...place, ...(current?.locations.slice(1) ?? [])],
    contact: { ...(email && { email }), ...(phone && { phone }), ...(whatsapp && { whatsapp }), ...(website && { website }) },
  };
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

/** A provider's services, for the admin and for the provider's own staff. */
export function ProviderServices({ services, editable, onChange, add, update, remove }: {
  services: ProviderService[];
  editable: boolean;
  onChange: () => Promise<unknown>;
  add: (body: object) => Promise<unknown>;
  update: (serviceId: string, body: object) => Promise<unknown>;
  remove: (serviceId: string) => Promise<unknown>;
}) {
  const { busy, error, run } = useAction();
  const save = async (serviceId: string, body: object) => {
    await update(serviceId, body);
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
              await add(readForm(form));
              await onChange();
            }}
          >
            <ServiceFields />
          </FormDialog>
        )
      }
    >
      {!!error && <div className="px-5 pb-3"><ErrorNote error={error} /></div>}
      {services.length ? (
        <ul className="divide-y border-t text-sm">
          {services.map((service) => (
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
                      await remove(service.id);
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

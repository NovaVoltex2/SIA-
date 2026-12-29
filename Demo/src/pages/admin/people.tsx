import { Link, useParams, useSearchParams } from 'react-router';
import { type AdminProviderPage, type Invite, ROLES } from '@/api/admin-types';
import { call } from '@/api/client';
import type { CursorPage, Role, User } from '@/api/types';
import { ConfirmButton } from '@/components/confirm-button';
import { CheckList, Choice, FormChoice, readForm, readList, TextField } from '@/components/field';
import { FormDialog } from '@/components/form-dialog';
import { Facts, Page, Panel } from '@/components/page';
import { PageTabs } from '@/components/page-tabs';
import { Async, EmptyState, ErrorNote, LoadMore } from '@/components/states';
import { StatusBadge } from '@/components/status-badge';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAction } from '@/hooks/use-action';
import { usePagedList, useQuery } from '@/hooks/use-query';
import { formatDate, humanize } from '@/lib/format';
import { options } from '@/lib/options';
import { useSession } from '@/lib/session';

export function PeoplePage() {
  return (
    <Page title="Accounts" intro="Staff and admins. Only a super admin can add or change admins, and nobody can change their own account here.">
      <PageTabs
        tabs={[
          { value: 'accounts', label: 'Accounts', content: <Accounts /> },
          { value: 'invites', label: 'Invites', content: <Invites /> },
        ]}
      />
    </Page>
  );
}

/** The roles this admin may give. Students register themselves. */
function useGrantable(): Role[] {
  const { isSuperAdmin } = useSession();
  return isSuperAdmin ? ['provider', 'rights_officer', 'admin', 'super_admin'] : ['provider', 'rights_officer'];
}

function RoleFields({ user }: { user?: User }) {
  const grantable = useGrantable();
  const providers = useQuery('provider-options', (signal) => call<AdminProviderPage>('GET /admin/providers', { query: { limit: 50 }, signal }));
  const items = providers.data?.items ?? [];
  return (
    <>
      <CheckList label="Roles" name="roles" defaultValue={user?.roles} options={options([...new Set([...grantable, ...(user?.roles ?? [])])])} />
      <ErrorNote error={providers.error} />
      <FormChoice key={items.length} label="Provider they work for" name="providerId" defaultValue={items.some((item) => item.id === user?.providerId) ? user?.providerId : undefined} anyLabel={user?.providerId ? 'Leave as it is' : 'None'} hint="Needed for the Provider role." options={items.map((item) => ({ value: item.id, label: item.name }))} />
    </>
  );
}

function Accounts() {
  const [search, setSearch] = useSearchParams();
  const filters = { role: search.get('role') ?? '', status: search.get('status') ?? '' };
  const update = (changes: Partial<typeof filters>) => setSearch(Object.fromEntries(Object.entries({ ...filters, ...changes }).filter(([, value]) => value)), { replace: true });
  const list = usePagedList<User>(`people:${JSON.stringify(filters)}`, (cursor, signal) =>
    call<CursorPage<User>>('GET /admin/users', { query: { ...filters, limit: 20, cursor }, signal }),
  );
  return (
    <>
      <div className="flex flex-wrap items-end gap-4 px-1">
        <Choice label="Role" className="w-48" value={filters.role} onChange={(role) => update({ role })} anyLabel="Any role" options={options(ROLES)} />
        <Choice label="Status" className="w-48" value={filters.status} onChange={(status) => update({ status })} anyLabel="Any status" options={options(['active', 'disabled'])} />
        <span className="flex-1" />
        <FormDialog
          trigger="Create an account"
          title="Create a staff account"
          description="You choose a first password and pass it on. To let them choose their own, send an invite instead."
          submit="Create account"
          success="Account created"
          action={async (form) => {
            const { roles: _, ...fields } = readForm(form);
            await call('POST /admin/users', { body: { ...fields, roles: readList(form, 'roles') } });
            await list.reload();
          }}
        >
          <TextField label="Full name" name="displayName" autoComplete="off" minLength={2} maxLength={100} required />
          <TextField label="Email" name="email" type="email" autoComplete="off" maxLength={254} required />
          <TextField label="First password" name="password" type="password" autoComplete="new-password" minLength={10} maxLength={128} hint="At least 10 characters." required />
          <RoleFields />
        </FormDialog>
      </div>
      <Panel>
        <Async query={list}>
          {({ items }) =>
            items.length ? (
              <Table>
                <TableHeader>
                  <TableRow><TableHead className="pl-5">Person</TableHead><TableHead>Roles</TableHead><TableHead>Status</TableHead><TableHead className="pr-5">Last sign-in</TableHead></TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((person) => (
                    <TableRow key={person.id}>
                      <TableCell className="pl-5">
                        <Link to={person.student ? `/students/${person.id}` : `/admin/people/${person.id}`} className="font-medium underline-offset-4 hover:underline">{person.displayName}</Link>
                        <span className="block text-xs text-muted-foreground">{person.email}</span>
                      </TableCell>
                      <TableCell className="whitespace-normal">{person.roles.map(humanize).join(', ')}</TableCell>
                      <TableCell><StatusBadge status={person.status} /></TableCell>
                      <TableCell className="pr-5 text-muted-foreground">{formatDate(person.lastLoginAt)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <EmptyState title="No accounts match">Try fewer filters.</EmptyState>
            )
          }
        </Async>
        <LoadMore list={list} />
      </Panel>
    </>
  );
}

function Invites() {
  const list = usePagedList<Invite>('invites', (cursor, signal) => call<CursorPage<Invite>>('GET /admin/invites', { query: { limit: 20, cursor }, signal }));
  const { busy, error, run } = useAction();
  return (
    <Panel
      title="Waiting to be accepted"
      intro="Each person gets an email with a link that works once. Locally it lands in Mailpit, http://localhost:8025."
      actions={
        <FormDialog
          trigger="Invite someone"
          title="Invite a staff member"
          description="They choose their own name and password. The backend needs WEB_APP_URL to write the link."
          submit="Send invite"
          success="Invite sent"
          action={async (form) => {
            const { email, providerId } = readForm(form);
            await call('POST /admin/invites', { body: { email, roles: readList(form, 'roles'), ...(providerId && { providerId }) } });
            await list.reload();
          }}
        >
          <TextField label="Email" name="email" type="email" autoComplete="off" maxLength={254} required />
          <RoleFields />
        </FormDialog>
      }
    >
      {!!error && <div className="px-5 pb-3"><ErrorNote error={error} /></div>}
      <Async query={list}>
        {({ items }) =>
          items.length ? (
            <ul className="divide-y border-t text-sm">
              {items.map((invite) => (
                <li key={invite.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3">
                  <span className="min-w-52 flex-1">
                    <span className="block font-medium break-all">{invite.email}</span>
                    <span className="text-muted-foreground">{invite.roles.map(humanize).join(', ')}. Link ends {formatDate(invite.expiresAt)}</span>
                  </span>
                  <StatusBadge status={invite.status} />
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => void run(async () => { await call('POST /admin/invites/:id/resend', { params: { id: invite.id } }); await list.reload(); }, 'Invite sent again')}>Send again</Button>
                  <ConfirmButton
                    size="sm"
                    variant="ghost"
                    title="Revoke this invite?"
                    description={`The link sent to ${invite.email} stops working.`}
                    success="Invite revoked"
                    action={async () => {
                      await call('DELETE /admin/invites/:id', { params: { id: invite.id } });
                      await list.reload();
                    }}
                  >
                    Revoke
                  </ConfirmButton>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="No invites waiting" />
          )
        }
      </Async>
      <LoadMore list={list} />
    </Panel>
  );
}

export function PersonPage() {
  const { id = '' } = useParams();
  const { user, isSuperAdmin } = useSession();
  const query = useQuery(`person:${id}`, (signal) => call<User>('GET /admin/users/:id', { params: { id }, signal }));
  const { busy, error, run } = useAction();
  const update = async (body: object) => query.setData(await call<User>('PATCH /admin/users/:id', { params: { id }, body }));

  return (
    <Async query={query}>
      {(person) => {
        const self = person.id === user?.id;
        const locked = self || (!isSuperAdmin && person.roles.some((role) => role === 'admin' || role === 'super_admin'));
        return (
          <Page
            title={person.displayName}
            intro={<span className="flex items-center gap-2">{person.email}<StatusBadge status={person.status} /></span>}
            actions={
              !locked && (
                <>
                  <FormDialog
                    variant="secondary"
                    trigger="Edit"
                    title="Edit this account"
                    submit="Save"
                    success="Account saved"
                    action={async (form) => {
                      const { displayName, providerId } = readForm(form);
                      const roles = readList(form, 'roles');
                      const sameRoles = roles.length === person.roles.length && roles.every((role) => person.roles.includes(role as Role));
                      await update({ displayName, ...(!sameRoles && { roles }), ...(providerId && providerId !== person.providerId && { providerId }) });
                    }}
                  >
                    <TextField label="Full name" name="displayName" defaultValue={person.displayName} minLength={2} maxLength={100} required />
                    <RoleFields user={person} />
                  </FormDialog>
                  <ConfirmButton
                    variant="ghost"
                    title="Turn off their two-step login?"
                    description="For someone who lost their phone and recovery codes. Make sure it is really them asking: afterwards the password alone is enough. They are signed out everywhere."
                    success="Two-step login turned off"
                    action={() => call('DELETE /admin/users/:id/mfa', { params: { id } })}
                  >
                    Turn off two-step login
                  </ConfirmButton>
                  {person.status === 'active' ? (
                    <ConfirmButton variant="destructive" title="Disable this account?" description="They are signed out everywhere and can't sign in until you enable the account again." success="Account disabled" action={() => update({ status: 'disabled' })}>
                      Disable account
                    </ConfirmButton>
                  ) : (
                    <Button disabled={busy} onClick={() => void run(() => update({ status: 'active' }), 'Account enabled')}>Enable account</Button>
                  )}
                </>
              )
            }
          >
            <ErrorNote error={error} />
            <Panel title="Record" intro={self ? 'This is you. Another admin has to change your roles.' : locked ? 'Only a super admin can change an admin.' : undefined}>
              <Facts
                items={[
                  ['Roles', person.roles.map(humanize).join(', ')],
                  ['Provider', person.providerId ? <Link className="underline underline-offset-4" to={`/admin/directory/${person.providerId}`}>Open their provider</Link> : 'None'],
                  ['Last sign-in', formatDate(person.lastLoginAt)],
                  ['Created', formatDate(person.createdAt)],
                ]}
              />
            </Panel>
          </Page>
        );
      }}
    </Async>
  );
}

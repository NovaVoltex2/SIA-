import { type FormEvent, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { call, type Tokens } from '@/api/client';
import type { CursorPage, User } from '@/api/types';
import { ConfirmButton } from '@/components/confirm-button';
import { Choice, TextField } from '@/components/field';
import { Facts, Page, Panel } from '@/components/page';
import { readRegisterForm, RegisterFields } from '@/components/register-fields';
import { Async, EmptyState, ErrorNote, LoadMore } from '@/components/states';
import { StatusBadge } from '@/components/status-badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAction } from '@/hooks/use-action';
import { usePagedList, useQuery } from '@/hooks/use-query';
import { formatDate } from '@/lib/format';

export function StudentsPage() {
  const [search, setSearch] = useSearchParams();
  const status = search.get('status') ?? '';
  const list = usePagedList<User>(`students:${status}`, (cursor, signal) =>
    call<CursorPage<User>>('GET /admin/users', { query: { role: 'student', status, limit: 10, cursor }, signal }),
  );
  return (
    <Page title="Student records" intro="Newest first. The API filters by status; it has no search by name or email." actions={<AddStudent onAdded={() => void list.reload()} />}>
      <Choice
        label="Status"
        className="w-52 px-1"
        value={status}
        onChange={(next) => setSearch(next ? { status: next } : {}, { replace: true })}
        anyLabel="Any status"
        options={[{ value: 'active', label: 'Active' }, { value: 'disabled', label: 'Disabled' }]}
      />
      <Panel>
        <Async query={list}>
          {({ items }) =>
            items.length ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Student</TableHead>
                    <TableHead>Institution</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="pr-5">Last sign-in</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((student) => (
                    <TableRow key={student.id}>
                      <TableCell className="pl-5">
                        <Link to={`/students/${student.id}`} className="font-medium underline-offset-4 hover:underline">{student.displayName}</Link>
                        <span className="block text-xs text-muted-foreground">{student.email}</span>
                      </TableCell>
                      <TableCell className="whitespace-normal">{student.student?.institution}</TableCell>
                      <TableCell><StatusBadge status={student.status} /></TableCell>
                      <TableCell className="pr-5 text-muted-foreground">{formatDate(student.lastLoginAt)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <EmptyState title={status ? `No ${status} students` : 'No students yet'}>{status ? 'Choose another status to see the rest.' : 'Add one, or register from the sign-in page.'}</EmptyState>
            )
          }
        </Async>
        <LoadMore list={list} />
      </Panel>
    </Page>
  );
}

/** Admins have no "create student" route: this uses the public sign-up, then ends the session it opened. */
function AddStudent({ onAdded }: { onAdded: () => void }) {
  const [open, setOpen] = useState(false);
  const { busy, error, run, setError } = useAction();
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const body = readRegisterForm(event.currentTarget);
    void run(async () => {
      const { refreshToken } = await call<Tokens>('POST /auth/register', { auth: false, body });
      setOpen(false);
      onAdded();
      await call('POST /auth/sign-out', { auth: false, body: { refreshToken } });
    }, 'Student added');
  };
  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setError(undefined); }}>
      <DialogTrigger asChild><Button>Add a student</Button></DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add a student</DialogTitle>
          <DialogDescription>This uses the public sign-up, because the API has no separate route for admins. You stay signed in as yourself.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <RegisterFields />
          <ErrorNote error={error} />
          <Button type="submit" disabled={busy}>Add student</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function StudentDetailPage() {
  const { id = '' } = useParams();
  const query = useQuery(`student:${id}`, (signal) => call<User>('GET /admin/users/:id', { params: { id }, signal }));
  const { busy, error, run } = useAction();
  const update = (body: object) => call<User>('PATCH /admin/users/:id', { params: { id }, body });

  return (
    <Async query={query}>
      {(student) => (
        <Page
          title={student.displayName}
          intro={<span className="flex items-center gap-2">{student.email}<StatusBadge status={student.status} /></span>}
          actions={
            student.status === 'active' ? (
              <ConfirmButton
                variant="destructive"
                title="Disable this account?"
                description="The student is signed out everywhere and can't sign in until you enable the account again. The API has no way to delete an account."
                success="Account disabled"
                action={async () => query.setData(await update({ status: 'disabled' }))}
              >
                Disable account
              </ConfirmButton>
            ) : (
              <Button disabled={busy} onClick={() => void run(async () => query.setData(await update({ status: 'active' })), 'Account enabled')}>Enable account</Button>
            )
          }
        >
          <Panel title="Record">
            <Facts
              items={[
                ['Institution', student.student?.institution],
                ['Matricule', student.student?.matricule],
                ['Faculty', student.student?.faculty],
                ['Last sign-in', formatDate(student.lastLoginAt)],
                ['Created', formatDate(student.createdAt)],
                ['Updated', formatDate(student.updatedAt)],
              ]}
            />
          </Panel>
          <Panel title="Change the name" intro="The API can't change a student's email, institution, matricule or faculty." className="px-5 pb-5">
            <form
              key={student.updatedAt}
              className="flex max-w-lg flex-wrap items-end gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                const displayName = new FormData(event.currentTarget).get('displayName');
                void run(async () => query.setData(await update({ displayName })), 'Name saved');
              }}
            >
              <TextField label="Full name" name="displayName" defaultValue={student.displayName} minLength={2} maxLength={100} required className="min-w-60 flex-1" />
              <Button type="submit" disabled={busy}>Save name</Button>
            </form>
            <div className="pt-3 empty:hidden"><ErrorNote error={error} /></div>
          </Panel>
        </Page>
      )}
    </Async>
  );
}

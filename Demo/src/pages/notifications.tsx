import { type FormEvent, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { call } from '@/api/client';
import { type Channel, CHANNELS, type CursorPage, type Notification, type Preferences } from '@/api/types';
import { Choice, TextField } from '@/components/field';
import { Page, Panel } from '@/components/page';
import { Async, EmptyState, ErrorNote, LoadMore } from '@/components/states';
import { StatusBadge } from '@/components/status-badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAction } from '@/hooks/use-action';
import { usePagedList, useQuery } from '@/hooks/use-query';
import { formatDate } from '@/lib/format';
import { useLiveNotifications, useLiveReload } from '@/lib/live-notifications';
import { useSession } from '@/lib/session';
import { cn } from '@/lib/utils';

export function NotificationsPage() {
  const [search, setSearch] = useSearchParams();
  const tab = search.get('tab') === 'preferences' ? 'preferences' : 'inbox';
  return (
    <Page title="Notifications">
      <Tabs value={tab} onValueChange={(next) => setSearch(next === 'inbox' ? {} : { tab: next }, { replace: true })}>
        <TabsList className="bg-card">
          <TabsTrigger value="inbox">Inbox</TabsTrigger>
          <TabsTrigger value="preferences">Preferences</TabsTrigger>
        </TabsList>
        <TabsContent value="inbox"><Inbox /></TabsContent>
        <TabsContent value="preferences"><PreferencesTab /></TabsContent>
      </Tabs>
    </Page>
  );
}

function Inbox() {
  const { isStudent, isTriage, isProvider } = useSession();
  const { refreshUnread, unread } = useLiveNotifications();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const { busy, run } = useAction();
  const list = usePagedList<Notification>(`inbox:${unreadOnly}`, (cursor, signal) =>
    call<CursorPage<Notification>>('GET /notifications', { query: { limit: 20, cursor, unread: unreadOnly || undefined }, signal }),
  );
  const { reload } = list;
  useLiveReload(reload);

  const markRead = (id: string) => run(async () => {
    await call('POST /notifications/:id/read', { params: { id } });
    await Promise.all([reload(), refreshUnread()]);
  });

  return (
    <Panel>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3">
        <Label className="font-normal"><Switch checked={unreadOnly} onCheckedChange={setUnreadOnly} />Unread only</Label>
        <Button size="sm" variant="secondary" disabled={busy || !unread} onClick={() => void run(async () => {
          await call('POST /notifications/read-all');
          await Promise.all([reload(), refreshUnread()]);
        }, 'All marked as read')}>Mark all as read</Button>
      </div>
      <Async query={list}>
        {({ items }) =>
          items.length ? (
            <ul className="divide-y">
              {items.map((item) => (
                <li key={item.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-4 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className={cn(!item.read && 'font-medium')}>{!item.read && <span className="mr-2 inline-block size-2 rounded-full bg-primary align-middle" role="img" aria-label="Unread" />}{item.title}</p>
                    <p className="mt-0.5 text-muted-foreground">{item.body}</p>
                    <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      {formatDate(item.createdAt)}
                      {item.priority !== 'normal' && <StatusBadge status={item.priority} />}
                      {item.ref && (isStudent || isTriage) && <Link to={`${isStudent ? '' : '/admin'}/requests/${item.ref}`} className="text-foreground underline underline-offset-2">Open {item.ref}</Link>}
                      {/* The notification names the request, not the case sent to this service. */}
                      {item.ref && isProvider && !isTriage && <Link to="/provider/cases" className="text-foreground underline underline-offset-2">See your cases</Link>}
                    </p>
                  </div>
                  {!item.read && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void markRead(item.id)}>Mark as read</Button>}
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title={unreadOnly ? 'Nothing unread' : 'No notifications yet'}>They arrive here live, for example when a service accepts your request.</EmptyState>
          )
        }
      </Async>
      <LoadMore list={list} />
    </Panel>
  );
}

const CHANNEL_LABELS: Record<Channel, string> = { in_app: 'In the portal', email: 'Email', sms: 'SMS', whatsapp: 'WhatsApp' };

/** The templates sent to students (backend: notification.types.ts). */
const STUDENT_EVENTS: Record<string, string> = {
  'referral.consent_needed': 'A service was proposed',
  'referral.accepted': 'A service accepted',
  'referral.info_requested': 'A service needs information',
  'referral.declined': 'A service declined',
  'referral.redirected': 'A service passed your request on',
  'request.resolved': 'A request was resolved',
  'message.new': 'A new message',
  'follow_up.consent_reminder': 'Reminder: your consent is needed',
  'follow_up.info_reminder': 'Reminder: a service waits for information',
  'follow_up.resolved_check_in': 'Check-in: is it solved?',
  'follow_up.check_in': 'Check-in from staff or the assistant',
};

function PreferencesTab() {
  const query = useQuery('preferences', (signal) => call<Preferences>('GET /notifications/preferences', { signal }));
  return <Panel><Async query={query}>{(saved) => <PreferencesForm key={JSON.stringify(saved)} saved={saved} onSaved={query.setData} />}</Async></Panel>;
}

function Channels({ label, value, onChange }: { label: string; value: Channel[]; onChange: (value: Channel[]) => void }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-x-5 gap-y-2">
      {CHANNELS.map((channel) => (
        <Label key={channel} className="font-normal">
          <Checkbox
            checked={channel === 'in_app' || value.includes(channel)}
            disabled={channel === 'in_app'}
            onCheckedChange={(checked) => onChange(checked ? [...value, channel] : value.filter((item) => item !== channel))}
          />
          {CHANNEL_LABELS[channel]}
        </Label>
      ))}
    </div>
  );
}

function PreferencesForm({ saved, onSaved }: { saved: Preferences; onSaved: (value: Preferences) => void }) {
  const [prefs, setPrefs] = useState(saved);
  const { busy, error, run } = useAction();
  const set = (changes: Partial<Preferences>) => setPrefs((old) => ({ ...old, ...changes }));
  const setEvent = (key: string, channels: Channel[] | null) => {
    const { [key]: _removed, ...rest } = prefs.events;
    set({ events: channels ? { ...rest, [key]: channels } : rest });
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => onSaved(await call<Preferences>('PUT /notifications/preferences', { body: { ...prefs, phone: prefs.phone?.trim() || null } })), 'Preferences saved');
  };

  return (
    <form onSubmit={submit} className="max-w-3xl space-y-6 p-5">
      <div className="grid gap-5 sm:grid-cols-2">
        <Choice label="Language" value={prefs.language} onChange={(language) => set({ language: language as 'en' | 'fr' })} options={[{ value: 'en', label: 'English' }, { value: 'fr', label: 'Français' }]} />
        <TextField label="Phone" type="tel" value={prefs.phone ?? ''} onChange={(event) => set({ phone: event.target.value })} placeholder="+237650000000" hint="With the country code. Needed for SMS." />
      </div>
      <div className="space-y-2">
        <p className="text-sm font-medium">Send me notifications by</p>
        <Channels label="Default channels" value={prefs.defaultChannels} onChange={(defaultChannels) => set({ defaultChannels })} />
      </div>
      <div className="space-y-3">
        <Label><Switch checked={!!prefs.quietHours} onCheckedChange={(on) => set({ quietHours: on ? { start: '22:00', end: '07:00', timeZone: 'Africa/Douala' } : null })} />Quiet hours</Label>
        {prefs.quietHours && (
          <div className="grid gap-4 sm:grid-cols-3">
            <TextField label="From" type="time" required value={prefs.quietHours.start} onChange={(event) => set({ quietHours: { ...prefs.quietHours!, start: event.target.value } })} />
            <TextField label="Until" type="time" required value={prefs.quietHours.end} onChange={(event) => set({ quietHours: { ...prefs.quietHours!, end: event.target.value } })} />
            <TextField label="Time zone" required value={prefs.quietHours.timeZone} onChange={(event) => set({ quietHours: { ...prefs.quietHours!, timeZone: event.target.value } })} />
          </div>
        )}
      </div>
      <details className="rounded-lg bg-muted">
        <summary className="cursor-pointer px-4 py-3 text-sm font-medium">Choose per event</summary>
        <ul className="divide-y border-t">
          {Object.entries(STUDENT_EVENTS).map(([key, label]) => {
            const own = prefs.events[key];
            return (
              <li key={key} className="space-y-2 px-4 py-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>{label}</span>
                  <Label className="font-normal text-muted-foreground"><Switch checked={!!own} onCheckedChange={(on) => setEvent(key, on ? prefs.defaultChannels : null)} />Own channels</Label>
                </div>
                {own && <Channels label={label} value={own} onChange={(channels) => setEvent(key, channels)} />}
              </li>
            );
          })}
        </ul>
      </details>
      <ErrorNote error={error} />
      <Button type="submit" disabled={busy}>Save preferences</Button>
      <p className="text-xs text-muted-foreground">Portal notifications are always on, and critical alerts ignore quiet hours. Email, SMS and WhatsApp need the backend worker running.</p>
    </form>
  );
}

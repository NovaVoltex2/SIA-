import { FolderOpen, History, House, type LucideIcon, Plus, Search, Users } from 'lucide-react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { ApiLogButton } from '@/components/api-log';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useLiveNotifications } from '@/lib/live-notifications';
import { useSession } from '@/lib/session';
import { cn } from '@/lib/utils';

const tab = 'inline-flex h-9 shrink-0 items-center rounded-full px-2.5 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset lg:px-3.5';
const tabClass = ({ isActive }: { isActive: boolean }) => cn(tab, isActive && 'bg-background font-medium text-foreground');

function RailLink({ to, label, icon: Icon, primary, end }: { to: string; label: string; icon: LucideIcon; primary?: boolean; end?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span>
          <NavLink
            to={to}
            end={end}
            aria-label={label}
            className={({ isActive }) =>
              cn(
                'flex size-9 items-center justify-center rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring',
                primary ? 'bg-primary text-primary-foreground hover:bg-primary/80' : isActive ? 'bg-background' : 'text-muted-foreground hover:bg-background hover:text-foreground',
              )
            }
          >
            <Icon className="size-4.5" strokeWidth={1.75} />
          </NavLink>
        </span>
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

export function AppShell() {
  const { isStudent, isAdmin } = useSession();
  const { unread } = useLiveNotifications();
  const { pathname } = useLocation();
  return (
    <div className="flex h-dvh flex-col gap-1.5 p-3 lg:px-5">
      <nav aria-label="Main" className="flex shrink-0 items-center gap-1 overflow-x-auto rounded-xl bg-card p-1.5">
        {isStudent && (
          <>
            <NavLink to="/overview" className={tabClass}>Overview</NavLink>
            <NavLink to="/" end className={({ isActive }) => tabClass({ isActive: isActive || pathname.startsWith('/conversations') })}>Assistant</NavLink>
            <NavLink to="/requests" className={tabClass}>Requests</NavLink>
          </>
        )}
        {isAdmin && <NavLink to="/students" className={tabClass}>Student records</NavLink>}
        <NavLink to="/services" className={tabClass}>Services</NavLink>
        <NavLink to="/notifications" className={tabClass}>
          Notifications
          {!!unread && (
            <span className="ml-1.5 rounded-full bg-primary px-1.5 text-xs text-primary-foreground tabular-nums" aria-label={`${unread} unread`}>
              {unread}
            </span>
          )}
        </NavLink>
        <span className="min-w-0 flex-1" />
        <NavLink to="/endpoints" className={tabClass}>Endpoints</NavLink>
        <ApiLogButton className={tab} />
        <NavLink to="/account" className={tabClass}>Account</NavLink>
      </nav>
      <div className="flex min-h-0 flex-1 gap-1.5">
        <aside aria-label="Shortcuts" className="hidden shrink-0 flex-col items-center gap-1 rounded-xl bg-card p-1.5 md:flex">
          {isStudent && (
            <>
              <RailLink to="/?new" label="New conversation" icon={Plus} primary end />
              <RailLink to="/services" label="Find a service" icon={Search} />
              <RailLink to="/overview" label="Overview" icon={House} />
              <RailLink to="/requests" label="Your requests" icon={FolderOpen} />
              <RailLink to="/conversations" label="Past conversations" icon={History} />
            </>
          )}
          {!isStudent && (
            <>
              {isAdmin && <RailLink to="/students" label="Student records" icon={Users} />}
              <RailLink to="/services" label="Find a service" icon={Search} />
            </>
          )}
        </aside>
        <main className="min-w-0 flex-1 overflow-y-auto px-1 md:px-4">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

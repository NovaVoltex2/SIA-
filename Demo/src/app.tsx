import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router';
import { AppShell } from '@/components/app-shell';
import { EmptyState, ErrorNote, LoadingRows } from '@/components/states';
import { LiveNotificationsProvider } from '@/lib/live-notifications';
import { useSession } from '@/lib/session';
import { AiPage } from '@/pages/admin/ai';
import { AuditPage } from '@/pages/admin/audit';
import { AdminProviderPageView, DirectoryPage } from '@/pages/admin/directory';
import { KnowledgeDocumentPage, KnowledgePage } from '@/pages/admin/knowledge';
import { PeoplePage, PersonPage } from '@/pages/admin/people';
import { ReportsPage } from '@/pages/admin/reports';
import { AdminRequestDetailPage } from '@/pages/admin/request-detail';
import { AdminRequestsPage } from '@/pages/admin/requests';
import { WhatsAppPage } from '@/pages/admin/whatsapp';
import { AccountPage } from '@/pages/account';
import { AcceptInvitePage, ForgotPasswordPage, RegisterPage, ResetPasswordPage, SignInPage } from '@/pages/auth';
import { ChatPage, HomePage } from '@/pages/assistant';
import { ConversationsPage } from '@/pages/conversations';
import { EndpointsPage } from '@/pages/endpoints';
import { NewRequestPage } from '@/pages/new-request';
import { NotificationsPage } from '@/pages/notifications';
import { OverviewPage } from '@/pages/overview';
import { CasePage } from '@/pages/provider/case';
import { CasesPage } from '@/pages/provider/cases';
import { ListingPage } from '@/pages/provider/listing';
import { RequestDetailPage } from '@/pages/request-detail';
import { RequestsPage } from '@/pages/requests';
import { ServiceDetailPage, ServicesPage } from '@/pages/services';
import { StudentDetailPage, StudentsPage } from '@/pages/students';

function SignedIn() {
  const { user, loading, error, reload } = useSession();
  const location = useLocation();
  if (loading) return <LoadingRows />;
  if (error) {
    return (
      <div className="mx-auto max-w-lg p-6">
        <ErrorNote error={error} onRetry={() => void reload()} />
      </div>
    );
  }
  if (!user) return <Navigate to="/sign-in" replace state={{ from: location.pathname }} />;
  return (
    <LiveNotificationsProvider key={user.id}>
      <AppShell />
    </LiveNotificationsProvider>
  );
}

function StudentOnly() {
  const { isStudent, isTriage, isProvider } = useSession();
  if (isStudent) return <Outlet />;
  if (isTriage) return <Navigate to="/admin/requests" replace />;
  if (isProvider) return <Navigate to="/provider/cases" replace />;
  return <EmptyState title="This page is for students">Sign in with a student account to use it.</EmptyState>;
}

/** The API checks this too: here it only saves a page full of refusals. */
function Only({ allow, who }: { allow: 'isProvider' | 'isTriage' | 'isAdmin' | 'isSuperAdmin'; who: string }) {
  return useSession()[allow] ? <Outlet /> : <EmptyState title={`This page is for ${who}`}>Sign out and sign in with another account to use it.</EmptyState>;
}

export function App() {
  return (
    <Routes>
      <Route path="/sign-in" element={<SignInPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      {/* The path in the backend's reset email. */}
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      {/* The path in the backend's invite email. */}
      <Route path="/invite/accept" element={<AcceptInvitePage />} />
      <Route element={<SignedIn />}>
        <Route element={<StudentOnly />}>
          <Route index element={<HomePage />} />
          <Route path="/overview" element={<OverviewPage />} />
          <Route path="/conversations" element={<ConversationsPage />} />
          <Route path="/conversations/:id" element={<ChatPage />} />
          <Route path="/requests" element={<RequestsPage />} />
          <Route path="/requests/new" element={<NewRequestPage />} />
          <Route path="/requests/:ref" element={<RequestDetailPage />} />
        </Route>
        <Route element={<Only allow="isProvider" who="staff of a service" />}>
          <Route path="/provider/cases" element={<CasesPage />} />
          <Route path="/provider/cases/:id" element={<CasePage />} />
          <Route path="/provider/listing" element={<ListingPage />} />
        </Route>
        <Route element={<Only allow="isTriage" who="rights officers and admins" />}>
          <Route path="/admin/requests" element={<AdminRequestsPage />} />
          <Route path="/admin/requests/:ref" element={<AdminRequestDetailPage />} />
          <Route path="/admin/reports" element={<ReportsPage />} />
        </Route>
        <Route element={<Only allow="isSuperAdmin" who="super admins" />}>
          <Route path="/admin/ai" element={<AiPage />} />
          <Route path="/admin/audit" element={<AuditPage />} />
        </Route>
        <Route element={<Only allow="isAdmin" who="admins" />}>
          <Route path="/admin/people" element={<PeoplePage />} />
          <Route path="/admin/people/:id" element={<PersonPage />} />
          <Route path="/admin/directory" element={<DirectoryPage />} />
          <Route path="/admin/directory/:id" element={<AdminProviderPageView />} />
          <Route path="/admin/knowledge" element={<KnowledgePage />} />
          <Route path="/admin/knowledge/:id" element={<KnowledgeDocumentPage />} />
          <Route path="/admin/whatsapp" element={<WhatsAppPage />} />
          <Route path="/students" element={<StudentsPage />} />
          <Route path="/students/:id" element={<StudentDetailPage />} />
        </Route>
        <Route path="/services" element={<ServicesPage />} />
        <Route path="/services/:id" element={<ServiceDetailPage />} />
        <Route path="/notifications" element={<NotificationsPage />} />
        <Route path="/account" element={<AccountPage />} />
        <Route path="/endpoints" element={<EndpointsPage />} />
        <Route path="*" element={<EmptyState title="Page not found">Pick a page from the menu above.</EmptyState>} />
      </Route>
    </Routes>
  );
}

import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router';
import { AppShell } from '@/components/app-shell';
import { EmptyState, ErrorNote, LoadingRows } from '@/components/states';
import { LiveNotificationsProvider } from '@/lib/live-notifications';
import { useSession } from '@/lib/session';
import { AccountPage } from '@/pages/account';
import { ForgotPasswordPage, RegisterPage, ResetPasswordPage, SignInPage } from '@/pages/auth';
import { ChatPage, HomePage } from '@/pages/assistant';
import { ConversationsPage } from '@/pages/conversations';
import { EndpointsPage } from '@/pages/endpoints';
import { NewRequestPage } from '@/pages/new-request';
import { NotificationsPage } from '@/pages/notifications';
import { OverviewPage } from '@/pages/overview';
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
  const { isStudent, isAdmin } = useSession();
  if (isStudent) return <Outlet />;
  if (isAdmin) return <Navigate to="/students" replace />;
  return <EmptyState title="This page is for students">Sign in with a student account to use it.</EmptyState>;
}

function AdminOnly() {
  const { isAdmin } = useSession();
  return isAdmin ? <Outlet /> : <EmptyState title="Student records need an admin account">Sign out and sign in with an admin account to manage students.</EmptyState>;
}

export function App() {
  return (
    <Routes>
      <Route path="/sign-in" element={<SignInPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      {/* The path in the backend's reset email. */}
      <Route path="/reset-password" element={<ResetPasswordPage />} />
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
        <Route element={<AdminOnly />}>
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

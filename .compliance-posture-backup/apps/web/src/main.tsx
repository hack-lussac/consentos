import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, Navigate, RouterProvider } from "react-router-dom";
import "./index.css";
import { AppLayout } from "./layouts/AppLayout";
import { ApiError } from "./lib/api";
import { AuthProvider, RequireAuth } from "./lib/auth";
import {
  AcceptInvitationPage,
  ForgotPasswordPage,
  LoginPage,
  RegisterPage,
  ResetPasswordPage,
  VerifyEmailPage,
} from "./pages/auth";
import { HomePage } from "./pages/home";
import { ConsentCenterPage } from "./pages/consent";
import { CookieManagementPage } from "./pages/cookies";
import { PrivacyRequestsPage } from "./pages/privacy";
import { DsrPage } from "./pages/dsr";
import { AuditPage, MembersPage, OrgOverviewPage, RolesPage } from "./pages/org";
import { SecurityPage } from "./pages/security";
import { AdminDashboardPage } from "./pages/admin-dashboard";
import { IntegrationsPage } from "./pages/integrations";
import { DeveloperPortalPage } from "./pages/developer";
import { CompliancePage } from "./pages/compliance";
import { OnboardingPage } from "./pages/onboarding";
import { SubjectPortalPage } from "./pages/portal";

// The design preview ships its own global stylesheet; lazy-loading keeps it off every other page.
const ConsentOSPreview = lazy(() => import("./pages/phase6-ui/App"));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Authorization failures are answers, not transient errors: never retry 4xx.
      retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 2,
      refetchOnWindowFocus: false,
    },
  },
});

const router = createBrowserRouter([
  { path: "/login", element: <LoginPage /> },
  { path: "/register", element: <RegisterPage /> },
  { path: "/verify-email", element: <VerifyEmailPage /> },
  { path: "/forgot-password", element: <ForgotPasswordPage /> },
  { path: "/reset-password", element: <ResetPasswordPage /> },
  // Public data-subject portal: no staff session; authenticated by invite link + one-time code.
  { path: "/portal", element: <SubjectPortalPage /> },
  {
    path: "/accept-invitation",
    element: (
      <RequireAuth>
        <AcceptInvitationPage />
      </RequireAuth>
    ),
  },
  {
    element: (
      <RequireAuth>
        <AppLayout />
      </RequireAuth>
    ),
    children: [
      { path: "/ui-preview", element: <Suspense fallback={<p className="text-muted">Loading…</p>}><ConsentOSPreview /></Suspense> },
      { path: "/", element: <HomePage /> },
      { path: "/settings/security", element: <SecurityPage /> },
      { path: "/o/:orgId/dashboard", element: <AdminDashboardPage /> },
      { path: "/o/:orgId", element: <OrgOverviewPage /> },
      { path: "/o/:orgId/consent", element: <ConsentCenterPage /> },
      { path: "/o/:orgId/cookies", element: <CookieManagementPage /> },
      { path: "/o/:orgId/privacy", element: <PrivacyRequestsPage /> },
      { path: "/o/:orgId/dsr", element: <DsrPage /> },
      { path: "/o/:orgId/integrations", element: <IntegrationsPage /> },
      { path: "/o/:orgId/developer", element: <DeveloperPortalPage /> },
      { path: "/o/:orgId/compliance", element: <CompliancePage /> },
      { path: "/onboarding", element: <OnboardingPage /> },
      { path: "/o/:orgId/onboarding", element: <OnboardingPage /> },
      { path: "/o/:orgId/members", element: <MembersPage /> },
      { path: "/o/:orgId/roles", element: <RolesPage /> },
      { path: "/o/:orgId/audit", element: <AuditPage /> },
    ],
  },
  { path: "*", element: <Navigate to="/" replace /> },
]);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>,
);

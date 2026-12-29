import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TrustCenterPage } from "./pages/trust-center";
import { TrustPublicPage } from "./pages/trust-public";
import { QrPublicPage } from "./pages/qr-public";
import { ConsentQrPage } from "./pages/consent-qr";
import { ConsultantPage } from "./pages/consultant";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, Navigate, RouterProvider } from "react-router-dom";
import "./index.css";
import "./finetune.css";
import { NotFoundPage } from "./pages/not-found";
import "./theme-switch.css";
import "./theme-modern.css";
import "./theme-terminal.css";
import "./lib/theme";
import "./theme-ledger.css";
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
import { CookieAuditPage } from "./pages/cookie-audit";
import { BannerPage } from "./pages/banner";
import { BannerAnalyticsPage } from "./pages/banner-analytics";
import { CookiePolicyPage } from "./pages/cookie-policy";
import { CookieVendorsPage } from "./pages/cookie-vendors";
import { IabPage } from "./pages/iab";
import { WebsitesPage } from "./pages/websites";
import { PrivacyRequestsPage } from "./pages/privacy";
import { DsrPage } from "./pages/dsr";
import { PrivacyTemplatesPage } from "./pages/privacy-templates";
import { PrivacyRecordPage } from "./pages/privacy-record";
import { VendorQuestionnairePage } from "./pages/vendor-questionnaire";
import { VendorPortalPage } from "./pages/vendor-portal";
import { VendorRiskReportPage } from "./pages/vendor-risk-report";
import { BreachReportPage } from "./pages/breach-report";
import { DataMapReportPage } from "./pages/data-map-report";
import { ConsentProofPage } from "./pages/consent-proof";
import { AuditPage, MembersPage, RolesPage } from "./pages/org";
import { SecurityPage } from "./pages/security";
import { DashboardPage } from "./pages/dashboard";
import { OverviewPage } from "./pages/overview";
import { IntegrationsPage } from "./pages/integrations";
import { DeveloperPortalPage } from "./pages/developer";
import { DocumentsPage } from "./pages/documents";
import { RecordsPage } from "./pages/records";
import { CompliancePosturePage } from "./pages/compliance-posture";
import { ComplianceTasksPage } from "./pages/compliance-tasks";
import { ComplianceReportPage } from "./pages/compliance-report";
import { CompliancePage } from "./pages/compliance";
import { BreachesPage } from "./pages/breaches";
import { BreachDetailPage } from "./pages/breach-detail";
import { BreachAlertsPage } from "./pages/breach-alerts";
import { DataDiscoveryPage } from "./pages/data-discovery";
import { VendorsPage } from "./pages/vendors";
import { VendorProfilePage } from "./pages/vendor-profile";
import { VendorRiskDashboardPage } from "./pages/vendor-dashboard";
import { TrainingPage } from "./pages/training";
import { AuditPackPage } from "./pages/audit-pack";
import { AuditProgrammePage } from "./pages/audit-programme";
import { GrievancesPage } from "./pages/grievances";
import { ReportSchedulesPage } from "./pages/report-schedules";
import { AutomationPage } from "./pages/automation";
import { DpdpReadinessPage } from "./pages/dpdp-readiness";
import { StartHerePage } from "./pages/start";
import { DpdpNoticePage } from "./pages/dpdp-notice";
import { DpdpRetentionPage } from "./pages/dpdp-retention";
import { DpdpGuardiansPage } from "./pages/dpdp-guardians";
import { DpdpConsentManagersPage } from "./pages/dpdp-consent-managers";
import { DpdpScanPage } from "./pages/dpdp-scan";
import { DpdpDutiesPage } from "./pages/dpdp-duties";
import { PricingPage } from "./pages/pricing";
import { DpaPage, PrivacyPolicyPage, TermsPage } from "./pages/legal";
import { PlanPage } from "./pages/plan";
import { InvoicePage } from "./pages/invoice";
import { GuardianPage } from "./pages/guardian";
import { OnboardingPage } from "./pages/onboarding";
import { DataConnectionsPage } from "./pages/data-connections";
import { AccessPage } from "./pages/access";
import { PlatformPage } from "./pages/platform";
import { SubjectPortalPage } from "./pages/portal";
import { PrivacyRequestPage } from "./pages/privacy-request";
import { PersonReportPage } from "./pages/person-report";

// The design preview ships its own global stylesheet; lazy-loading keeps it off every other page.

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
  { path: "/pricing", element: <PricingPage /> },
  { path: "/terms", element: <TermsPage /> },
  { path: "/vendor-questionnaire/:token", element: <VendorQuestionnairePage /> },
  { path: "/vendor-portal/:token", element: <VendorPortalPage /> },
  { path: "/privacy-request/:key", element: <PrivacyRequestPage /> },
  { path: "/trust/:slug", element: <TrustPublicPage /> },
  { path: "/qr/:code", element: <QrPublicPage /> },
  { path: "/privacy-policy", element: <PrivacyPolicyPage /> },
  { path: "/dpa", element: <DpaPage /> },
  { path: "/verify-email", element: <VerifyEmailPage /> },
  { path: "/forgot-password", element: <ForgotPasswordPage /> },
  { path: "/reset-password", element: <ResetPasswordPage /> },
  // Public data-subject portal: no staff session; authenticated by invite link + one-time code.
  { path: "/portal", element: <SubjectPortalPage /> },
  { path: "/guardian", element: <GuardianPage /> },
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
      { path: "/", element: <HomePage /> },
      { path: "/settings/security", element: <SecurityPage /> },
      { path: "/o/:orgId/dashboard", element: <DashboardPage /> },
      { path: "/o/:orgId/dashboard/classic", element: <Navigate to=".." relative="path" replace /> },
      { path: "/o/:orgId", element: <OverviewPage /> },
      { path: "/o/:orgId/overview/classic", element: <Navigate to="../.." relative="path" replace /> },
      { path: "/o/:orgId/consent", element: <ConsentCenterPage /> },
      { path: "/o/:orgId/websites", element: <WebsitesPage /> },
      { path: "/o/:orgId/cookies", element: <CookieManagementPage /> },
      { path: "/o/:orgId/cookie-audit", element: <CookieAuditPage /> },
      { path: "/o/:orgId/banner", element: <BannerPage /> },
      { path: "/o/:orgId/banner-analytics", element: <BannerAnalyticsPage /> },
      { path: "/o/:orgId/cookie-policy", element: <CookiePolicyPage /> },
      { path: "/o/:orgId/cookie-vendors", element: <CookieVendorsPage /> },
      { path: "/o/:orgId/iab", element: <IabPage /> },
      { path: "/o/:orgId/privacy", element: <PrivacyRequestsPage /> },
      { path: "/o/:orgId/dsr", element: <DsrPage /> },
      { path: "/o/:orgId/privacy-templates", element: <PrivacyTemplatesPage /> },
      { path: "/o/:orgId/privacy/grievances", element: <GrievancesPage /> },
      { path: "/o/:orgId/person-report", element: <PersonReportPage /> },
      { path: "/o/:orgId/privacy-record/:requestId", element: <PrivacyRecordPage /> },
      { path: "/o/:orgId/vendor-risk-report", element: <VendorRiskReportPage /> },
      { path: "/o/:orgId/breaches/:breachId/report", element: <BreachReportPage /> },
      { path: "/o/:orgId/data-map-report", element: <DataMapReportPage /> },
      { path: "/o/:orgId/consent-proof", element: <ConsentProofPage /> },
      { path: "/o/:orgId/integrations", element: <IntegrationsPage /> },
      { path: "/o/:orgId/data-connections", element: <DataConnectionsPage /> },
      { path: "/o/:orgId/developer", element: <DeveloperPortalPage /> },
      { path: "/o/:orgId/compliance", element: <RecordsPage /> },
      { path: "/o/:orgId/compliance/classic", element: <Navigate to=".." relative="path" replace /> },
      { path: "/o/:orgId/compliance/posture", element: <CompliancePosturePage /> },
      { path: "/o/:orgId/compliance-tasks", element: <ComplianceTasksPage /> },
      { path: "/o/:orgId/compliance-report", element: <ComplianceReportPage /> },
      { path: "/o/:orgId/compliance/manage", element: <CompliancePage /> },
      { path: "/o/:orgId/breaches", element: <BreachesPage /> },
      { path: "/o/:orgId/breaches/:breachId", element: <BreachDetailPage /> },
      { path: "/o/:orgId/breach-alerts", element: <BreachAlertsPage /> },
      { path: "/o/:orgId/data-discovery", element: <DataDiscoveryPage /> },
      { path: "/o/:orgId/vendors", element: <VendorsPage /> },
      { path: "/o/:orgId/vendors/:id", element: <VendorProfilePage /> },
      { path: "/o/:orgId/vendor-risk", element: <VendorRiskDashboardPage /> },
      { path: "/o/:orgId/training", element: <TrainingPage /> },
      { path: "/o/:orgId/audit-pack", element: <AuditPackPage /> },
      { path: "/o/:orgId/audit-pack/programme", element: <AuditProgrammePage /> },
      { path: "/o/:orgId/audit-pack/schedules", element: <ReportSchedulesPage /> },
      { path: "/o/:orgId/automation", element: <AutomationPage /> },
      { path: "/o/:orgId/start", element: <StartHerePage /> },
      { path: "/o/:orgId/dpdp", element: <DpdpReadinessPage /> },
      { path: "/o/:orgId/dpdp/notice", element: <DpdpNoticePage /> },
      { path: "/o/:orgId/dpdp/retention", element: <DpdpRetentionPage /> },
      { path: "/o/:orgId/dpdp/guardians", element: <DpdpGuardiansPage /> },
      { path: "/o/:orgId/dpdp/consent-managers", element: <DpdpConsentManagersPage /> },
      { path: "/o/:orgId/dpdp/scan", element: <DpdpScanPage /> },
      { path: "/o/:orgId/dpdp/duties", element: <DpdpDutiesPage /> },
      { path: "/o/:orgId/plan", element: <PlanPage /> },
      { path: "/o/:orgId/invoices/:id", element: <InvoicePage /> },
      { path: "/onboarding", element: <OnboardingPage /> },
      { path: "/o/:orgId/onboarding", element: <OnboardingPage /> },
      { path: "/o/:orgId/members", element: <MembersPage /> },
      { path: "/o/:orgId/roles", element: <RolesPage /> },
      { path: "/o/:orgId/access", element: <AccessPage /> },
      { path: "/platform", element: <PlatformPage /> },
      { path: "/consultant", element: <ConsultantPage /> },
      { path: "/o/:orgId/documents", element: <DocumentsPage /> },
      { path: "/o/:orgId/trust-center", element: <TrustCenterPage /> },
      { path: "/o/:orgId/consent-qr", element: <ConsentQrPage /> },
      { path: "/o/:orgId/audit", element: <AuditPage /> },
      { path: "/o/:orgId/*", element: <NotFoundPage /> },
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

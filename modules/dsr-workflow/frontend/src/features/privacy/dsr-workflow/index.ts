/**
 * Privacy Operations › DSR workflow (frontend).
 *
 *   import './features/privacy/dsr-workflow/dsr-workflow.css';
 *   import { configureDsrApi, DsrUserProvider, DsrOverviewDashboard, DsrWorkspace } from './features/privacy/dsr-workflow';
 *
 *   configureDsrApi({ request: (path, init) => apiClient.fetch(`/api/privacy${path}`, init) }); // existing JWT client
 *
 *   <DsrUserProvider user={{ id: me.id, permissions: new Set(me.permissions), displayName: lookupUserName }}>
 *     <Route path="/privacy/workflow" element={<DsrOverviewDashboard onOpen={(id) => navigate(`/privacy/requests/${id}`)} />} />
 *     // inside the EXISTING request detail page:
 *     <DsrWorkspace requestId={request.id} />
 *   </DsrUserProvider>
 */
export { configureDsrApi, dsrApi, DsrApiError } from './api/client';
export type * from './api/types';
export { DsrUserProvider, useDsrUser, P as DsrPermissions } from './hooks/useDsr';
export { DsrOverviewDashboard } from './components/DsrOverviewDashboard';
export { DsrWorkspace } from './components/DsrWorkspace';
export { SlaBadge } from './components/ui';

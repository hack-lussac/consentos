import type { Db, TenantTx } from '../../../../../../../../apps/api/src/database/index.js';
import type { Actor, DsrRequestType } from '../domain/types.js';
import type { EvidenceStorage } from './storage.js';

export type Tx = TenantTx;

export interface DsrRequestSummary {
  id: string;
  organizationId: string;
  type: DsrRequestType;
  receivedAt: Date;
  jurisdiction?: string | null;
}
export type DeliveryResult = 'SENT' | 'FAILED' | 'NOT_CONFIGURED';
export interface SubjectNotifier {
  send(params: { organizationId: string; requestId: string; kind: string; body: string }): Promise<DeliveryResult>;
}
export interface StaffNotifier {
  notify(params: { organizationId: string; userIds: string[]; event: string; requestId: string }): Promise<void>;
}

/** ConsentOS-owned dependencies; no second PrismaClient or RBAC system is created. */
export interface DsrRequestContext {
  auth?: { userId: string };
  org?: { orgId: string; permissions: ReadonlySet<string> };
}

export interface DsrIntegration {
  prisma: Db;
  resolveActor(req: DsrRequestContext): Actor | null;
  getRequest(tx: Tx, organizationId: string, requestId: string): Promise<DsrRequestSummary | null>;
  isIdentityVerified(tx: Tx, organizationId: string, requestId: string): Promise<boolean>;
  getUserPermissions(tx: Tx, organizationId: string, userId: string): Promise<ReadonlySet<string> | null>;
  listActiveOrganizationIds(): Promise<string[]>;
  subjectNotifier: SubjectNotifier;
  staffNotifier: StaffNotifier;
  storage: EvidenceStorage;
}

export const unconfiguredSubjectNotifier: SubjectNotifier = {
  async send() { return 'NOT_CONFIGURED'; },
};
export const noopStaffNotifier: StaffNotifier = {
  async notify() { /* connect to the ConsentOS notification/outbox module before enabling reminders */ },
};

let integration: DsrIntegration | null = null;
export function configureDsrWorkflow(i: DsrIntegration) { integration = i; }
export function getIntegration(): DsrIntegration {
  if (!integration) throw new Error('DSR workflow not configured: call configureDsrWorkflow() at startup');
  return integration;
}

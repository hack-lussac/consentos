import type { Db, TenantTx } from '../../../../database/index.js';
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

/**
 * Delivery to the data subject at the address recorded on the privacy request.
 * Implementations are ALWAYS invoked after the database transaction has committed.
 */
export interface SubjectNotifier {
  send(params: { organizationId: string; requestId: string; kind: string; body: string }): Promise<DeliveryResult>;
  /** Portal invitation link (token travels in the URL fragment). */
  sendPortalInvite(params: { organizationId: string; requestId: string; link: string; expiresAt: Date }): Promise<DeliveryResult>;
  /** One-time sign-in code for the subject portal. */
  sendPortalCode(params: { organizationId: string; requestId: string; code: string; expiresAt: Date }): Promise<DeliveryResult>;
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
  /** Staff to notify for a request: open-task assignees, the request assignee, else dsr:manage holders. */
  listRequestStakeholders(tx: Tx, organizationId: string, requestId: string): Promise<string[]>;
  /** Organization ids with open DSR work, via the reviewed SECURITY DEFINER path. */
  listActiveOrganizationIds(now?: Date): Promise<string[]>;
  subjectNotifier: SubjectNotifier;
  staffNotifier: StaffNotifier;
  storage: EvidenceStorage;
  /** Public web app base URL used for subject-portal links. */
  publicWebUrl?: string;
  /** Receives errors from best-effort side effects; must not log request contents. */
  reportError?(err: unknown, ctx: Record<string, string>): void;
}

export const unconfiguredSubjectNotifier: SubjectNotifier = {
  async send() { return 'NOT_CONFIGURED'; },
  async sendPortalInvite() { return 'NOT_CONFIGURED'; },
  async sendPortalCode() { return 'NOT_CONFIGURED'; },
};
export const noopStaffNotifier: StaffNotifier = {
  async notify() { /* intentionally empty: used only when no email transport is wired (tests) */ },
};

let integration: DsrIntegration | null = null;
export function configureDsrWorkflow(i: DsrIntegration) { integration = i; }
export function getIntegration(): DsrIntegration {
  if (!integration) throw new Error('DSR workflow not configured: call configureDsrWorkflow() at startup');
  return integration;
}

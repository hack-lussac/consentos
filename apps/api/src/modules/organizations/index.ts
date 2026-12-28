// Public API of the organizations module (organizations, members, invitations, roles).
import type { RequestHandler, Router } from "express";
import type { Logger } from "pino";
import type { Db } from "../../database/index.js";
import type { EmailSender } from "../notifications/index.js";
import type { PermissionResolver } from "../permissions/index.js";
import type { AuditService } from "../audit/index.js";
import { organizationsRouter } from "./organizations.routes.js";
import { OrganizationsService } from "./organizations.service.js";

export { OrganizationsService } from "./organizations.service.js";
export { organizationsOperations } from "./openapi.js";
export { ConsultantService } from "./consultant.service.js";
export { consultantRouter } from "./consultant.routes.js";

export function createOrganizationsModule(d: {
  db: Db;
  logger: Logger;
  email: EmailSender;
  resolver: PermissionResolver;
  authenticate: RequestHandler;
  publicWebUrl: string;
  audit: AuditService;
  now?: () => Date;
}): { router: Router; service: OrganizationsService } {
  const service = new OrganizationsService(d.db, d.email, d.logger, d.publicWebUrl, d.audit, d.now);
  return { router: organizationsRouter({ svc: service, authenticate: d.authenticate, resolver: d.resolver }), service };
}

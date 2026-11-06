import { Router, type RequestHandler } from "express";
import { createInvitationSchema, createOrganizationSchema, updateOrganizationSchema } from "@consentos/validation";
import { validate } from "../../middleware/validate.js";
import { truncateIp } from "../auth/index.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import type { OrganizationsService } from "./organizations.service.js";
import {
  invitationAcceptBody,
  invitationParams,
  memberParams,
  memberUpdateBody,
  roleCreateBody,
  roleParams,
  roleUpdateBody,
} from "./schemas.js";

export function organizationsRouter(deps: {
  svc: OrganizationsService;
  authenticate: RequestHandler;
  resolver: PermissionResolver;
}): Router {
  const { svc } = deps;
  const r = Router();
  // Scoped to this module's paths so unrelated unknown URLs still return 404, not 401.
  r.use(["/organizations", "/invitations"], deps.authenticate);
  const inOrg = orgContext(deps.resolver);
  const actor = (req: Parameters<RequestHandler>[0]) => ({
    userId: req.auth!.userId,
    requestId: req.requestId,
    ip: truncateIp(req.ip),
  });

  r.post("/organizations", validate({ body: createOrganizationSchema }), async (req, res) => {
    res.status(201).json(await svc.create(actor(req), req.body));
  });
  r.get("/organizations", async (req, res) => {
    res.json({ data: await svc.listMine(actor(req)) });
  });
  r.post("/invitations/accept", validate({ body: invitationAcceptBody }), async (req, res) => {
    res.json({ organization: await svc.acceptInvitation(actor(req), req.body.token) });
  });

  // Org-scoped. Order: membership (404) -> permission (403) -> input validation (400).
  const guard = (permission: Parameters<typeof requirePermission>[0]) => [inOrg, requirePermission(permission)];

  r.get("/organizations/:orgId", ...guard("organization:read"), async (req, res) => {
    res.json(await svc.get(req.org!, actor(req)));
  });
  r.patch(
    "/organizations/:orgId",
    ...guard("organization:update"),
    validate({ body: updateOrganizationSchema }),
    async (req, res) => {
      res.json(await svc.update(req.org!, actor(req), req.body));
    },
  );
  r.get("/organizations/:orgId/members", ...guard("member:read"), async (req, res) => {
    res.json({ data: await svc.listMembers(req.org!, actor(req)) });
  });
  r.patch(
    "/organizations/:orgId/members/:userId",
    ...guard("member:update"),
    validate({ params: memberParams, body: memberUpdateBody }),
    async (req, res) => {
      await svc.updateMember(req.org!, actor(req), req.params.userId as string, req.body);
      res.status(204).end();
    },
  );
  // Leaving needs no permission; removing others requires member:remove.
  r.delete(
    "/organizations/:orgId/members/:userId",
    inOrg,
    (req, res, next) =>
      req.params.userId === req.auth!.userId ? next() : requirePermission("member:remove")(req, res, next),
    validate({ params: memberParams }),
    async (req, res) => {
      await svc.removeMember(req.org!, actor(req), req.params.userId as string);
      res.status(204).end();
    },
  );
  r.post(
    "/organizations/:orgId/invitations",
    ...guard("member:invite"),
    validate({ body: createInvitationSchema }),
    async (req, res) => {
      res.status(201).json(await svc.invite(req.org!, actor(req), req.body));
    },
  );
  r.get("/organizations/:orgId/invitations", ...guard("member:read"), async (req, res) => {
    res.json({ data: await svc.listInvitations(req.org!, actor(req)) });
  });
  r.delete(
    "/organizations/:orgId/invitations/:invitationId",
    ...guard("member:invite"),
    validate({ params: invitationParams }),
    async (req, res) => {
      await svc.revokeInvitation(req.org!, actor(req), req.params.invitationId as string);
      res.status(204).end();
    },
  );
  r.get("/organizations/:orgId/roles", ...guard("role:read"), async (req, res) => {
    res.json({ data: await svc.listRoles(req.org!, actor(req)) });
  });
  r.post(
    "/organizations/:orgId/roles",
    ...guard("role:manage"),
    validate({ body: roleCreateBody }),
    async (req, res) => {
      res.status(201).json(await svc.createRole(req.org!, actor(req), req.body));
    },
  );
  r.patch(
    "/organizations/:orgId/roles/:roleKey",
    ...guard("role:manage"),
    validate({ params: roleParams, body: roleUpdateBody }),
    async (req, res) => {
      await svc.updateRole(req.org!, actor(req), req.params.roleKey as string, req.body);
      res.status(204).end();
    },
  );
  r.delete(
    "/organizations/:orgId/roles/:roleKey",
    ...guard("role:manage"),
    validate({ params: roleParams }),
    async (req, res) => {
      await svc.deleteRole(req.org!, actor(req), req.params.roleKey as string);
      res.status(204).end();
    },
  );
  return r;
}

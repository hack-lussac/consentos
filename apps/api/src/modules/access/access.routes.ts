import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { AppError, ForbiddenError, NotFoundError } from "../../common/errors.js";
import { validate } from "../../middleware/validate.js";
import { truncateIp } from "../auth/index.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import type { AccessService, Tenant } from "./access.service.js";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Express's official augmentation point
  namespace Express {
    interface Request {
      /** Set when the request came from a customer's own verified domain. */
      tenant?: Tenant;
    }
  }
}

/** The hostname the browser is on: Origin (sent on every POST/PATCH/DELETE), else the forwarded Host. */
export function requestHost(req: Request): string | null {
  const origin = req.get("origin");
  if (origin) {
    try { return new URL(origin).hostname; } catch { return null; }
  }
  const fwd = req.get("x-forwarded-host")?.split(",")[0]?.trim();
  return fwd || null;
}

/**
 * On a customer's own domain only that organization exists: sign-in is limited to its members, other
 * organizations answer 404, the organization list shows only this one, and new organizations cannot be created.
 */
export function tenantGate(svc: AccessService): RequestHandler {
  return async (req, res, next) => {
    try {
      const tenant = await svc.tenantForHost(requestHost(req));
      if (!tenant) return next();
      req.tenant = tenant;
      if (req.method === "POST" && req.path === "/auth/login") {
        const email = (req.body as { email?: unknown } | undefined)?.email;
        if (typeof email === "string" && !(await svc.allowsLogin(tenant.host, email.trim()))) {
          return next(new AppError(403, "not_member_of_tenant", `Sign in with an account that belongs to ${tenant.name}.`));
        }
      }
      if (req.method === "POST" && req.path === "/organizations") {
        return next(new ForbiddenError(`New organizations cannot be created on ${tenant.host}.`));
      }
      const m = /^\/organizations\/([^/]+)/.exec(req.path);
      if (m && m[1] !== tenant.id) return next(new NotFoundError());
      if (req.method === "GET" && req.path === "/organizations") {
        const json = res.json.bind(res);
        res.json = (body: unknown) => {
          const b = body as { data?: { id: string }[] };
          if (b && Array.isArray(b.data)) return json({ ...b, data: b.data.filter((o) => o.id === tenant.id) });
          return json(body);
        };
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

const params = z.object({ orgId: z.string().uuid() });
const domainParams = z.object({ orgId: z.string().uuid(), domainId: z.string().uuid() });

export function accessRouter(d: { svc: AccessService; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const { svc } = d;
  const actor = (req: Request) => ({ userId: req.auth!.userId, requestId: req.requestId, ip: truncateIp(req.ip) });
  const guard = (p: Parameters<typeof requirePermission>[0]) => [d.authenticate, orgContext(d.resolver), requirePermission(p)];
  const b = "/organizations/:orgId/access";

  // Public: lets the sign-in page on a customer domain show the organization's name.
  r.get("/tenant", validate({ query: z.object({ host: z.string().max(253).optional() }) }), async (req, res) => {
    const q = res.locals.query as { host?: string };
    const t = await svc.tenantForHost(q.host ?? requestHost(req));
    res.set("Cache-Control", "no-store");
    res.json({ organization: t ? { id: t.id, name: t.name, host: t.host } : null });
  });

  r.get(b, ...guard("organization:read"), validate({ params }), async (req, res) => {
    res.json(await svc.get(req.org!, actor(req)));
  });
  r.put(
    `${b}/email-domains`,
    ...guard("organization:update"),
    validate({ params, body: z.strictObject({ domains: z.array(z.string().max(253)).max(20) }) }),
    async (req, res) => {
      res.json(await svc.setEmailDomains(req.org!, actor(req), req.body.domains));
    },
  );
  r.post(
    `${b}/custom-domains`,
    ...guard("organization:update"),
    validate({ params, body: z.strictObject({ hostname: z.string().min(4).max(253) }) }),
    async (req, res) => {
      res.status(201).json(await svc.addCustomDomain(req.org!, actor(req), req.body.hostname));
    },
  );
  r.put(`${b}/require-mfa`, ...guard("organization:update"), validate({ params, body: z.strictObject({ required: z.boolean() }) }), async (req, res) => {
    res.json(await svc.setRequireMfa(req.org!, actor(req), req.body.required));
  });
  r.post(`${b}/custom-domains/:domainId/verify`, ...guard("organization:update"), validate({ params: domainParams }), async (req, res) => {
    res.json(await svc.verifyCustomDomain(req.org!, actor(req), req.params.domainId as string));
  });
  r.delete(`${b}/custom-domains/:domainId`, ...guard("organization:update"), validate({ params: domainParams }), async (req, res) => {
    res.json(await svc.removeCustomDomain(req.org!, actor(req), req.params.domainId as string));
  });
  return r;
}

import express, { Router, type NextFunction, type Request, type Response } from "express";
import { AppError } from "../../common/errors.js";
import { SCIM_LIST, ScimError, scimErrorBody } from "./scim.js";
import type { ScimCaller, ScimService } from "./scim.service.js";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Express's official augmentation point
  namespace Express { interface Request { scim?: ScimCaller } }
}

const TYPE = "application/scim+json";
const P = "/scim/v2";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** SCIM 2.0 user sync. Authenticated only by a bearer token that belongs to one organization; cookies are never read. */
export function scimRouter(svc: ScimService, base: string): Router {
  const r = Router();
  r.use(P, express.json({ type: [TYPE, "application/json"], limit: "256kb" }));
  r.use(P, (_req, res, next) => { res.set({ "Content-Type": `${TYPE}; charset=utf-8`, "Cache-Control": "no-store" }); next(); });
  r.use(P, async (req, _res, next) => {
    try {
      const m = /^Bearer\s+(\S+)$/i.exec(req.get("authorization") ?? "");
      const caller = m ? await svc.authenticate(m[1]!) : null;
      if (!caller) throw new ScimError(401, "Sign in with a valid SCIM token.");
      req.scim = caller;
      next();
    } catch (e) { next(e); }
  });
  const h = (fn: (req: Request, res: Response, c: ScimCaller) => Promise<void>) => (req: Request, res: Response, next: NextFunction) => { fn(req, res, req.scim!).catch(next); };
  const id = (req: Request) => { const v = String(req.params.id); if (!UUID.test(v)) throw new ScimError(404, "User not found."); return v; };

  r.get(P + "/ServiceProviderConfig", (_req, res) => {
    res.json({
      schemas: ["urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig"],
      patch: { supported: true }, bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 }, filter: { supported: true, maxResults: 100 },
      changePassword: { supported: false }, sort: { supported: false }, etag: { supported: false },
      authenticationSchemes: [{ type: "oauthbearertoken", name: "Bearer token", description: "A token created in ANTIMORA under Organization access." }],
    });
  });
  r.get(P + "/ResourceTypes", (_req, res) => {
    res.json({ schemas: [SCIM_LIST], totalResults: 1, Resources: [{ schemas: ["urn:ietf:params:scim:schemas:core:2.0:ResourceType"], id: "User", name: "User", endpoint: "/Users", schema: "urn:ietf:params:scim:schemas:core:2.0:User" }] });
  });
  r.get(P + "/Schemas", (_req, res) => { res.json({ schemas: [SCIM_LIST], totalResults: 0, Resources: [] }); });

  r.get(P + "/Users", h(async (req, res, c) => { res.json(await svc.list(c, req.query as Record<string, unknown>)); }));
  r.post(P + "/Users", h(async (req, res, c) => { const u = await svc.create(c, req.body); res.status(201).set("Location", `${base}/Users/${u.id}`).json(u); }));
  r.get(P + "/Users/:id", h(async (req, res, c) => { res.json(await svc.get(c, id(req))); }));
  r.put(P + "/Users/:id", h(async (req, res, c) => { res.json(await svc.replace(c, id(req), req.body)); }));
  r.patch(P + "/Users/:id", h(async (req, res, c) => { res.json(await svc.patch(c, id(req), req.body)); }));
  r.delete(P + "/Users/:id", h(async (req, res, c) => { await svc.remove(c, id(req)); res.status(204).end(); }));

  r.use(P, (_req, _res, next) => next(new ScimError(404, "Not found.")));
  r.use(P, (err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof ScimError) return void res.status(err.status).json(scimErrorBody(err.status, err.message, err.scimType));
    if (err instanceof AppError && err.status < 500) return void res.status(err.status).json(scimErrorBody(err.status, err.publicMessage));
    if (err instanceof SyntaxError) return void res.status(400).json(scimErrorBody(400, "The request body is not valid JSON.", "invalidSyntax"));
    next(err);
  });
  return r;
}

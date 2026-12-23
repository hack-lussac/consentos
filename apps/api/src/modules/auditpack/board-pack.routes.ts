import { Router, type Request, type RequestHandler } from "express";
import { z } from "zod";
import { validate } from "../../middleware/validate.js";
import { truncateIp } from "../auth/index.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import type { Actor } from "./auditpack.service.js";
import { boardPackPdf } from "./board-pack.js";
import type { BoardPackService } from "./board-pack.service.js";

const orgParams = z.object({ orgId: z.string().uuid() });
const query = z.object({ period: z.enum(["3m", "6m", "12m"]).optional() });

/** GET /organizations/:orgId/audit-pack/board.pdf?period=3m|6m|12m: the board pack as a PDF (needs compliance:read). Built when asked, never stored. */
export function boardPackRouter(d: { service: BoardPackService; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const actor = (req: Request): Actor => ({ userId: req.auth!.userId, requestId: req.requestId, ip: truncateIp(req.ip) });
  r.get("/organizations/:orgId/audit-pack/board.pdf", d.authenticate, orgContext(d.resolver), requirePermission("compliance:read"), validate({ params: orgParams, query }), async (req, res, next) => {
    try {
      const data = await d.service.data(req.org!, actor(req), (req.query as { period?: "3m" | "6m" | "12m" }).period ?? "12m");
      const name = data.pack.organization.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "organization";
      res.status(200).set({ "content-type": "application/pdf", "content-disposition": `attachment; filename="board-pack-${name}-${data.pack.generatedAt.slice(0, 10)}.pdf"`, "x-content-type-options": "nosniff", "cache-control": "no-store" }).send(boardPackPdf(data));
    } catch (e) { next(e); }
  });
  return r;
}

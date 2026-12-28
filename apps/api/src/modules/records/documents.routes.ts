import { Router, type Request, type RequestHandler } from "express";
import multer from "multer";
import { z } from "zod";
import { BadRequestError } from "../../common/errors.js";
import { validate } from "../../middleware/validate.js";
import { truncateIp } from "../auth/index.js";
import { orgContext, requirePermission, type PermissionResolver } from "../permissions/index.js";
import { DOC_CATEGORIES, DOC_LINKS, MAX_DOC_BYTES, type DocumentService } from "./documents.service.js";

/** Text with a NUL character cannot be stored; refuse it as a bad request instead of failing in the database. */
const text = () => z.string().refine((v) => !v.includes("\0"), "Text contains an invalid character.");
const orgP = z.object({ orgId: z.string().uuid() });
const idP = orgP.extend({ id: z.string().uuid() });
const verP = idP.extend({ version: z.coerce.number().int().min(1) });
const listQ = z.object({
  category: z.enum(DOC_CATEGORIES).optional(), state: z.enum(["none", "valid", "expiring", "expired"]).optional(),
  linkType: z.enum(["privacy_request", "vendor"]).optional(), linkId: z.string().uuid().optional(),
  search: text().trim().max(100).optional(), archived: z.enum(["true", "false"]).optional(),
});
const date = z.preprocess((v) => (v === "" || v === undefined ? null : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable());
const fields = z.object({
  title: text().trim().min(2).max(160), category: z.enum(DOC_CATEGORIES).default("other"), description: text().trim().max(1000).default(""),
  expiresOn: date.default(null), remindDays: z.coerce.number().int().min(1).max(365).default(30),
  linkType: z.enum(DOC_LINKS).default("none"), linkId: z.preprocess((v) => (v === "" ? null : v), z.string().uuid().nullable().default(null)),
});
const versionFields = z.object({ changeNote: text().trim().max(500).default(""), expiresOn: z.preprocess((v) => (v === undefined ? undefined : v === "" ? null : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional()) });
const patch = z.strictObject({
  title: text().trim().min(2).max(160).optional(), category: z.enum(DOC_CATEGORIES).optional(), description: text().trim().max(1000).optional(),
  expiresOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), remindDays: z.number().int().min(1).max(365).optional(),
  linkType: z.enum(DOC_LINKS).optional(), linkId: z.string().uuid().nullable().optional(), archived: z.boolean().optional(),
});

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_DOC_BYTES, files: 1, fields: 12 } });
const oneFile: RequestHandler = (req, res, next) => upload.single("file")(req, res, (err?: unknown) =>
  next(err ? new BadRequestError(err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE" ? "Files can be at most 10 MB." : "Upload one file in the field named \"file\".") : undefined));

/** Company document library: upload, replace (new version), expiry dates, links to privacy requests and vendors. */
export function documentsRouter(d: { svc: DocumentService; authenticate: RequestHandler; resolver: PermissionResolver }): Router {
  const r = Router();
  const { svc } = d;
  const actor = (req: Request) => ({ userId: req.auth!.userId, requestId: req.requestId, ip: truncateIp(req.ip) });
  const guard = (p: Parameters<typeof requirePermission>[0]) => [d.authenticate, orgContext(d.resolver), requirePermission(p)];
  const b = "/organizations/:orgId/documents";
  const file = (req: Request) => { if (!req.file) throw new BadRequestError("Attach a file."); return { name: req.file.originalname, type: req.file.mimetype, data: req.file.buffer }; };
  const bad = (e: z.ZodError) => new BadRequestError(e.issues[0]?.message ?? "Check the details and try again.");

  r.get(b, ...guard("compliance:read"), validate({ params: orgP, query: listQ }), async (req, res) => {
    const q = (res.locals.query ?? req.query) as z.infer<typeof listQ>;
    res.json(await svc.list(req.org!, actor(req), { ...q, archived: q.archived === "true" }));
  });
  r.post(b, ...guard("compliance:manage"), validate({ params: orgP }), oneFile, async (req, res) => {
    const f = fields.safeParse(req.body ?? {}); if (!f.success) throw bad(f.error);
    res.status(201).json(await svc.create(req.org!, actor(req), f.data, file(req)));
  });
  r.get(`${b}/:id`, ...guard("compliance:read"), validate({ params: idP }), async (req, res) => { res.json(await svc.get(req.org!, actor(req), req.params.id as string)); });
  r.patch(`${b}/:id`, ...guard("compliance:manage"), validate({ params: idP, body: patch }), async (req, res) => { res.json(await svc.update(req.org!, actor(req), req.params.id as string, req.body)); });
  r.post(`${b}/:id/versions`, ...guard("compliance:manage"), validate({ params: idP }), oneFile, async (req, res) => {
    const f = versionFields.safeParse(req.body ?? {}); if (!f.success) throw bad(f.error);
    res.status(201).json(await svc.addVersion(req.org!, actor(req), req.params.id as string, file(req), f.data.changeNote, f.data.expiresOn));
  });
  const send = async (req: Request, res: import("express").Response, version?: number) => {
    const f = await svc.download(req.org!, actor(req), req.params.id as string, version);
    res.set({ "Content-Type": "application/octet-stream", "Content-Disposition": `attachment; filename="${f.fileName.replace(/[^A-Za-z0-9._ -]/g, "_")}"`, "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" }).send(f.content);
  };
  r.get(`${b}/:id/download`, ...guard("compliance:read"), validate({ params: idP }), async (req, res) => { await send(req, res); });
  r.get(`${b}/:id/versions/:version/download`, ...guard("compliance:read"), validate({ params: verP }), async (req, res) => { await send(req, res, Number(req.params.version)); });
  return r;
}

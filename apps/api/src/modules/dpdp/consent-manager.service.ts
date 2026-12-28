import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { cmHealth } from "./consent-manager-health.js";
import { AppError, BadRequestError, ConflictError, NotFoundError, RateLimitedError, UnauthorizedError } from "../../common/errors.js";
import { withTenant, type Db, type TenantTx } from "../../database/index.js";
import { uuidv7 } from "../../utils/uuid.js";
import type { AuditService } from "../audit/index.js";
import type { ConsentService } from "../consent/index.js";
import type { DpdpProtector } from "./dpdp.crypto.js";
import { DpdpBase, type Actor } from "./dpdp.service.js";

/**
 * Consent Managers (DPDP Act s.2(g), s.6(7)-(9); DPDP Rules, Rule 4 and the First Schedule).
 *
 * A person may give, review and withdraw consent through a Consent Manager registered with the Data Protection
 * Board. The Act and Rules leave the technical interface open (MeitY's consent-management BRD is guidance, not a
 * standard), so ANTIMORA offers one plain, signed HTTPS interface per connection:
 *
 *   IN   POST /public/v1/consent-managers/<id>/events   the Consent Manager reports a consent decision
 *   IN   GET  /public/v1/consent-managers/<id>/status?kind=user&ref=<id you share>   current consent of a person it manages
 *   OUT  POST <callback URL>                              ANTIMORA reports changes the person made directly with you
 *
 * Every request in either direction carries
 *   X-Consentos-Timestamp: <unix seconds>
 *   X-Consentos-Signature: v1=<hex HMAC-SHA256(secret, "<timestamp>.<body>")>    (body = "GET <path?query>" for the status call)
 * with the secret shown once when the connection is made. Events are idempotent on their id.
 * Decisions land in the website's hash-chained consent log with method "consent_manager", like any other consent.
 */

export const CM_SKEW_SECONDS = 300;
export const CM_MAX_ATTEMPTS = 8;
const SIG_RE = /^v1=([0-9a-f]{64})$/;

export function cmSign(secret: string, timestamp: string, body: string): string {
  return `v1=${createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`;
}

/** Constant-time signature check with a ±5 minute clock window. */
export function cmVerify(secret: string, timestamp: string | undefined, signature: string | undefined, body: string, nowMs = Date.now()): boolean {
  if (!timestamp || !/^\d{9,11}$/.test(timestamp) || !signature) return false;
  if (Math.abs(nowMs / 1000 - Number(timestamp)) > CM_SKEW_SECONDS) return false;
  const want = Buffer.from(cmSign(secret, timestamp, body).slice(3), "hex");
  for (const part of signature.split(",").map((s) => s.trim())) {
    const m = SIG_RE.exec(part);
    if (m && timingSafeEqual(Buffer.from(m[1]!, "hex"), want)) return true;
  }
  return false;
}

/** Back-off for deliveries to a Consent Manager: 1, 2, 4 … minutes, at most 6 hours. */
export function cmRetryAt(attempts: number, now = new Date()): Date {
  return new Date(now.getTime() + Math.min(2 ** Math.max(attempts - 1, 0), 360) * 60_000);
}

export const cmEventSchema = z.strictObject({
  id: z.string().trim().min(1).max(120),
  type: z.enum(["consent.granted", "consent.updated", "consent.withdrawn"]),
  artefactId: z.string().trim().min(1).max(120).optional(),
  occurredAt: z.string().datetime({ offset: true }).optional(),
  principal: z.strictObject({ kind: z.enum(["user", "visitor"]).default("user"), ref: z.string().trim().min(1).max(200) }),
  purposes: z.array(z.strictObject({ id: z.string().trim().min(1).max(64), status: z.enum(["granted", "denied", "withdrawn"]) })).max(50).default([]),
});
export type CmEvent = z.infer<typeof cmEventSchema>;

const ACTION = { granted: "grant", denied: "deny", withdrawn: "withdraw" } as const;
const STATUS_OUT = { grant: "granted", deny: "denied", withdraw: "withdrawn" } as const;

/** Turns a Consent Manager event into decisions on your purpose keys. Pure, for tests. */
export function cmDecisions(e: CmEvent, map: Record<string, string>): { purpose: string; action: "grant" | "deny" | "withdraw" }[] {
  const out = e.purposes.map((p) => ({ purpose: map[p.id] ?? p.id, action: e.type === "consent.withdrawn" ? "withdraw" as const : ACTION[p.status] }));
  const seen = new Set<string>();
  for (const d of out) {
    if (seen.has(d.purpose)) throw new BadRequestError(`Purpose "${d.purpose}" appears twice.`);
    seen.add(d.purpose);
  }
  return out;
}

type ManagerRow = {
  id: string; website_id: string; website_name: string; name: string; registration_no: string; callback_url: string | null;
  purpose_map: Record<string, string>; secret_sealed: string; status: "ACTIVE" | "PAUSED"; out_cursor: bigint;
  received_count: number; last_event_at: Date | null; created_at: Date;
};
type EventRow = {
  id: string; manager_id: string; direction: "IN" | "OUT"; external_id: string; type: string; artefact_id: string | null; purposes: unknown;
  status: string; error: string | null; attempts: number; created_at: Date; payload: Record<string, unknown> | null; data_subject_id: string | null;
};
export interface ManagerInput { name: string; registrationNo: string; websiteId: string; callbackUrl: string | null; purposeMap: Record<string, string>; status?: "ACTIVE" | "PAUSED" }
export type SendFn = (i: { url: string; secret: string; eventId: string; eventType: string; payload: unknown }) => Promise<{ status: number; response: string }>;

const view = (m: ManagerRow, extra: Record<string, unknown> = {}) => ({
  id: m.id, name: m.name, registrationNo: m.registration_no, websiteId: m.website_id, websiteName: m.website_name, callbackUrl: m.callback_url,
  purposeMap: m.purpose_map, status: m.status, receivedCount: m.received_count, lastEventAt: m.last_event_at, createdAt: m.created_at, ...extra,
});
const eventView = (e: EventRow) => ({
  id: e.id, direction: e.direction, externalId: e.external_id, type: e.type, artefactId: e.artefact_id, purposes: e.purposes,
  status: e.status, error: e.error, attempts: e.attempts, createdAt: e.created_at,
});

function checkCallback(url: string | null): string | null {
  if (!url?.trim()) return null;
  let u: URL;
  try { u = new URL(url.trim()); } catch { throw new BadRequestError("The callback address is not a valid URL."); }
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) throw new BadRequestError("The callback address must use https on the standard port, without a user name or password.");
  return u.toString();
}

export class ConsentManagerService extends DpdpBase {
  private readonly lastPing = new Map<string, number>();
  constructor(db: Db, audit: AuditService, private readonly consent: ConsentService | null, private readonly protect: DpdpProtector,
    private readonly send: SendFn, private readonly now: () => Date = () => new Date()) {
    super(db, audit);
  }

  private async managers(tx: TenantTx, orgId: string, id?: string): Promise<ManagerRow[]> {
    return id
      ? tx.$queryRaw<ManagerRow[]>`SELECT m.*, w.name AS website_name FROM dpdp_consent_managers m JOIN websites w ON w.id = m.website_id
          WHERE m.organization_id = ${orgId}::uuid AND m.id = ${id}::uuid`
      : tx.$queryRaw<ManagerRow[]>`SELECT m.*, w.name AS website_name FROM dpdp_consent_managers m JOIN websites w ON w.id = m.website_id
          WHERE m.organization_id = ${orgId}::uuid ORDER BY m.created_at`;
  }
  private async one(tx: TenantTx, orgId: string, id: string): Promise<ManagerRow> {
    const [m] = await this.managers(tx, orgId, id);
    if (!m) throw new NotFoundError("This Consent Manager connection was not found.");
    return m;
  }
  private async checkInput(tx: TenantTx, orgId: string, i: ManagerInput) {
    const [w] = await tx.$queryRaw<{ status: string }[]>`SELECT status FROM websites WHERE organization_id = ${orgId}::uuid AND id = ${i.websiteId}::uuid`;
    if (!w) throw new BadRequestError("Choose one of your websites.");
    const keys = [...new Set(Object.values(i.purposeMap))];
    if (keys.length) {
      const known = await tx.$queryRaw<{ key: string }[]>`SELECT key FROM consent_purposes WHERE organization_id = ${orgId}::uuid AND key = ANY(${keys}::text[]) AND status = 'active'`;
      const missing = keys.filter((k) => !known.some((x) => x.key === k));
      if (missing.length) throw new BadRequestError(`Unknown or archived purpose: ${missing.join(", ")}.`);
    }
    return checkCallback(i.callbackUrl);
  }

  // ------------------------------------------------------------------------------------------ staff
  async list(orgId: string, actor: Actor) {
    return this.tx(orgId, actor, async (tx) => {
      const ms = await this.managers(tx, orgId);
      const stats = await tx.$queryRaw<{ manager_id: string; rejected7: number; failed: number; pending: number }[]>`
        SELECT manager_id,
               count(*) FILTER (WHERE direction = 'IN' AND status = 'REJECTED' AND created_at > now() - interval '7 days')::int AS rejected7,
               count(*) FILTER (WHERE direction = 'OUT' AND status = 'FAILED')::int AS failed,
               count(*) FILTER (WHERE direction = 'OUT' AND status = 'PENDING')::int AS pending
          FROM dpdp_consent_manager_events WHERE organization_id = ${orgId}::uuid GROUP BY manager_id`;
      const last = await tx.$queryRaw<{ manager_id: string; direction: string; error: string | null }[]>`
        SELECT DISTINCT ON (manager_id, direction) manager_id, direction, error FROM dpdp_consent_manager_events
         WHERE organization_id = ${orgId}::uuid AND error IS NOT NULL AND ((direction = 'IN' AND status = 'REJECTED' AND created_at > now() - interval '7 days') OR (direction = 'OUT' AND status IN ('FAILED', 'PENDING')))
         ORDER BY manager_id, direction, updated_at DESC`;
      const people = await tx.$queryRaw<{ manager_id: string; n: number }[]>`
        SELECT manager_id, count(*)::int AS n FROM dpdp_consent_manager_links WHERE organization_id = ${orgId}::uuid GROUP BY manager_id`;
      return {
        data: ms.map((m) => {
          const s = stats.find((x) => x.manager_id === m.id);
          const lastIn = last.find((x) => x.manager_id === m.id && x.direction === "IN")?.error ?? null;
          const lastOut = last.find((x) => x.manager_id === m.id && x.direction === "OUT")?.error ?? null;
          const health = cmHealth({ status: m.status, receivedCount: m.received_count, createdAt: m.created_at, lastEventAt: m.last_event_at, purposeMapSize: Object.keys(m.purpose_map).length,
            hasCallback: !!m.callback_url, rejected7: s?.rejected7 ?? 0, lastRejectedError: lastIn, failedOut: s?.failed ?? 0, lastFailedError: lastOut, pendingOut: s?.pending ?? 0 }, this.now());
          return view(m, { people: people.find((x) => x.manager_id === m.id)?.n ?? 0, rejected7: s?.rejected7 ?? 0, failedOut: s?.failed ?? 0, pendingOut: s?.pending ?? 0, health });
        }),
      };
    });
  }

  async events(orgId: string, actor: Actor, id: string) {
    return this.tx(orgId, actor, async (tx) => {
      await this.one(tx, orgId, id);
      const rows = await tx.$queryRaw<EventRow[]>`SELECT * FROM dpdp_consent_manager_events WHERE organization_id = ${orgId}::uuid AND manager_id = ${id}::uuid
        ORDER BY created_at DESC LIMIT 100`;
      return { data: rows.map(eventView) };
    });
  }

  async create(orgId: string, actor: Actor, i: ManagerInput) {
    return this.tx(orgId, actor, async (tx) => {
      const callback = await this.checkInput(tx, orgId, i);
      const secret = `cm_${randomBytes(32).toString("base64url")}`;
      const id = uuidv7();
      const [dup] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM dpdp_consent_managers WHERE organization_id = ${orgId}::uuid AND registration_no = ${i.registrationNo}`;
      if (dup) throw new ConflictError("A connection with this registration number already exists.");
      await tx.$executeRaw`
        INSERT INTO dpdp_consent_managers (id, organization_id, website_id, name, registration_no, callback_url, purpose_map, secret_sealed, status, out_cursor, created_by)
        VALUES (${id}::uuid, ${orgId}::uuid, ${i.websiteId}::uuid, ${i.name}, ${i.registrationNo}, ${callback}, ${JSON.stringify(i.purposeMap)}::jsonb,
                ${this.protect.seal(secret)}, ${i.status ?? "ACTIVE"},
                (SELECT COALESCE(max(seq), 0) FROM consent_events WHERE website_id = ${i.websiteId}::uuid), ${actor.userId}::uuid)`;
      await this.log(tx, orgId, actor, "consent_manager_connected", "dpdp_consent_manager", id, { name: i.name, registrationNo: i.registrationNo });
      return { manager: view(await this.one(tx, orgId, id)), secret };
    });
  }

  async update(orgId: string, actor: Actor, id: string, i: ManagerInput) {
    return this.tx(orgId, actor, async (tx) => {
      const before = await this.one(tx, orgId, id);
      const callback = await this.checkInput(tx, orgId, i);
      const [dup] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM dpdp_consent_managers WHERE organization_id = ${orgId}::uuid AND registration_no = ${i.registrationNo} AND id <> ${id}::uuid`;
      if (dup) throw new ConflictError("Another connection already uses this registration number.");
      const moved = before.website_id !== i.websiteId;
      await tx.$executeRaw`
        UPDATE dpdp_consent_managers SET name = ${i.name}, registration_no = ${i.registrationNo}, website_id = ${i.websiteId}::uuid, callback_url = ${callback},
               purpose_map = ${JSON.stringify(i.purposeMap)}::jsonb, status = ${i.status ?? before.status}, updated_at = now(),
               out_cursor = CASE WHEN ${moved} THEN (SELECT COALESCE(max(seq), 0) FROM consent_events WHERE website_id = ${i.websiteId}::uuid) ELSE out_cursor END
         WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid`;
      await this.log(tx, orgId, actor, "consent_manager_updated", "dpdp_consent_manager", id, { name: i.name, status: i.status ?? before.status });
      return { manager: view(await this.one(tx, orgId, id)) };
    });
  }

  async rotate(orgId: string, actor: Actor, id: string) {
    return this.tx(orgId, actor, async (tx) => {
      await this.one(tx, orgId, id);
      const secret = `cm_${randomBytes(32).toString("base64url")}`;
      await tx.$executeRaw`UPDATE dpdp_consent_managers SET secret_sealed = ${this.protect.seal(secret)}, updated_at = now() WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid`;
      await this.log(tx, orgId, actor, "consent_manager_secret_rotated", "dpdp_consent_manager", id);
      return { secret };
    });
  }

  async remove(orgId: string, actor: Actor, id: string) {
    return this.tx(orgId, actor, async (tx) => {
      const m = await this.one(tx, orgId, id);
      await tx.$executeRaw`DELETE FROM dpdp_consent_managers WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid`;
      // Consent already recorded stays in the consent log; only the connection, its event list and links go.
      await this.log(tx, orgId, actor, "consent_manager_disconnected", "dpdp_consent_manager", id, { name: m.name, registrationNo: m.registration_no });
      return { ok: true };
    });
  }

  // ------------------------------------------------------------------------------------------ the Consent Manager's calls
  /** Resolves the connection and checks the signature; any failure looks the same from outside. */
  private async authenticate(id: string, timestamp: string | undefined, signature: string | undefined, signed: string) {
    const fail = () => new UnauthorizedError("The signature could not be verified.");
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw fail();
    const [hit] = await this.db.$queryRaw<{ organization_id: string }[]>`SELECT organization_id FROM dpdp_consent_manager_lookup(${id}::uuid)`;
    if (!hit) throw fail();
    const orgId = hit.organization_id;
    const m = await withTenant(this.db, { organizationId: orgId, userId: null }, (tx) => this.one(tx, orgId, id));
    const secret = this.protect.open(m.secret_sealed);
    if (!secret || !cmVerify(secret, timestamp, signature, signed, this.now().getTime())) throw fail();
    if (m.status !== "ACTIVE") throw new ConflictError("This connection is paused by the organization.");
    return { orgId, m };
  }

  async receive(id: string, h: { timestamp?: string; signature?: string; requestId?: string | null; ip?: string | null }, rawBody: string) {
    const { orgId, m } = await this.authenticate(id, h.timestamp, h.signature, rawBody);
    let parsed: unknown;
    try { parsed = JSON.parse(rawBody); } catch { throw new BadRequestError("The body is not valid JSON."); }
    const r = cmEventSchema.safeParse(parsed);
    if (!r.success) throw new BadRequestError(`The event is not valid: ${r.error.issues.slice(0, 3).map((x) => `${x.path.join(".") || "body"} ${x.message}`).join("; ")}.`);
    const e = r.data;
    if (e.type !== "consent.withdrawn" && !e.purposes.length) throw new BadRequestError("List the purposes and their status.");
    const actor: Actor = { userId: null, requestId: h.requestId ?? null, ip: h.ip ?? null };

    // Idempotency: one row per event id. A repeat gets the first answer.
    const eventId = uuidv7();
    const prior = await this.tx(orgId, actor, async (tx) => {
      const ins = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO dpdp_consent_manager_events (id, organization_id, manager_id, direction, external_id, type, artefact_id, purposes, status)
        VALUES (${eventId}::uuid, ${orgId}::uuid, ${id}::uuid, 'IN', ${e.id}, ${e.type}, ${e.artefactId ?? null}, ${JSON.stringify(e.purposes)}::jsonb, 'PENDING')
        ON CONFLICT (manager_id, direction, external_id) DO NOTHING RETURNING id`;
      if (ins.length) return null;
      const [old] = await tx.$queryRaw<EventRow[]>`SELECT * FROM dpdp_consent_manager_events WHERE manager_id = ${id}::uuid AND direction = 'IN' AND external_id = ${e.id} FOR UPDATE`;
      return old ?? null;
    });
    if (prior && prior.status !== "PENDING") {
      if (prior.status === "REJECTED") throw new AppError(422, "consent_manager_rejected", prior.error ?? "This event was rejected.");
      return { status: "duplicate" as const, eventId: prior.id, subjectId: prior.data_subject_id, ...(prior.payload ?? {}) };
    }
    if (prior && this.now().getTime() - prior.created_at.getTime() < 60_000) throw new ConflictError("This event is still being processed. Retry in a minute.");
    const rowId = prior?.id ?? eventId;

    try {
      if (!this.consent) throw new Error("Consent service unavailable.");
      const base = { websiteId: m.website_id, subjectKind: e.principal.kind, subjectRef: e.principal.ref };
      let result: { subjectId: string; recorded: { purpose: string; action: string; eventId: string }[]; receipt: string };
      if (e.type === "consent.withdrawn" && !e.purposes.length) {
        try {
          result = await this.consent.withdraw(orgId, actor, { ...base, method: "consent_manager" });
        } catch (err) {
          if (!(err instanceof ConflictError)) throw err;
          const found = await this.consent.lookup(orgId, actor, e.principal.kind, e.principal.ref);
          if (!found.found) throw new AppError(422, "consent_manager_rejected", "ANTIMORA has no consent for this person to withdraw.");
          const { receipt } = await this.consent.receipt(orgId, actor, e.principal.kind, e.principal.ref);
          result = { subjectId: found.subjectId, recorded: [], receipt };
        }
      } else {
        result = await this.consent.record(orgId, actor, { ...base, method: "consent_manager", jurisdiction: "IN", decisions: cmDecisions(e, m.purpose_map) });
      }
      const recorded = result.recorded.map((x) => ({ purpose: x.purpose, action: x.action, eventId: x.eventId }));
      await this.tx(orgId, actor, async (tx) => {
        await tx.$executeRaw`UPDATE dpdp_consent_manager_events SET status = 'APPLIED', error = NULL, data_subject_id = ${result.subjectId}::uuid,
               payload = ${JSON.stringify({ recorded })}::jsonb, updated_at = now() WHERE organization_id = ${orgId}::uuid AND id = ${rowId}::uuid`;
        await tx.$executeRaw`
          INSERT INTO dpdp_consent_manager_links (organization_id, manager_id, data_subject_id, subject_kind, subject_sealed, artefact_id)
          VALUES (${orgId}::uuid, ${id}::uuid, ${result.subjectId}::uuid, ${e.principal.kind}, ${this.protect.seal(e.principal.ref)}, ${e.artefactId ?? null})
          ON CONFLICT (manager_id, data_subject_id) DO UPDATE SET artefact_id = COALESCE(EXCLUDED.artefact_id, dpdp_consent_manager_links.artefact_id),
             subject_sealed = EXCLUDED.subject_sealed, updated_at = now()`;
        await tx.$executeRaw`UPDATE dpdp_consent_managers SET received_count = received_count + 1, last_event_at = now() WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid`;
        await this.log(tx, orgId, actor, "consent_manager_event", "dpdp_consent_manager", id, { type: e.type, externalId: e.id, purposes: recorded.length });
      });
      return { status: "applied" as const, eventId: rowId, subjectId: result.subjectId, recorded, receipt: result.receipt };
    } catch (err) {
      const message = err instanceof AppError ? err.publicMessage : "The event could not be recorded.";
      await this.tx(orgId, actor, (tx) => tx.$executeRaw`UPDATE dpdp_consent_manager_events SET status = 'REJECTED', error = ${message.slice(0, 500)}, updated_at = now()
        WHERE organization_id = ${orgId}::uuid AND id = ${rowId}::uuid`);
      if (err instanceof AppError) throw new AppError(422, "consent_manager_rejected", message);
      throw err;
    }
  }

  /** Current consent of a person this Consent Manager brought (others are not shown to it). */
  async status(id: string, h: { timestamp?: string; signature?: string }, signedPath: string, q: { kind: "user" | "visitor"; ref: string }) {
    const { orgId, m } = await this.authenticate(id, h.timestamp, h.signature, `GET ${signedPath}`);
    if (!this.consent) throw new Error("Consent service unavailable.");
    const actor: Actor = { userId: null };
    const found = await this.consent.lookup(orgId, actor, q.kind, q.ref);
    const linked = found.found && (await this.tx(orgId, actor, (tx) => tx.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM dpdp_consent_manager_links WHERE manager_id = ${id}::uuid AND data_subject_id = ${found.subjectId}::uuid`))[0]!.n > 0;
    if (!found.found || !linked) throw new NotFoundError("No consent from this person came through this Consent Manager.");
    const back = Object.fromEntries(Object.entries(m.purpose_map).map(([cm, key]) => [key, cm]));
    return { principal: { kind: q.kind, ref: q.ref }, purposes: found.consents.map((c) => ({ id: back[c.purpose] ?? c.purpose, status: c.status, version: c.version, updatedAt: c.updatedAt })) };
  }

  /**
   * Dry run: checks an event exactly as a real one would be checked and says what would be recorded.
   * Nothing is written. Without an event, a sample built from this connection's purpose mapping is used.
   */
  async testEvent(orgId: string, actor: Actor, id: string, raw?: unknown) {
    return this.tx(orgId, actor, async (tx) => {
      const m = await this.one(tx, orgId, id);
      const mapped = Object.keys(m.purpose_map).slice(0, 2);
      const sample = raw ?? { id: `test-${uuidv7().slice(-12)}`, type: "consent.granted", principal: { kind: "user", ref: "test-person-1" },
        purposes: (mapped.length ? mapped : ["your-purpose-id"]).map((p) => ({ id: p, status: "granted" })) };
      const problems: string[] = [];
      const r = cmEventSchema.safeParse(sample);
      if (!r.success) return { valid: false, sample, decisions: [], problems: r.error.issues.slice(0, 5).map((x) => `${x.path.join(".") || "event"} ${x.message}`), note: "Nothing was recorded." };
      const e = r.data;
      if (m.status !== "ACTIVE") problems.push("This connection is paused, so a real event would be refused.");
      if (e.type !== "consent.withdrawn" && !e.purposes.length) problems.push("List the purposes and their status.");
      let decisions: { purpose: string; action: string }[] = [];
      try { decisions = cmDecisions(e, m.purpose_map); } catch (err) { problems.push(err instanceof AppError ? err.publicMessage : "The purposes could not be read."); }
      const keys = [...new Set(decisions.map((d) => d.purpose))].filter((k) => !k.includes("\0"));
      const known = keys.length ? await tx.$queryRaw<{ key: string }[]>`SELECT key FROM consent_purposes WHERE organization_id = ${orgId}::uuid AND key = ANY(${keys}::text[]) AND status = 'active'` : [];
      const out = decisions.map((d, n) => ({ from: e.purposes[n]?.id ?? "", purpose: d.purpose, action: d.action, known: known.some((k) => k.key === d.purpose) }));
      for (const d of out.filter((x) => !x.known)) problems.push(`"${d.from}" becomes the purpose "${d.purpose}", which is not one of your active purposes. Map it in the connection settings.`);
      return { valid: problems.length === 0, sample: e, decisions: out, problems, note: "Nothing was recorded." };
    });
  }

  /** Sends one signed "test.ping" message to the callback address and reports what came back. Records nothing about any person. */
  async pingCallback(orgId: string, actor: Actor, id: string) {
    const m = await this.tx(orgId, actor, (tx) => this.one(tx, orgId, id));
    if (!m.callback_url) throw new BadRequestError("Add a callback address to this connection first.");
    const last = this.lastPing.get(id) ?? 0;
    if (Date.now() - last < 10_000) throw new RateLimitedError(10);
    this.lastPing.set(id, Date.now());
    const secret = this.protect.open(m.secret_sealed);
    if (!secret) throw new ConflictError("The connection secret could not be read. Rotate the secret and try again.");
    const t0 = Date.now(); let result: { ok: boolean; status: number | null; error: string | null };
    try {
      const res = await this.send({ url: m.callback_url, secret, eventId: uuidv7(), eventType: "test.ping", payload: { type: "test.ping", message: "This is a test from ANTIMORA. No consent was changed." } });
      result = { ok: res.status >= 200 && res.status < 300, status: res.status, error: res.status >= 200 && res.status < 300 ? null : `The Consent Manager answered ${res.status}.` };
    } catch (err) { result = { ok: false, status: null, error: err instanceof Error ? err.message.slice(0, 300) : "The message could not be delivered." }; }
    await this.tx(orgId, actor, (tx) => this.log(tx, orgId, actor, "consent_manager_test_ping", "dpdp_consent_manager", id, { ok: result.ok, status: result.status }));
    return { ...result, ms: Date.now() - t0, note: "A message of type test.ping was sent. It carries no person and changes no consent." };
  }

  // ------------------------------------------------------------------------------------------ worker: tell the Consent Manager
  /** Queues changes the person made directly with the organization, then delivers due messages. */
  async sync(orgId: string, now = this.now()): Promise<{ queued: number; sent: number; failed: number }> {
    const actor: Actor = { userId: null };
    let queued = 0, sent = 0, failed = 0;
    const ms = await this.tx(orgId, actor, (tx) => this.managers(tx, orgId));
    for (const m of ms.filter((x) => x.status === "ACTIVE" && x.callback_url)) {
      queued += await this.tx(orgId, actor, async (tx) => {
        const [lock] = await tx.$queryRaw<{ ok: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtextextended(${"cm:" + m.id}, 0)) AS ok`;
        if (!lock?.ok) return 0;
        const [hi] = await tx.$queryRaw<{ seq: bigint | null }[]>`SELECT max(seq) AS seq FROM consent_events WHERE website_id = ${m.website_id}::uuid`;
        const top = hi?.seq ?? 0n;
        if (top <= m.out_cursor) return 0;
        const rows = await tx.$queryRaw<{ seq: bigint; id: string; data_subject_id: string; key: string; action: "grant" | "deny" | "withdraw"; occurred_at: Date; subject_kind: string; artefact_id: string | null }[]>`
          SELECT e.seq, e.id, e.data_subject_id, p.key, e.action::text AS action, e.occurred_at, l.subject_kind, l.artefact_id
            FROM consent_events e
            JOIN dpdp_consent_manager_links l ON l.manager_id = ${m.id}::uuid AND l.data_subject_id = e.data_subject_id
            JOIN consent_purposes p ON p.id = e.purpose_id
           WHERE e.website_id = ${m.website_id}::uuid AND e.seq > ${m.out_cursor} AND e.seq <= ${top}
             AND e.method <> 'consent_manager' AND e.occurred_at >= l.created_at
           ORDER BY e.seq LIMIT 500`;
        const cursor = rows.length === 500 ? rows[rows.length - 1]!.seq : top;
        const back = Object.fromEntries(Object.entries(m.purpose_map).map(([cm, key]) => [key, cm]));
        const groups = new Map<string, typeof rows>();
        for (const r of rows) {
          const k = `${r.data_subject_id}|${r.occurred_at.toISOString()}`;
          groups.set(k, [...(groups.get(k) ?? []), r]);
        }
        for (const g of groups.values()) {
          const first = g[0]!;
          const purposes = g.map((r) => ({ id: back[r.key] ?? r.key, status: STATUS_OUT[r.action] }));
          const payload = { type: "consent.changed", artefactId: first.artefact_id, principal: { kind: first.subject_kind }, purposes,
            occurredAt: first.occurred_at.toISOString(), source: "data_fiduciary" };
          await tx.$executeRaw`
            INSERT INTO dpdp_consent_manager_events (id, organization_id, manager_id, direction, external_id, type, artefact_id, purposes, data_subject_id, status, payload, next_attempt_at)
            VALUES (${uuidv7()}::uuid, ${orgId}::uuid, ${m.id}::uuid, 'OUT', ${`ev-${first.id}`}, 'consent.changed', ${first.artefact_id}, ${JSON.stringify(purposes)}::jsonb,
                    ${first.data_subject_id}::uuid, 'PENDING', ${JSON.stringify(payload)}::jsonb, ${now})
            ON CONFLICT (manager_id, direction, external_id) DO NOTHING`;
        }
        await tx.$executeRaw`UPDATE dpdp_consent_managers SET out_cursor = ${cursor} WHERE organization_id = ${orgId}::uuid AND id = ${m.id}::uuid`;
        return groups.size;
      });

      // Deliver outside any transaction; record each result in its own.
      const due = await this.tx(orgId, actor, (tx) => tx.$queryRaw<(EventRow & { subject_sealed: string | null })[]>`
        SELECT e.*, l.subject_sealed FROM dpdp_consent_manager_events e
          LEFT JOIN dpdp_consent_manager_links l ON l.manager_id = e.manager_id AND l.data_subject_id = e.data_subject_id
         WHERE e.organization_id = ${orgId}::uuid AND e.manager_id = ${m.id}::uuid AND e.direction = 'OUT' AND e.status = 'PENDING'
           AND (e.next_attempt_at IS NULL OR e.next_attempt_at <= ${now}) ORDER BY e.created_at LIMIT 50`);
      const secret = this.protect.open(m.secret_sealed);
      for (const d of due) {
        const ref = this.protect.open(d.subject_sealed);
        let ok = false, error = "";
        if (!secret || !ref) error = "The connection secret or the person's identifier could not be read.";
        else {
          try {
            const p = d.payload ?? {};
            const res = await this.send({ url: m.callback_url!, secret, eventId: d.id, eventType: "consent.changed",
              payload: { ...p, principal: { kind: (p.principal as { kind?: string } | undefined)?.kind ?? "user", ref } } });
            ok = res.status >= 200 && res.status < 300;
            if (!ok) error = `The Consent Manager answered ${res.status}.`;
          } catch (err) {
            error = err instanceof Error ? err.message.slice(0, 300) : "Delivery failed.";
          }
        }
        const attempts = d.attempts + 1;
        const status = ok ? "SENT" : attempts >= CM_MAX_ATTEMPTS ? "FAILED" : "PENDING";
        await this.tx(orgId, actor, (tx) => tx.$executeRaw`
          UPDATE dpdp_consent_manager_events SET status = ${status}, attempts = ${attempts}, error = ${ok ? null : error},
                 next_attempt_at = ${ok ? null : cmRetryAt(attempts, now)}, updated_at = now()
           WHERE organization_id = ${orgId}::uuid AND id = ${d.id}::uuid`);
        if (ok) sent++; else if (status === "FAILED") failed++;
      }
    }
    return { queued, sent, failed };
  }
}

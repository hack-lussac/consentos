import { BadRequestError, ConflictError, NotFoundError } from "../../common/errors.js";
import { withTenant, type Db, type TenantTx } from "../../database/index.js";
import type { AuditService } from "../audit/index.js";
import type { Actor } from "./breach.service.js";

export const ACTION_KINDS = ["CONTAIN", "REMEDIATE", "PREVENT"] as const;
export const ACTION_STATUSES = ["OPEN", "DONE", "WAIVED"] as const;
export const VENDOR_ROLES = ["CAUSE", "AFFECTED", "INVOLVED"] as const;
type Kind = (typeof ACTION_KINDS)[number];
type Status = (typeof ACTION_STATUSES)[number];
type VRole = (typeof VENDOR_ROLES)[number];

type ActionRow = { id: string; kind: Kind; title: string; detail: string; owner_user_id: string | null; owner: string | null; due_at: Date | null; status: Status; done_at: Date | null; done_note: string; created_at: Date };
const view = (r: ActionRow, now: Date) => ({
  id: r.id, kind: r.kind, title: r.title, detail: r.detail, ownerUserId: r.owner_user_id, owner: r.owner, dueAt: r.due_at, status: r.status, doneAt: r.done_at, doneNote: r.done_note,
  overdue: r.status === "OPEN" && r.due_at !== null && r.due_at < now,
});
const date = (s: string, field: string) => { const d = new Date(s); if (Number.isNaN(d.getTime())) throw new BadRequestError(`${field} is not a valid date.`); return d; };

/**
 * The response side of a breach: a plan of containment and fix actions with owners and dates, and the vendors involved.
 * Closing a breach needs every action done or marked not needed (see BreachService.transition).
 */
export class BreachResponseService {
  constructor(private readonly db: Db, private readonly audit: AuditService) {}

  private tx<T>(orgId: string, actor: Actor, fn: (tx: TenantTx) => Promise<T>) { return withTenant(this.db, { organizationId: orgId, userId: actor.userId }, fn); }

  private async incident(tx: TenantTx, orgId: string, id: string) {
    const [i] = await tx.$queryRaw<{ reference: string; stage: string }[]>`SELECT reference, stage FROM breach_incidents WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid`;
    if (!i) throw new NotFoundError("Breach not found.");
    return i;
  }

  private async log(tx: TenantTx, orgId: string, actor: Actor, id: string, action: string, detail: Record<string, unknown>) {
    await tx.$executeRaw`INSERT INTO breach_events (organization_id, incident_id, action, detail, actor_user_id) VALUES (${orgId}::uuid, ${id}::uuid, ${action}, ${JSON.stringify(detail)}::jsonb, ${actor.userId}::uuid)`;
    await this.audit.record(tx, { organizationId: orgId, actorUserId: actor.userId, actorType: actor.userId ? "user" : "system", action: `breach.${action}`, resourceType: "breach_incident", resourceId: id, requestId: actor.requestId ?? null, sourceIp: actor.ip ?? null, metadata: detail });
  }

  private async checkOwner(tx: TenantTx, orgId: string, ownerId: string | null | undefined) {
    if (!ownerId) return;
    const [m] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM memberships WHERE organization_id = ${orgId}::uuid AND status::text = 'active' AND user_id = ${ownerId}::uuid`;
    if (!m?.n) throw new BadRequestError("The owner must be an active member of this organization.");
  }

  // ------------------------------------------------------------------------------------------------ actions
  async actions(orgId: string, actor: Actor, id: string, now = new Date()) {
    return this.tx(orgId, actor, async (tx) => {
      await this.incident(tx, orgId, id);
      const rows = await tx.$queryRaw<ActionRow[]>`
        SELECT a.id::text, a.kind, a.title, a.detail, a.owner_user_id::text, u.display_name AS owner, a.due_at, a.status, a.done_at, a.done_note, a.created_at
        FROM breach_actions a LEFT JOIN users u ON u.id = a.owner_user_id
        WHERE a.organization_id = ${orgId}::uuid AND a.incident_id = ${id}::uuid
        ORDER BY (a.status = 'OPEN') DESC, a.due_at NULLS LAST, a.created_at`;
      const data = rows.map((r) => view(r, now));
      const members = await tx.$queryRaw<{ id: string; name: string }[]>`SELECT u.id::text, u.display_name AS name FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.organization_id = ${orgId}::uuid AND m.status::text = 'active' ORDER BY lower(u.display_name) LIMIT 300`;
      return { data, members, open: data.filter((a) => a.status === "OPEN").length, overdue: data.filter((a) => a.overdue).length };
    });
  }

  async addAction(orgId: string, actor: Actor, id: string, i: { kind: Kind; title: string; detail?: string; ownerUserId?: string | null; dueAt?: string | null }) {
    return this.tx(orgId, actor, async (tx) => {
      const b = await this.incident(tx, orgId, id);
      if (b.stage === "CLOSED" || b.stage === "NOT_REPORTABLE") throw new ConflictError("This breach is closed. Reopen it to add actions.");
      await this.checkOwner(tx, orgId, i.ownerUserId);
      const due = i.dueAt ? date(i.dueAt, "The due date") : null;
      const [row] = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO breach_actions (organization_id, incident_id, kind, title, detail, owner_user_id, due_at, created_by)
        VALUES (${orgId}::uuid, ${id}::uuid, ${i.kind}, ${i.title.trim()}, ${(i.detail ?? "").trim()}, ${i.ownerUserId ?? null}::uuid, ${due}, ${actor.userId}::uuid) RETURNING id::text`;
      await this.log(tx, orgId, actor, id, "action_added", { actionId: row!.id, kind: i.kind, title: i.title.trim(), reference: b.reference });
      return { id: row!.id };
    });
  }

  async updateAction(orgId: string, actor: Actor, id: string, actionId: string, i: { title?: string; detail?: string; ownerUserId?: string | null; dueAt?: string | null; status?: Status; doneNote?: string }) {
    return this.tx(orgId, actor, async (tx) => {
      const b = await this.incident(tx, orgId, id);
      const [a] = await tx.$queryRaw<{ status: Status; title: string }[]>`SELECT status, title FROM breach_actions WHERE organization_id = ${orgId}::uuid AND incident_id = ${id}::uuid AND id = ${actionId}::uuid`;
      if (!a) throw new NotFoundError("Action not found.");
      if (i.ownerUserId !== undefined) await this.checkOwner(tx, orgId, i.ownerUserId);
      if (i.status === "WAIVED" && !(i.doneNote ?? "").trim()) throw new BadRequestError("Say why this action is not needed.");
      const due = i.dueAt === undefined ? undefined : i.dueAt === null ? null : date(i.dueAt, "The due date");
      await tx.$executeRaw`
        UPDATE breach_actions SET
          title = COALESCE(${i.title?.trim() ?? null}, title),
          detail = COALESCE(${i.detail?.trim() ?? null}, detail),
          owner_user_id = CASE WHEN ${i.ownerUserId !== undefined} THEN ${i.ownerUserId ?? null}::uuid ELSE owner_user_id END,
          due_at = CASE WHEN ${due !== undefined} THEN ${due ?? null}::timestamptz ELSE due_at END,
          status = COALESCE(${i.status ?? null}, status),
          done_note = COALESCE(${i.doneNote?.trim() ?? null}, done_note),
          done_at = CASE WHEN ${i.status ?? null} IN ('DONE','WAIVED') THEN now() WHEN ${i.status ?? null} = 'OPEN' THEN NULL ELSE done_at END,
          updated_at = now()
        WHERE organization_id = ${orgId}::uuid AND incident_id = ${id}::uuid AND id = ${actionId}::uuid`;
      if (i.status && i.status !== a.status) await this.log(tx, orgId, actor, id, `action_${i.status.toLowerCase()}`, { actionId, title: a.title, reference: b.reference, ...(i.doneNote?.trim() ? { note: i.doneNote.trim() } : {}) });
      else await this.log(tx, orgId, actor, id, "action_edited", { actionId, title: a.title, reference: b.reference });
      return { ok: true };
    });
  }

  async deleteAction(orgId: string, actor: Actor, id: string, actionId: string) {
    return this.tx(orgId, actor, async (tx) => {
      const b = await this.incident(tx, orgId, id);
      const n = await tx.$executeRaw`DELETE FROM breach_actions WHERE organization_id = ${orgId}::uuid AND incident_id = ${id}::uuid AND id = ${actionId}::uuid`;
      if (!n) throw new NotFoundError("Action not found.");
      await this.log(tx, orgId, actor, id, "action_removed", { actionId, reference: b.reference });
    });
  }

  // ------------------------------------------------------------------------------------------------ vendors
  async vendors(orgId: string, actor: Actor, id: string) {
    return this.tx(orgId, actor, async (tx) => {
      await this.incident(tx, orgId, id);
      const linked = await tx.$queryRaw<{ vendor_id: string; name: string; role: VRole; note: string }[]>`
        SELECT bv.vendor_id::text, v.name, bv.role, bv.note FROM breach_vendors bv JOIN vendors v ON v.id = bv.vendor_id
        WHERE bv.organization_id = ${orgId}::uuid AND bv.incident_id = ${id}::uuid ORDER BY v.name`;
      const others = await tx.$queryRaw<{ id: string; name: string }[]>`
        SELECT v.id::text, v.name FROM vendors v WHERE v.organization_id = ${orgId}::uuid AND v.status <> 'OFFBOARDED'
          AND NOT EXISTS (SELECT 1 FROM breach_vendors bv WHERE bv.incident_id = ${id}::uuid AND bv.vendor_id = v.id) ORDER BY lower(v.name) LIMIT 300`;
      return { linked: linked.map((l) => ({ vendorId: l.vendor_id, name: l.name, role: l.role, note: l.note })), others };
    });
  }

  async linkVendor(orgId: string, actor: Actor, id: string, i: { vendorId: string; role: VRole; note?: string }) {
    return this.tx(orgId, actor, async (tx) => {
      const b = await this.incident(tx, orgId, id);
      const [v] = await tx.$queryRaw<{ name: string }[]>`SELECT name FROM vendors WHERE organization_id = ${orgId}::uuid AND id = ${i.vendorId}::uuid`;
      if (!v) throw new NotFoundError("Vendor not found.");
      await tx.$executeRaw`
        INSERT INTO breach_vendors (organization_id, incident_id, vendor_id, role, note, created_by)
        VALUES (${orgId}::uuid, ${id}::uuid, ${i.vendorId}::uuid, ${i.role}, ${(i.note ?? "").trim()}, ${actor.userId}::uuid)
        ON CONFLICT (incident_id, vendor_id) DO UPDATE SET role = EXCLUDED.role, note = EXCLUDED.note`;
      await this.log(tx, orgId, actor, id, "vendor_linked", { vendor: v.name, role: i.role, reference: b.reference });
      return { ok: true };
    });
  }

  async unlinkVendor(orgId: string, actor: Actor, id: string, vendorId: string) {
    return this.tx(orgId, actor, async (tx) => {
      const b = await this.incident(tx, orgId, id);
      const [v] = await tx.$queryRaw<{ name: string }[]>`SELECT name FROM vendors WHERE organization_id = ${orgId}::uuid AND id = ${vendorId}::uuid`;
      const n = await tx.$executeRaw`DELETE FROM breach_vendors WHERE organization_id = ${orgId}::uuid AND incident_id = ${id}::uuid AND vendor_id = ${vendorId}::uuid`;
      if (!n) throw new NotFoundError("That vendor is not linked to this breach.");
      await this.log(tx, orgId, actor, id, "vendor_unlinked", { vendor: v?.name ?? "", reference: b.reference });
    });
  }

  /** Breaches a vendor was involved in, for the vendor's profile. */
  async forVendor(orgId: string, actor: Actor, vendorId: string) {
    return this.tx(orgId, actor, async (tx) => {
      const rows = await tx.$queryRaw<{ id: string; reference: string; title: string; stage: string; severity: string; role: VRole; aware_at: Date }[]>`
        SELECT i.id::text, i.reference, i.title, i.stage, i.severity, bv.role, i.aware_at FROM breach_vendors bv
        JOIN breach_incidents i ON i.organization_id = bv.organization_id AND i.id = bv.incident_id
        WHERE bv.organization_id = ${orgId}::uuid AND bv.vendor_id = ${vendorId}::uuid ORDER BY i.aware_at DESC LIMIT 100`;
      return { data: rows.map((r) => ({ id: r.id, reference: r.reference, title: r.title, stage: r.stage, severity: r.severity, role: r.role, awareAt: r.aware_at })) };
    });
  }
}

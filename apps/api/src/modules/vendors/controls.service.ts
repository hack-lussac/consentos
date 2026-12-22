import { BadRequestError, NotFoundError } from "../../common/errors.js";
import { withTenant, type Db, type TenantTx } from "../../database/index.js";
import { uuidv7 } from "../../utils/uuid.js";
import type { AuditService } from "../audit/index.js";
import type { OrgContext } from "../permissions/index.js";
import { COLORS, Pdf } from "./pdf.js";
import type { VendorPortalService } from "./portal.service.js";
import type { VendorTprmService } from "./tprm.service.js";
import type { Actor } from "./vendor.service.js";

export const STEPS = ["SECURITY", "PRIVACY", "BUSINESS", "COMPLIANCE", "PROCUREMENT"] as const;
const STEP_LABEL: Record<string, string> = { SECURITY: "Security", PRIVACY: "Privacy", BUSINESS: "Business owner", COMPLIANCE: "Compliance", PROCUREMENT: "Procurement" };
type Act = { id: string; name: string; purpose: string; status: string; personal_data: unknown; recipients: unknown; vendors: unknown; transfers: string | null; retention: string | null };
const arr = (x: unknown): string[] => (Array.isArray(x) ? x.map(String) : []);
/** Companies a processing activity names: the older recipients list and the vendors added in the records of processing. */
const named = (x: { recipients: unknown; vendors: unknown }): string[] => [...arr(x.recipients), ...(Array.isArray(x.vendors) ? x.vendors.map((v) => String((v as { name?: unknown })?.name ?? "")) : [])].filter((n) => n.trim());
const day = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : "");
export const norm = (s: string) => s.toLowerCase().replace(/\b(pvt|private|ltd|limited|inc|llc|llp|corp|co)\b\.?/g, "").replace(/[^a-z0-9]+/g, " ").trim();

/** Who may approve, which processing activities each vendor receives data for, and the PDF reports. */
export class VendorControlsService {
  constructor(private readonly db: Db, private readonly audit: AuditService, private readonly tprm: VendorTprmService, private readonly portal: VendorPortalService) {}
  private tx<T>(orgId: string, a: Actor, fn: (tx: TenantTx) => Promise<T>) { return withTenant(this.db, { organizationId: orgId, userId: a.userId }, fn); }
  private async note(tx: TenantTx, orgId: string, a: Actor, vendorId: string, kind: string, detail: string) {
    await tx.$executeRaw`INSERT INTO vendor_activity (id, organization_id, vendor_id, actor_user_id, kind, detail) VALUES (${uuidv7()}::uuid, ${orgId}::uuid, ${vendorId}::uuid, ${a.userId}::uuid, ${kind}, ${detail.slice(0, 400)})`;
    await this.audit.record(tx, { organizationId: orgId, actorUserId: a.userId, actorType: "user", requestId: a.requestId ?? null, sourceIp: a.ip ?? null, action: `vendor.${kind}`, resourceType: "vendor", resourceId: vendorId, metadata: { detail: detail.slice(0, 200) } });
  }

  // ---------- named approvers
  async approvers(ctx: OrgContext, a: Actor) {
    return this.tx(ctx.orgId, a, async (tx) => {
      const rows = await tx.$queryRaw<{ step: string; user_id: string }[]>`SELECT step, user_id FROM vendor_approvers WHERE organization_id = ${ctx.orgId}::uuid`;
      const members = await tx.$queryRaw<{ id: string; name: string; email: string }[]>`SELECT u.id, u.display_name AS name, u.email::text AS email FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.organization_id = ${ctx.orgId}::uuid AND m.status::text = 'active' ORDER BY lower(u.display_name) LIMIT 300`;
      const [cfg] = await tx.$queryRaw<{ on: boolean }[]>`SELECT separation_of_duties AS on FROM vendor_control_settings WHERE organization_id = ${ctx.orgId}::uuid`;
      return { steps: STEPS.map((s) => ({ step: s, label: STEP_LABEL[s]!, userIds: rows.filter((r) => r.step === s).map((r) => r.user_id) })), members, separationOfDuties: cfg?.on === true };
    });
  }
  async setSeparation(ctx: OrgContext, a: Actor, on: boolean) {
    return this.tx(ctx.orgId, a, async (tx) => {
      await tx.$executeRaw`INSERT INTO vendor_control_settings (organization_id, separation_of_duties, updated_by) VALUES (${ctx.orgId}::uuid, ${on}, ${a.userId}::uuid) ON CONFLICT (organization_id) DO UPDATE SET separation_of_duties = EXCLUDED.separation_of_duties, updated_by = EXCLUDED.updated_by, updated_at = now()`;
      await this.audit.record(tx, { organizationId: ctx.orgId, actorUserId: a.userId, actorType: "user", requestId: a.requestId ?? null, sourceIp: a.ip ?? null, action: "vendor.separation_changed", resourceType: "organization", resourceId: ctx.orgId, metadata: { separationOfDuties: on } });
      return { separationOfDuties: on };
    });
  }
  async setApprovers(ctx: OrgContext, a: Actor, step: string, userIds: string[]) {
    if (!(STEPS as readonly string[]).includes(step)) throw new BadRequestError("Unknown approval step.");
    const ids = [...new Set(userIds)].slice(0, 20);
    return this.tx(ctx.orgId, a, async (tx) => {
      if (ids.length) {
        const [ok] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM memberships WHERE organization_id = ${ctx.orgId}::uuid AND status::text = 'active' AND user_id = ANY(${ids}::uuid[])`;
        if ((ok?.n ?? 0) !== ids.length) throw new BadRequestError("Approvers must be active members of this organization.");
      }
      await tx.$executeRaw`DELETE FROM vendor_approvers WHERE organization_id = ${ctx.orgId}::uuid AND step = ${step}`;
      for (const id of ids) await tx.$executeRaw`INSERT INTO vendor_approvers (organization_id, step, user_id) VALUES (${ctx.orgId}::uuid, ${step}, ${id}::uuid)`;
      await this.audit.record(tx, { organizationId: ctx.orgId, actorUserId: a.userId, actorType: "user", requestId: a.requestId ?? null, sourceIp: a.ip ?? null, action: "vendor.approvers_changed", resourceType: "organization", resourceId: ctx.orgId, metadata: { step, count: ids.length } });
      return { step, userIds: ids };
    });
  }

  // ---------- links to the records of processing (the data inventory)
  private acts(tx: TenantTx, orgId: string) {
    return tx.$queryRaw<Act[]>`SELECT id, name, purpose, status, personal_data, recipients, vendors, transfers, retention FROM processing_activities WHERE organization_id = ${orgId}::uuid AND status <> 'ARCHIVED' ORDER BY name LIMIT 500`;
  }
  private view = (x: Act) => ({ id: x.id, name: x.name, purpose: x.purpose, status: x.status, personalData: arr(x.personal_data), transfers: x.transfers ?? "", retention: x.retention ?? "" });
  async dataLinks(ctx: OrgContext, a: Actor, vendorId: string) {
    return this.tx(ctx.orgId, a, async (tx) => {
      const [v] = await tx.$queryRaw<{ name: string }[]>`SELECT name FROM vendors WHERE organization_id = ${ctx.orgId}::uuid AND id = ${vendorId}::uuid`;
      if (!v) throw new NotFoundError("Vendor not found.");
      const links = new Set((await tx.$queryRaw<{ activity_id: string }[]>`SELECT activity_id FROM vendor_data_links WHERE organization_id = ${ctx.orgId}::uuid AND vendor_id = ${vendorId}::uuid`).map((r) => r.activity_id));
      const all = await this.acts(tx, ctx.orgId); const me = norm(v.name);
      const hit = (x: Act) => named(x).some((r) => { const n = norm(r); return n !== "" && me !== "" && (n === me || n.includes(me) || me.includes(n)); });
      return { linked: all.filter((x) => links.has(x.id)).map(this.view), suggested: all.filter((x) => !links.has(x.id) && hit(x)).map(this.view), others: all.filter((x) => !links.has(x.id) && !hit(x)).map((x) => ({ id: x.id, name: x.name })) };
    });
  }
  async link(ctx: OrgContext, a: Actor, vendorId: string, activityId: string) {
    await this.tx(ctx.orgId, a, async (tx) => {
      const [x] = await tx.$queryRaw<{ v: string; a: string }[]>`SELECT (SELECT name FROM vendors WHERE organization_id = ${ctx.orgId}::uuid AND id = ${vendorId}::uuid) AS v, (SELECT name FROM processing_activities WHERE organization_id = ${ctx.orgId}::uuid AND id = ${activityId}::uuid) AS a`;
      if (!x?.v || !x.a) throw new NotFoundError("Vendor or processing activity not found.");
      await tx.$executeRaw`INSERT INTO vendor_data_links (organization_id, vendor_id, activity_id, created_by) VALUES (${ctx.orgId}::uuid, ${vendorId}::uuid, ${activityId}::uuid, ${a.userId}::uuid) ON CONFLICT DO NOTHING`;
      await this.note(tx, ctx.orgId, a, vendorId, "data.linked", `Linked to processing activity “${x.a.slice(0, 120)}”`);
    });
  }
  async unlink(ctx: OrgContext, a: Actor, vendorId: string, activityId: string) {
    await this.tx(ctx.orgId, a, async (tx) => {
      const n = await tx.$executeRaw`DELETE FROM vendor_data_links WHERE organization_id = ${ctx.orgId}::uuid AND vendor_id = ${vendorId}::uuid AND activity_id = ${activityId}::uuid`;
      if (!n) throw new NotFoundError("That link doesn't exist.");
      await this.note(tx, ctx.orgId, a, vendorId, "data.unlinked", "Unlinked a processing activity");
    });
  }
  /** Recipients named in the records of processing that are not in the vendor register: the gap the register should close. */
  async unregistered(ctx: OrgContext, a: Actor) {
    return this.tx(ctx.orgId, a, async (tx) => {
      const vs = (await tx.$queryRaw<{ name: string }[]>`SELECT name FROM vendors WHERE organization_id = ${ctx.orgId}::uuid AND status <> 'OFFBOARDED'`).map((v) => norm(v.name)).filter(Boolean);
      const m = new Map<string, { name: string; activities: string[] }>();
      for (const x of await this.acts(tx, ctx.orgId)) for (const r of named(x)) {
        const n = norm(r); if (!n || vs.some((v) => v === n || n.includes(v) || v.includes(n))) continue;
        const e = m.get(n) ?? { name: r.trim(), activities: [] }; e.activities.push(x.name); m.set(n, e);
      }
      return { data: [...m.values()].slice(0, 50) };
    });
  }

  // ---------- PDF reports
  async orgPdf(ctx: OrgContext, a: Actor): Promise<Buffer> {
    const [d, al, un, org] = await Promise.all([
      this.tprm.dashboard(ctx, a), this.portal.alerts(ctx, a), this.unregistered(ctx, a),
      this.tx(ctx.orgId, a, (tx) => tx.$queryRaw<{ name: string }[]>`SELECT name FROM organizations WHERE id = ${ctx.orgId}::uuid`),
    ]);
    const today = new Date().toISOString().slice(0, 10), name = org[0]?.name ?? "";
    const pdf = new Pdf("Vendor risk report", `${name} - ${today}`);
    const k = d.kpis;
    pdf.h1("Vendor risk report"); pdf.p(`${name}. Counted from live vendor records on ${today}.`, { color: COLORS.muted });
    pdf.kpis([{ label: "Vendors", value: k.total }, { label: "Critical-risk vendors", value: k.critical, bad: true }, { label: "High-risk vendors", value: k.high, bad: true }, { label: "Waiting for approval", value: k.pendingApprovals },
      { label: "Open findings", value: k.openFindings, bad: true }, { label: "Fixes past target date", value: k.overdueFindings, bad: true }, { label: "Contracts ending in 60 days", value: k.contractsExpiringSoon }, { label: "Sub-processors pending", value: k.subprocessorsPending }]);
    pdf.h2("Vendors by risk level");
    pdf.bars(d.riskDistribution.map((r) => ({ label: r.level[0] + r.level.slice(1).toLowerCase(), n: r.count, color: r.level === "CRITICAL" || r.level === "HIGH" ? COLORS.danger : r.level === "MEDIUM" ? COLORS.caution : COLORS.good })));
    if (d.topRisk.length) { pdf.h2("Highest-risk vendors"); pdf.table(["Vendor", "Risk", "Score", "Biggest reason"], d.topRisk.map((t) => [t.name, t.level.toLowerCase(), String(t.score), t.topFactor]), [3, 1.2, 1, 5]); }
    if (al.data.length) { pdf.h2(`Needs attention (${al.total})`); pdf.table(["Priority", "Vendor", "What"], al.data.slice(0, 40).map((x) => [x.severity.toLowerCase(), x.vendor, x.detail ? `${x.title} (${x.detail})` : x.title]), [1.2, 3, 7]); }
    if (d.expiry.length) { pdf.h2("Contracts ending soon"); pdf.table(["Vendor", "Contract", "Ends", "Days left"], d.expiry.map((c) => [c.vendor, c.title, c.expiresAt ?? "", String(c.daysLeft ?? "")]), [3, 4, 2, 1.4]); }
    if (d.overdue.length) { pdf.h2("Findings past their target date"); pdf.table(["Vendor", "Finding", "Severity", "Target"], d.overdue.map((f) => [f.vendor, f.title, f.severity.toLowerCase(), f.targetDate ?? ""]), [3, 5, 1.5, 1.6]); }
    if (un.data.length) { pdf.h2("In your records of processing but not in the vendor register"); pdf.p("These recipients receive personal data according to your processing records. Add them as vendors so they are assessed.", { color: COLORS.muted }); pdf.table(["Recipient", "Named in"], un.data.map((u) => [u.name, u.activities.slice(0, 4).join(", ")]), [3, 6]); }
    return pdf.build();
  }

  async vendorPdf(ctx: OrgContext, a: Actor, vendorId: string): Promise<Buffer> {
    const p = await this.tprm.profile(ctx, a, vendorId);
    const [links, asm, ev, org] = await Promise.all([
      this.dataLinks(ctx, a, vendorId), this.portal.assessments(ctx, a, vendorId), this.portal.evidence(ctx, a, vendorId),
      this.tx(ctx.orgId, a, (tx) => tx.$queryRaw<{ name: string }[]>`SELECT name FROM organizations WHERE id = ${ctx.orgId}::uuid`),
    ]);
    const today = new Date().toISOString().slice(0, 10), v = p.vendor;
    const pdf = new Pdf(`Vendor profile: ${v.name}`, `${org[0]?.name ?? ""} - ${today}`);
    pdf.h1(v.name); pdf.p(`${v.service || "No description"}${v.country ? ` - ${v.country}` : ""}. Prepared ${today}.`, { color: COLORS.muted });
    pdf.kpis([{ label: "Risk level", value: p.risk.level.toLowerCase() }, { label: "Risk score", value: p.risk.score }, { label: "Criticality", value: v.criticality.toLowerCase() }, { label: "Onboarding", value: v.onboardingStatus.toLowerCase().replace("_", " ") }]);
    pdf.h2("Why this rating"); pdf.table(["Reason", "Points"], p.risk.factors.map((f) => [f.label, String(f.points)]), [8, 1.4]);
    if (v.dataTypes.length) pdf.p(`Data it handles: ${v.dataTypes.join(", ")}.`);
    if (links.linked.length) { pdf.h2("Processing activities it receives data for"); pdf.table(["Activity", "Data", "Transfers"], links.linked.map((x) => [x.name, x.personalData.join(", "), x.transfers]), [3, 4, 3]); }
    const open = p.findings.filter((f) => f.status === "OPEN" || f.status === "IN_PROGRESS");
    pdf.h2(`Open findings (${open.length})`); if (open.length) pdf.table(["Finding", "Severity", "Status", "Target"], open.map((f) => [f.title, f.severity.toLowerCase(), f.status.toLowerCase().replace("_", " "), f.targetDate ?? ""]), [6, 1.5, 1.6, 1.6]); else pdf.p("None.");
    pdf.h2("Contracts"); if (p.contracts.length) pdf.table(["Contract", "Type", "Status", "Ends", "Data clause", "Audit right"], p.contracts.map((c) => [c.title, c.kind, c.status.toLowerCase(), c.expiresAt ?? "", c.hasDataClause ? "yes" : "no", c.hasAuditRight ? "yes" : "no"]), [4, 1.2, 1.4, 1.6, 1.4, 1.4]); else pdf.p("None recorded.");
    pdf.h2("Sub-processors"); if (p.subprocessors.length) pdf.table(["Name", "Service", "Country", "Decision"], p.subprocessors.map((s) => [s.name, s.service, s.country, s.status.toLowerCase()]), [3, 4, 2, 1.8]); else pdf.p("None listed.");
    pdf.h2("Assessments"); if (asm.data.length) pdf.table(["Template", "Status", "Round", "Score", "Due"], asm.data.map((x) => [String(x.template), String(x.status).toLowerCase().replace("_", " "), String(x.round), x.score === null ? "" : String(x.score), String(x.dueDate ?? "")]), [4, 2.4, 1, 1, 1.6]); else pdf.p("None sent.");
    pdf.h2("Evidence"); if (ev.data.length) pdf.table(["Title", "Kind", "Valid until", "Status", "Scan"], ev.data.map((e) => [String(e.title), String(e.kind).toLowerCase().replace("_", " "), String(e.validUntil ?? ""), String(e.status).toLowerCase().replace("_", " "), e.scanEngine ? String(e.scanEngine) : e.hasFile ? "not recorded" : "link"]), [4, 2, 1.8, 1.8, 2]); else pdf.p("None.");
    pdf.h2("Approval"); if (p.approvals.length) pdf.table(["Step", "Status", "Decided by", "On", "Comment"], p.approvals.map((x) => [STEP_LABEL[x.step] ?? x.step, x.status.toLowerCase(), x.decidedBy ?? "", day(x.decidedAt), x.comment]), [2, 1.4, 2, 1.6, 4]); else pdf.p("No approval started.");
    pdf.h2("Recent activity"); pdf.table(["When", "What"], p.activity.slice(0, 25).map((x) => [day(x.at), x.detail]), [1.6, 9]);
    return pdf.build();
  }
}

import { createHash } from "node:crypto";
import { withTenant, type Db } from "../../database/index.js";
import { BadRequestError, NotFoundError } from "../../common/errors.js";
import { humanDate } from "../../common/dates.js";

/**
 * Automated compliance posture: checks evaluated from live ANTIMORA data (cookie scans, consent records,
 * DSR deadlines, records of processing, risks, DPIAs and findings) and linked to the starter framework
 * controls. Results are operational indicators, not legal conclusions or certification.
 */
export type CheckStatus = "PASS" | "WARN" | "FAIL" | "NOT_APPLICABLE";
export interface PostureCheck {
  code: string;
  area: "Cookies" | "Consent" | "Data subject requests" | "Records of processing" | "Risk management" | "Third parties" | "Breaches";
  title: string;
  status: CheckStatus;
  summary: string;
  details: string[];
  controls: string[];
  fix: string;
  /** "website": can be checked for one website on its own; "organization": always about the whole organization. */
  scope?: "website" | "organization";
}
export interface Posture {
  generatedAt: string;
  score: number | null;
  counts: Record<CheckStatus, number>;
  /** Active websites, so the page can offer a per-website view. */
  websites: { id: string; name: string }[];
  /** The website the checks were limited to, or null for all websites. */
  websiteId: string | null;
  checks: PostureCheck[];
}

const DAY = 86_400_000;
const list = (names: string[], max = 5) => names.slice(0, max).join(", ") + (names.length > max ? ` and ${names.length - max} more` : "");
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export class CompliancePostureService {
  constructor(private readonly db: Db) {}

  /** websiteId limits the website checks (cookies, consent records) to one website; the rest stay organization-wide. */
  async evaluate(orgId: string, userId: string, websiteId: string | null = null): Promise<Posture> {
    let websites: { id: string; name: string }[] = [];
    const checks = await withTenant(this.db, { organizationId: orgId, userId }, async (tx) => {
      const out: PostureCheck[] = [];
      const now = Date.now();
      websites = await tx.$queryRaw<{ id: string; name: string }[]>`
        SELECT id, name FROM websites WHERE organization_id = ${orgId}::uuid AND status = 'active' ORDER BY name`;
      if (websiteId && !websites.some((w) => w.id === websiteId)) throw new NotFoundError("Website not found.");

      // ------------------------------------------------------------------ cookies
      const sites = await tx.$queryRaw<{ id: string; name: string; last_scan: Date | null; last_mode: string | null; scheduled: boolean; violations: number; unclassified: number }[]>`
        SELECT w.id, w.name, s.started_at AS last_scan, s.scan_mode AS last_mode,
               EXISTS (SELECT 1 FROM cookie_scan_schedules cs WHERE cs.organization_id = w.organization_id AND cs.website_id = w.id AND cs.enabled) AS scheduled,
               (SELECT count(*)::int FROM cookie_inventory i WHERE i.organization_id = w.organization_id AND i.website_id = w.id AND i.archived_at IS NULL
                  AND i.set_before_consent AND i.category IN ('ANALYTICS', 'ADVERTISING')) AS violations,
               (SELECT count(*)::int FROM cookie_inventory i WHERE i.organization_id = w.organization_id AND i.website_id = w.id AND i.archived_at IS NULL
                  AND i.category = 'UNCLASSIFIED') AS unclassified
        FROM websites w
        LEFT JOIN LATERAL (
          SELECT started_at, scan_mode FROM cookie_scans c
          WHERE c.organization_id = w.organization_id AND c.website_id = w.id AND c.status = 'COMPLETED'
          ORDER BY started_at DESC LIMIT 1) s ON true
        WHERE w.organization_id = ${orgId}::uuid AND w.status = 'active' AND (${websiteId}::uuid IS NULL OR w.id = ${websiteId}::uuid)
        ORDER BY w.name`;
      const noSites = !sites.length;
      const scanned = sites.filter((s) => s.last_scan);

      {
        const bad = sites.filter((s) => s.violations > 0);
        const httpOnly = scanned.filter((s) => s.last_mode !== "BROWSER" && !s.violations);
        const never = sites.filter((s) => !s.last_scan);
        out.push({
          code: "COOKIE_PRECONSENT", area: "Cookies", title: "No tracking cookies before consent",
          controls: ["DPDP-OPS-02", "GDPR-OPS-02"], fix: "cookies",
          status: noSites ? "NOT_APPLICABLE" : bad.length ? "FAIL" : never.length || httpOnly.length ? "WARN" : "PASS",
          summary: noSites ? "No active websites."
            : bad.length ? `${plural(bad.reduce((n, s) => n + s.violations, 0), "analytics or advertising cookie")} set before consent on ${list(bad.map((s) => s.name))}.`
            : never.length ? `${plural(never.length, "website")} never scanned, so this cannot be confirmed.`
            : httpOnly.length ? "No violations found, but some websites only had a quick HTTP scan, which cannot see JavaScript cookies."
            : `No analytics or advertising cookies before consent on ${plural(sites.length, "website")}.`,
          details: [
            ...bad.map((s) => `${s.name}: ${plural(s.violations, "cookie")} set before consent`),
            ...never.map((s) => `${s.name}: not scanned yet`),
            ...httpOnly.map((s) => `${s.name}: last scan was HTTP-only; run a browser scan`),
          ],
        });
      }
      {
        const never = sites.filter((s) => !s.last_scan);
        const stale = scanned.filter((s) => now - new Date(s.last_scan!).getTime() > 30 * DAY);
        const unscheduled = sites.filter((s) => !s.scheduled);
        out.push({
          code: "COOKIE_MONITORING", area: "Cookies", title: "Websites scanned in the last 30 days",
          controls: ["DPDP-OPS-01", "GDPR-OPS-01", "PIMS-OPS-02"], fix: "cookies",
          status: noSites ? "NOT_APPLICABLE" : never.length ? "FAIL" : stale.length ? "WARN" : "PASS",
          summary: noSites ? "No active websites."
            : never.length ? `${plural(never.length, "website")} never scanned: ${list(never.map((s) => s.name))}.`
            : stale.length ? `${plural(stale.length, "website")} not scanned for over 30 days.`
            : `All ${plural(sites.length, "website")} scanned in the last 30 days${unscheduled.length ? `; ${unscheduled.length} without automatic scans` : ", with automatic scans"}.`,
          details: [
            ...stale.map((s) => `${s.name}: last scanned ${humanDate(s.last_scan!)}`),
            ...unscheduled.map((s) => `${s.name}: automatic scans are off`),
          ],
        });
      }
      {
        const withUnknown = sites.filter((s) => s.unclassified > 0);
        const total = withUnknown.reduce((n, s) => n + s.unclassified, 0);
        out.push({
          code: "COOKIE_CLASSIFIED", area: "Cookies", title: "Every cookie is classified",
          controls: ["DPDP-OPS-01", "GDPR-OPS-01"], fix: "cookies",
          status: !scanned.length ? "NOT_APPLICABLE" : total ? "WARN" : "PASS",
          summary: !scanned.length ? "No scanned websites yet." : total ? `${plural(total, "cookie")} still unclassified.` : "All discovered cookies have a category.",
          details: withUnknown.map((s) => `${s.name}: ${plural(s.unclassified, "unclassified cookie")}`),
        });
      }

      // ------------------------------------------------------------------ consent
      const purposes = await tx.$queryRaw<{ key: string; published: boolean }[]>`
        SELECT p.key, EXISTS (SELECT 1 FROM consent_versions v WHERE v.organization_id = p.organization_id AND v.purpose_id = p.id) AS published
        FROM consent_purposes p WHERE p.organization_id = ${orgId}::uuid AND p.status = 'active' ORDER BY p.key`;
      {
        const missing = purposes.filter((p) => !p.published);
        out.push({
          code: "CONSENT_NOTICES", area: "Consent", title: "Every consent purpose has published notice text",
          controls: ["DPDP-OPS-02", "GDPR-OPS-02"], fix: "consent",
          status: !purposes.length ? (noSites ? "NOT_APPLICABLE" : "FAIL") : missing.length ? "FAIL" : "PASS",
          summary: !purposes.length ? (noSites ? "No websites or consent purposes yet." : "Websites are registered but no consent purposes are defined.")
            : missing.length ? `${plural(missing.length, "purpose")} without published text: ${list(missing.map((p) => p.key))}.`
            : `${plural(purposes.length, "active purpose")}, all with published notice text.`,
          details: missing.map((p) => `${p.key}: publish the notice text visitors are asked to agree to`),
        });
      }
      {
        const rows = await tx.$queryRaw<{ total: number; withdrawals: number; grants: number }[]>`
          SELECT count(*)::int AS total,
                 count(*) FILTER (WHERE action = 'withdraw')::int AS withdrawals,
                 count(*) FILTER (WHERE action = 'grant')::int AS grants
          FROM consent_events WHERE organization_id = ${orgId}::uuid AND occurred_at >= now() - interval '30 days'
            AND (${websiteId}::uuid IS NULL OR website_id = ${websiteId}::uuid)`;
        const r = rows[0] ?? { total: 0, withdrawals: 0, grants: 0 };
        out.push({
          code: "CONSENT_RECORDS", area: "Consent", title: "Consent and withdrawals are being recorded",
          controls: ["DPDP-OPS-02", "GDPR-OPS-02"], fix: "consent",
          status: noSites ? "NOT_APPLICABLE" : r.total ? "PASS" : "WARN",
          summary: noSites ? "No active websites."
            : r.total ? `${plural(r.total, "consent decision")} recorded in the last 30 days, including ${plural(r.withdrawals, "withdrawal")}.`
            : "No consent decisions recorded in the last 30 days. Check that the banner is installed on your websites.",
          details: r.total ? [`Grants: ${r.grants}`, `Withdrawals: ${r.withdrawals}`, `Other decisions: ${r.total - r.grants - r.withdrawals}`] : [],
        });
      }

      // ------------------------------------------------------------------ data subject requests
      {
        const wf = await tx.$queryRaw<{ open_overdue: number; at_risk: number; met: number; closed_90: number }[]>`
          SELECT count(*) FILTER (WHERE completed_at IS NULL AND sla_status IN ('OVERDUE', 'BREACHED'))::int AS open_overdue,
                 count(*) FILTER (WHERE completed_at IS NULL AND sla_status = 'AT_RISK')::int AS at_risk,
                 count(*) FILTER (WHERE completed_at >= now() - interval '90 days' AND sla_status = 'MET')::int AS met,
                 count(*) FILTER (WHERE completed_at >= now() - interval '90 days')::int AS closed_90
          FROM dsr_workflows WHERE organization_id = ${orgId}::uuid`;
        const req = await tx.$queryRaw<{ total: number; overdue: number }[]>`
          SELECT count(*)::int AS total,
                 count(*) FILTER (WHERE due_at < now() AND status NOT IN ('COMPLETED', 'REJECTED', 'CANCELLED')
                   AND NOT EXISTS (SELECT 1 FROM dsr_workflows w WHERE w.organization_id = pr.organization_id AND w.request_id = pr.id))::int AS overdue
          FROM privacy_requests pr WHERE pr.organization_id = ${orgId}::uuid`;
        const w = wf[0] ?? { open_overdue: 0, at_risk: 0, met: 0, closed_90: 0 };
        const p = req[0] ?? { total: 0, overdue: 0 };
        const overdue = w.open_overdue + p.overdue;
        out.push({
          code: "DSR_DEADLINES", area: "Data subject requests", title: "Requests answered within the deadline",
          controls: ["DPDP-OPS-03", "GDPR-OPS-03", "PIMS-OPS-03"], fix: "dsr",
          status: !p.total ? "NOT_APPLICABLE" : overdue ? "FAIL" : w.at_risk ? "WARN" : "PASS",
          summary: !p.total ? "No data subject requests received yet."
            : overdue ? `${plural(overdue, "open request")} past the deadline.`
            : w.at_risk ? `${plural(w.at_risk, "request")} close to the deadline.`
            : "No open request is late.",
          details: [
            `Open past deadline: ${overdue}`,
            `Close to deadline: ${w.at_risk}`,
            w.closed_90 ? `Completed in the last 90 days: ${w.closed_90} (${Math.round((w.met / w.closed_90) * 100)}% on time)` : "No requests completed in the last 90 days",
          ],
        });
      }

      // ------------------------------------------------------------------ records of processing
      const acts = await tx.$queryRaw<{ name: string; status: string; retention: string | null; transfers: string | null }[]>`
        SELECT name, status, retention, transfers FROM processing_activities WHERE organization_id = ${orgId}::uuid ORDER BY name`;
      const active = acts.filter((a) => a.status === "ACTIVE");
      out.push({
        code: "ROPA", area: "Records of processing", title: "Records of processing are maintained",
        controls: ["DPDP-OPS-01", "GDPR-OPS-01", "PIMS-OPS-02"], fix: "compliance",
        status: active.length ? "PASS" : acts.length ? "WARN" : "FAIL",
        summary: active.length ? `${plural(active.length, "active processing activity", "active processing activities")} recorded.`
          : acts.length ? `${plural(acts.length, "processing activity", "processing activities")} recorded, but none is marked active.`
          : "No processing activities recorded.",
        details: acts.filter((a) => a.status !== "ACTIVE").map((a) => `${a.name}: ${a.status.toLowerCase().replace("_", " ")}`),
      });
      {
        const missing = active.filter((a) => !a.retention?.trim());
        out.push({
          code: "RETENTION", area: "Records of processing", title: "Retention is defined for every active activity",
          controls: ["DPDP-OPS-05", "PIMS-OPS-02"], fix: "compliance",
          status: !active.length ? "NOT_APPLICABLE" : missing.length ? "WARN" : "PASS",
          summary: !active.length ? "No active processing activities." : missing.length ? `${plural(missing.length, "activity", "activities")} without a retention period: ${list(missing.map((a) => a.name))}.` : "Every active activity has a retention period.",
          details: missing.map((a) => `${a.name}: add a retention period`),
        });
      }

      // ------------------------------------------------------------------ risk management
      const risks = await tx.$queryRaw<{ title: string; score: number; status: string; category: string }[]>`
        SELECT title, risk_score::int AS score, status, category FROM privacy_risks WHERE organization_id = ${orgId}::uuid ORDER BY risk_score DESC`;
      {
        const highOpen = risks.filter((r) => r.score >= 15 && r.status === "OPEN");
        const highTreating = risks.filter((r) => r.score >= 15 && r.status === "IN_TREATMENT");
        out.push({
          code: "HIGH_RISKS", area: "Risk management", title: "High privacy risks have a treatment",
          controls: ["DPDP-OPS-04", "GDPR-OPS-04", "PIMS-OPS-05"], fix: "compliance",
          status: !risks.length ? "WARN" : highOpen.length ? "FAIL" : highTreating.length ? "WARN" : "PASS",
          summary: !risks.length ? "The risk register is empty."
            : highOpen.length ? `${plural(highOpen.length, "high risk")} (score 15+) still open without treatment.`
            : highTreating.length ? `${plural(highTreating.length, "high risk")} in treatment.`
            : `${plural(risks.length, "risk")} recorded; no untreated high risks.`,
          details: [...highOpen, ...highTreating].map((r) => `${r.title}: score ${r.score}, ${r.status.toLowerCase().replace("_", " ")}`),
        });
      }
      {
        const dpias = await tx.$queryRaw<{ title: string; status: string }[]>`
          SELECT title, status FROM dpia_assessments WHERE organization_id = ${orgId}::uuid ORDER BY updated_at DESC`;
        const action = dpias.filter((d) => d.status === "REQUIRES_ACTION");
        const pending = dpias.filter((d) => d.status === "DRAFT" || d.status === "IN_REVIEW");
        out.push({
          code: "DPIA", area: "Risk management", title: "DPIAs completed with no open actions",
          controls: ["GDPR-OPS-04", "PIMS-OPS-05"], fix: "compliance",
          status: !dpias.length ? "WARN" : action.length ? "FAIL" : pending.length ? "WARN" : "PASS",
          summary: !dpias.length ? "No DPIAs recorded. Screen high-risk processing for a DPIA."
            : action.length ? `${plural(action.length, "DPIA")} ${action.length === 1 ? "requires" : "require"} action.`
            : pending.length ? `${plural(pending.length, "DPIA")} not yet approved.`
            : `${plural(dpias.length, "DPIA")}, all approved or closed.`,
          details: [...action, ...pending].map((d) => `${d.title}: ${d.status.toLowerCase().replace("_", " ")}`),
        });
      }
      {
        const findings = await tx.$queryRaw<{ title: string; severity: string; overdue: boolean }[]>`
          SELECT title, severity, (due_at IS NOT NULL AND due_at < now()) AS overdue
          FROM compliance_findings WHERE organization_id = ${orgId}::uuid AND status IN ('OPEN', 'IN_PROGRESS')
          ORDER BY due_at NULLS LAST`;
        const overdue = findings.filter((f) => f.overdue);
        const serious = findings.filter((f) => f.severity === "CRITICAL" || f.severity === "HIGH");
        out.push({
          code: "FINDINGS", area: "Risk management", title: "No overdue compliance findings",
          controls: ["DPDP-OPS-04", "GDPR-OPS-01", "PIMS-OPS-05"], fix: "compliance",
          status: overdue.length ? "FAIL" : serious.length ? "WARN" : "PASS",
          summary: overdue.length ? `${plural(overdue.length, "finding")} past the due date.`
            : serious.length ? `${plural(serious.length, "critical or high finding")} open.`
            : findings.length ? `${plural(findings.length, "open finding")}, none overdue or high severity.` : "No open findings.",
          details: [...overdue, ...serious.filter((f) => !f.overdue)].map((f) => `${f.title}: ${f.severity.toLowerCase()}${f.overdue ? ", overdue" : ""}`),
        });
      }
      {
        const transfers = acts.filter((a) => a.transfers?.trim());
        const openTransferRisks = risks.filter((r) => r.category === "CROSS_BORDER_TRANSFER" && r.status === "OPEN");
        out.push({
          code: "TRANSFERS", area: "Risk management", title: "Cross-border transfer risks are treated",
          controls: ["GDPR-OPS-05"], fix: "compliance",
          status: !transfers.length && !openTransferRisks.length ? "NOT_APPLICABLE" : openTransferRisks.length ? "WARN" : "PASS",
          summary: !transfers.length && !openTransferRisks.length ? "No international transfers recorded."
            : openTransferRisks.length ? `${plural(openTransferRisks.length, "cross-border transfer risk")} still open.`
            : `${plural(transfers.length, "activity", "activities")} with transfers documented; no open transfer risks.`,
          details: openTransferRisks.map((r) => `${r.title}: open`),
        });
      }
      {
        const open = await tx.$queryRaw<{ reference: string; title: string; overdue: number; unassessed: boolean }[]>`
          SELECT i.reference, i.title,
            (SELECT count(*)::int FROM breach_deadlines d WHERE d.incident_id = i.id AND d.met_at IS NULL AND NOT d.waived
               AND COALESCE(d.extended_to, d.due_at) < now()) AS overdue,
            (i.reportable IS NULL AND i.aware_at < now() - interval '24 hours') AS unassessed
          FROM breach_incidents i WHERE i.organization_id = ${orgId}::uuid AND i.stage NOT IN ('CLOSED', 'NOT_REPORTABLE')`;
        const [all] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM breach_incidents WHERE organization_id = ${orgId}::uuid`;
        const overdue = open.filter((b) => b.overdue > 0), unassessed = open.filter((b) => b.unassessed);
        out.push({
          code: "BREACHES", area: "Breaches", title: "Personal data breaches are reported on time",
          controls: ["DPDP-OPS-04"], fix: "breaches",
          status: !(all?.n ?? 0) ? "NOT_APPLICABLE" : overdue.length ? "FAIL" : unassessed.length ? "WARN" : "PASS",
          summary: !(all?.n ?? 0) ? "No breaches recorded."
            : overdue.length ? `${plural(overdue.length, "breach", "breaches")} past a reporting deadline.`
            : unassessed.length ? `${plural(unassessed.length, "breach", "breaches")} not assessed within 24 hours.`
            : open.length ? `${plural(open.length, "open breach", "open breaches")}, all within their deadlines.` : "Every recorded breach was handled.",
          details: [...overdue.map((b) => `${b.reference} ${b.title}: deadline missed`), ...unassessed.map((b) => `${b.reference} ${b.title}: not assessed`)],
        });
      }
      // ------------------------------------------------------------------ third parties (the vendor register and the records of processing)
      {
        const vs = await tx.$queryRaw<{ name: string; handles: boolean; agreement: string; critical_open: number; contracts_expired: number; review_over: boolean }[]>`
          SELECT v.name, (jsonb_array_length(vendor_all_data_types(v.id, v.data_types)) > 0) AS handles, v.agreement_status AS agreement,
                 (SELECT count(*)::int FROM vendor_findings f WHERE f.vendor_id = v.id AND f.status IN ('OPEN', 'IN_PROGRESS') AND f.severity = 'CRITICAL') AS critical_open,
                 (SELECT count(*)::int FROM vendor_contracts c WHERE c.vendor_id = v.id AND c.status = 'ACTIVE' AND c.expires_at < current_date) AS contracts_expired,
                 (v.last_reviewed_at IS NOT NULL AND v.last_reviewed_at + (v.review_every_months || ' months')::interval < now()) AS review_over
            FROM vendors v WHERE v.organization_id = ${orgId}::uuid AND v.status <> 'OFFBOARDED' ORDER BY v.name`;
        const names = vs.map((v) => v.name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()).filter(Boolean);
        const recipients = new Set<string>();
        for (const r of await tx.$queryRaw<{ r: string }[]>`SELECT DISTINCT r FROM (
            SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(recipients) = 'array' THEN recipients ELSE '[]'::jsonb END) AS r FROM processing_activities WHERE organization_id = ${orgId}::uuid AND status <> 'ARCHIVED'
            UNION ALL
            SELECT e->>'name' FROM processing_activities pa CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(pa.vendors) = 'array' THEN pa.vendors ELSE '[]'::jsonb END) e WHERE pa.organization_id = ${orgId}::uuid AND pa.status <> 'ARCHIVED') t WHERE r IS NOT NULL AND r <> ''`) {
          const n = r.r.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); if (n && !names.some((v) => v === n || n.includes(v) || v.includes(n))) recipients.add(r.r.trim());
        }
        const noContract = vs.filter((v) => v.handles && v.agreement !== "SIGNED"), critical = vs.filter((v) => v.critical_open > 0), expired = vs.filter((v) => v.contracts_expired > 0), late = vs.filter((v) => v.review_over);
        const missing = [...recipients];
        const bad = noContract.length + critical.length + expired.length;
        out.push({
          code: "VENDORS", area: "Third parties", title: "Vendors that handle personal data are under contract and reviewed",
          controls: [], fix: "vendor-risk",
          status: !vs.length && !missing.length ? "NOT_APPLICABLE" : !vs.length ? "WARN" : bad ? "FAIL" : late.length || missing.length ? "WARN" : "PASS",
          summary: !vs.length && !missing.length ? "No vendors recorded."
            : !vs.length ? `${plural(missing.length, "recipient")} named in your records of processing, but no vendors in the register.`
            : noContract.length ? `${plural(noContract.length, "vendor")} handling personal data without a signed agreement: ${list(noContract.map((v) => v.name))}.`
            : critical.length ? `${plural(critical.length, "vendor")} with an open critical finding: ${list(critical.map((v) => v.name))}.`
            : expired.length ? `${plural(expired.length, "vendor")} with an expired contract: ${list(expired.map((v) => v.name))}.`
            : late.length ? `${plural(late.length, "vendor")} overdue for review: ${list(late.map((v) => v.name))}.`
            : missing.length ? `${plural(missing.length, "recipient")} in your records of processing ${missing.length === 1 ? "is" : "are"} not in the vendor register.`
            : `${plural(vs.length, "vendor")}, all under contract and reviewed.`,
          details: [...noContract.map((v) => `${v.name}: no signed agreement`), ...critical.map((v) => `${v.name}: open critical finding`), ...expired.map((v) => `${v.name}: contract expired`), ...late.map((v) => `${v.name}: review overdue`), ...missing.map((m) => `${m}: named in your records of processing, not in the vendor register`)].slice(0, 30),
        });
      }
      const perWebsite = new Set(["COOKIE_PRECONSENT", "COOKIE_MONITORING", "COOKIE_CLASSIFIED", "CONSENT_RECORDS"]);
      return out.map((c) => ({ ...c, scope: perWebsite.has(c.code) ? ("website" as const) : ("organization" as const) }));
    });

    const counts: Record<CheckStatus, number> = { PASS: 0, WARN: 0, FAIL: 0, NOT_APPLICABLE: 0 };
    for (const c of checks) counts[c.status]++;
    const applicable = counts.PASS + counts.WARN + counts.FAIL;
    return {
      generatedAt: new Date().toISOString(),
      score: applicable ? Math.round(((counts.PASS + counts.WARN * 0.5) / applicable) * 100) : null,
      counts,
      checks,
      websites,
      websiteId,
    };
  }

  /**
   * Writes the automated results into an assessment: each framework control linked to at least one
   * applicable check gets the worst linked result, with a dated note, and every linked check is stored as
   * a SYSTEM_RECORD evidence item with a SHA-256 of its snapshot. Controls a person has assessed by hand
   * (status set and notes not starting with "[auto]") are never overwritten.
   */
  async applyToAssessment(orgId: string, userId: string, assessmentId: string) {
    const posture = await this.evaluate(orgId, userId);
    return withTenant(this.db, { organizationId: orgId, userId }, async (tx) => {
      const rows = await tx.$queryRaw<{ framework: string; status: string }[]>`
        SELECT framework, status FROM compliance_assessments WHERE organization_id = ${orgId}::uuid AND id = ${assessmentId}::uuid FOR UPDATE`;
      const assessment = rows[0];
      if (!assessment) throw new NotFoundError("Compliance assessment not found.");
      if (assessment.status === "COMPLETED") throw new BadRequestError("Completed assessments cannot be changed.");

      const controls = await tx.$queryRaw<{ control_code: string; title: string; auto_checks: string[] }[]>`
        SELECT control_code, title, auto_checks FROM privacy_framework_controls WHERE framework = ${assessment.framework} ORDER BY control_code`;
      const existing = await tx.$queryRaw<{ control_code: string; status: string; notes: string }[]>`
        SELECT control_code, status, notes FROM compliance_assessment_controls
        WHERE organization_id = ${orgId}::uuid AND assessment_id = ${assessmentId}::uuid`;
      const current = new Map(existing.map((e) => [e.control_code, e]));
      const when = posture.generatedAt;
      const updated: { controlCode: string; status: string }[] = [];
      const skipped: { controlCode: string; reason: string }[] = [];
      const evidenceFor = new Set<string>();

      for (const control of controls) {
        const linked = posture.checks.filter((c) => (c.controls.includes(control.control_code) || control.auto_checks.includes(`P:${c.code}`)) && c.status !== "NOT_APPLICABLE");
        if (!linked.length) { skipped.push({ controlCode: control.control_code, reason: "No automated check covers this control" }); continue; }
        const prev = current.get(control.control_code);
        if (prev && prev.status !== "NOT_ASSESSED" && !prev.notes.startsWith("[auto]")) {
          skipped.push({ controlCode: control.control_code, reason: "Assessed manually; left unchanged" });
          continue;
        }
        const status = linked.some((c) => c.status === "FAIL") ? "NOT_IMPLEMENTED" : linked.some((c) => c.status === "WARN") ? "PARTIALLY_IMPLEMENTED" : "IMPLEMENTED";
        const notes = [`[auto] Evaluated from live ANTIMORA data on ${when.slice(0, 16).replace("T", " ")} UTC:`, ...linked.map((c) => `- ${c.title}: ${c.status}. ${c.summary}`)].join("\n").slice(0, 3000);
        await tx.$executeRaw`
          INSERT INTO compliance_assessment_controls (organization_id, assessment_id, control_code, status, notes, updated_by)
          VALUES (${orgId}::uuid, ${assessmentId}::uuid, ${control.control_code}, ${status}, ${notes}, ${userId}::uuid)
          ON CONFLICT (organization_id, assessment_id, control_code)
          DO UPDATE SET status = EXCLUDED.status, notes = EXCLUDED.notes, updated_by = EXCLUDED.updated_by, updated_at = now()`;
        updated.push({ controlCode: control.control_code, status });
        for (const c of linked) evidenceFor.add(c.code);
      }

      let evidence = 0;
      for (const check of posture.checks.filter((c) => evidenceFor.has(c.code))) {
        const snapshot = JSON.stringify({ check, generatedAt: when, organizationId: orgId });
        const description = [`Status: ${check.status}. ${check.summary}`, ...check.details.map((d) => `- ${d}`), `Linked controls: ${check.controls.join(", ")}`].join("\n").slice(0, 3000);
        await tx.$executeRaw`
          INSERT INTO compliance_evidence (organization_id, title, description, evidence_type, sha256, captured_at, entity_type, entity_id, uploaded_by)
          VALUES (${orgId}::uuid, ${`Automated check: ${check.title}`.slice(0, 180)}, ${description}, 'SYSTEM_RECORD',
                  ${createHash("sha256").update(snapshot).digest("hex")}, ${new Date(when)}, 'ASSESSMENT', ${assessmentId}::uuid, ${userId}::uuid)`;
        evidence++;
      }
      await tx.$executeRaw`
        INSERT INTO compliance_activity_events (organization_id, entity_type, entity_id, actor_user_id, action, event_data)
        VALUES (${orgId}::uuid, 'assessment', ${assessmentId}::uuid, ${userId}::uuid, 'AUTO_EVALUATED',
                ${JSON.stringify({ score: posture.score, updated: updated.length, skipped: skipped.length, evidence })}::jsonb)`;
      return { score: posture.score, updated, skipped, evidence, generatedAt: when };
    });
  }
}

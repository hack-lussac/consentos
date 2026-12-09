import { withTenant, type Db, type TenantTx } from "../../database/index.js";
import { AppError, NotFoundError } from "../../common/errors.js";
import { resolvePublicTarget } from "./safe-target.js";
import { auditPageLimit, browserScannerAvailable, scannerInternals } from "./browser-scanner.js";
import { runSiteAudit, type AuditPhase, type Finding } from "./site-auditor.js";

const PHASES: AuditPhase[] = ["NO_ACTION", "REJECT", "GPC", "ACCEPT"];
const STALE_MINUTES = 20;
const KEEP_PER_WEBSITE = 20;

export interface AuditInput { origin: string; maxPages?: number; reject?: boolean; gpc?: boolean; accept?: boolean }

export class CookieAuditService {
  constructor(private readonly db: Db, private readonly runner = runSiteAudit) {}

  private tx<T>(orgId: string, userId: string | null, fn: (tx: TenantTx) => Promise<T>) {
    return withTenant(this.db, { organizationId: orgId, userId }, fn);
  }

  /** Starts an audit in the background and returns its id; poll get() for progress. */
  async start(orgId: string, userId: string, websiteId: string, input: AuditInput) {
    const target = new URL(input.origin);
    await resolvePublicTarget(target);
    if (!(await browserScannerAvailable()))
      throw new AppError(503, "browser_scanner_unavailable", "Site audits need the browser scanner. Install playwright-core and Chromium on the server.");
    if (!scannerInternals.slotFree()) throw new AppError(429, "scan_busy", "Another browser scan is running. Try again in a minute.");
    const opts = {
      maxPages: Math.min(auditPageLimit(), Math.max(1, input.maxPages ?? 10)),
      reject: input.reject ?? true, gpc: input.gpc ?? true, accept: input.accept ?? true,
    };
    const id = await this.tx(orgId, userId, async (tx) => {
      const site = await tx.website.findFirst({ where: { id: websiteId, organizationId: orgId, status: "active", origins: { some: { origin: target.origin } } }, select: { id: true } });
      if (!site) throw new NotFoundError("Website or registered origin not found.");
      await tx.$executeRaw`UPDATE cookie_audits SET status = 'FAILED', error = 'Stopped before it finished: the API stopped while the audit was running. Run it again.', completed_at = now()
        WHERE organization_id = ${orgId}::uuid AND status = 'RUNNING' AND started_at < now() - make_interval(mins => ${STALE_MINUTES})`;
      const [running] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM cookie_audits WHERE organization_id = ${orgId}::uuid AND status = 'RUNNING'`;
      if ((running?.n ?? 0) > 0) throw new AppError(409, "audit_running", "An audit is already running for this organization. Wait for it to finish.");
      const [row] = await tx.$queryRaw<{ id: string }[]>`
        INSERT INTO cookie_audits (organization_id, website_id, target_origin, max_pages, tests, created_by, progress_total)
        VALUES (${orgId}::uuid, ${websiteId}::uuid, ${target.origin}, ${opts.maxPages}, ${JSON.stringify(opts)}::jsonb, ${userId}::uuid, ${opts.maxPages})
        RETURNING id`;
      return row!.id;
    });
    void this.execute(orgId, userId, id, target.toString(), opts);
    // pageLimit tells the app when this server audits fewer pages than were asked for (small servers: 5).
    return { id, status: "RUNNING", maxPages: opts.maxPages, pageLimit: auditPageLimit() };
  }

  private async fail(orgId: string, userId: string | null, id: string, message: string) {
    await this.tx(orgId, userId, (tx) => tx.$executeRaw`UPDATE cookie_audits SET status = 'FAILED', error = ${message.slice(0, 300)}, completed_at = now() WHERE id = ${id}::uuid AND organization_id = ${orgId}::uuid`).catch(() => undefined);
  }

  /** Runs the browser audit and stores the result. Never throws: failures are written to the audit row. */
  async execute(orgId: string, userId: string | null, id: string, url: string, opts: { maxPages: number; reject: boolean; gpc: boolean; accept: boolean }) {
    let last = 0;
    try {
      const result = await this.runner(url, opts, (p) => {
        const now = Date.now();
        if (now - last < 1500) return;
        last = now;
        void this.tx(orgId, userId, (tx) => tx.$executeRaw`UPDATE cookie_audits SET phase = ${p.phase}, progress_done = ${p.done}, progress_total = ${p.total}
          WHERE id = ${id}::uuid AND organization_id = ${orgId}::uuid AND status = 'RUNNING'`).catch(() => undefined);
      });
      const count = (s: Finding["severity"]) => result.findings.filter((f) => f.severity === s).length;
      await this.tx(orgId, userId, async (tx) => {
        for (const f of result.findings) {
          await tx.$executeRaw`
            INSERT INTO cookie_audit_findings (organization_id, audit_id, phase, kind, severity, rule, name, host, vendor, category, page_url, detail)
            VALUES (${orgId}::uuid, ${id}::uuid, ${f.phase}, ${f.kind}, ${f.severity}, ${f.rule}, ${f.name}, ${f.host}, ${f.vendor}, ${f.category},
                    ${f.pageUrl.slice(0, 1000)}, ${JSON.stringify(f.detail)}::jsonb)`;
        }
        await tx.$executeRaw`
          UPDATE cookie_audits SET status = 'COMPLETED', completed_at = now(), phase = 'DONE', progress_done = progress_total,
            pages = ${JSON.stringify(result.pages)}::jsonb, accept_found = ${result.acceptFound}, reject_found = ${result.rejectFound},
            blocked_requests = ${result.blockedRequests}, violation_count = ${count("VIOLATION")}, warning_count = ${count("WARNING")}, info_count = ${count("INFO")}
          WHERE id = ${id}::uuid AND organization_id = ${orgId}::uuid`;
        await tx.$executeRaw`
          DELETE FROM cookie_audits WHERE organization_id = ${orgId}::uuid AND id IN (
            SELECT id FROM cookie_audits WHERE organization_id = ${orgId}::uuid
              AND website_id = (SELECT website_id FROM cookie_audits WHERE id = ${id}::uuid)
            ORDER BY started_at DESC OFFSET ${KEEP_PER_WEBSITE})`;
      });
    } catch (error) {
      await this.fail(orgId, userId, id, error instanceof Error ? error.message.split("\n")[0]! : "Audit failed.");
    }
  }

  list(orgId: string, userId: string, websiteId: string) {
    return this.tx(orgId, userId, (tx) => tx.$queryRaw`
      SELECT id, status, target_origin AS origin, max_pages AS "maxPages", jsonb_array_length(pages) AS "pageCount",
             violation_count AS "violationCount", warning_count AS "warningCount", info_count AS "infoCount",
             started_at AS "startedAt", completed_at AS "completedAt", error
      FROM cookie_audits WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid ORDER BY started_at DESC LIMIT ${KEEP_PER_WEBSITE}`);
  }

  async get(orgId: string, userId: string, auditId: string) {
    return this.tx(orgId, userId, async (tx) => {
      const [a] = await tx.$queryRaw<Record<string, unknown>[]>`
        SELECT a.id, a.website_id AS "websiteId", w.name AS "websiteName", a.status, a.target_origin AS origin, a.max_pages AS "maxPages", a.tests,
               a.phase, a.progress_done AS "progressDone", a.progress_total AS "progressTotal", a.pages, a.accept_found AS "acceptFound",
               a.reject_found AS "rejectFound", a.blocked_requests AS "blockedRequests", a.violation_count AS "violationCount",
               a.warning_count AS "warningCount", a.info_count AS "infoCount", a.error, a.started_at AS "startedAt", a.completed_at AS "completedAt",
               CASE WHEN a.status = 'RUNNING' AND a.started_at < now() - make_interval(mins => ${STALE_MINUTES}) THEN true ELSE false END AS stale
        FROM cookie_audits a JOIN websites w ON w.id = a.website_id
        WHERE a.organization_id = ${orgId}::uuid AND a.id = ${auditId}::uuid`;
      if (!a) throw new NotFoundError("Audit not found.");
      const byPhase = await tx.$queryRaw<{ phase: string | null; severity: string; n: number }[]>`
        SELECT phase, severity, count(*)::int AS n FROM cookie_audit_findings WHERE organization_id = ${orgId}::uuid AND audit_id = ${auditId}::uuid GROUP BY 1, 2`;
      const byKind = await tx.$queryRaw<{ kind: string; severity: string; n: number }[]>`
        SELECT kind, severity, count(*)::int AS n FROM cookie_audit_findings WHERE organization_id = ${orgId}::uuid AND audit_id = ${auditId}::uuid GROUP BY 1, 2`;
      const vendors = await tx.$queryRaw<{ vendor: string; category: string; kinds: string[]; beforeConsent: boolean; afterReject: boolean; withGpc: boolean }[]>`
        SELECT vendor, min(category) AS category, array_agg(DISTINCT kind) AS kinds,
               bool_or(phase = 'NO_ACTION' AND rule <> 'downloaded_not_run') AS "beforeConsent",
               bool_or(phase = 'REJECT' AND rule <> 'downloaded_not_run') AS "afterReject",
               bool_or(phase = 'GPC' AND rule <> 'downloaded_not_run') AS "withGpc"
        FROM cookie_audit_findings WHERE organization_id = ${orgId}::uuid AND audit_id = ${auditId}::uuid AND vendor IS NOT NULL AND kind <> 'COOKIE_RISK'
        GROUP BY vendor ORDER BY bool_or(severity = 'VIOLATION') DESC, vendor LIMIT 200`;
      const tests = a.tests as { reject?: boolean; gpc?: boolean; accept?: boolean };
      const ran: Record<AuditPhase, boolean> = { NO_ACTION: true, REJECT: !!tests.reject, GPC: !!tests.gpc, ACCEPT: !!tests.accept };
      const phases = PHASES.map((phase) => {
        const n = (sev: string) => byPhase.find((r) => r.phase === phase && r.severity === sev)?.n ?? 0;
        const violations = n("VIOLATION"), warnings = n("WARNING");
        const noButton = (phase === "REJECT" && a.rejectFound === false) || (phase === "ACCEPT" && a.acceptFound === false);
        const verdict = !ran[phase] ? "NOT_RUN" : a.status !== "COMPLETED" ? "PENDING" : noButton ? "NO_BUTTON"
          : phase === "ACCEPT" ? "INFO" : violations ? "FAIL" : warnings ? "REVIEW" : "PASS";
        return { phase, verdict, violations, warnings, info: n("INFO") };
      });
      const kinds = [...new Set(byKind.map((r) => r.kind))].map((kind) => ({
        kind, violations: byKind.find((r) => r.kind === kind && r.severity === "VIOLATION")?.n ?? 0,
        warnings: byKind.find((r) => r.kind === kind && r.severity === "WARNING")?.n ?? 0,
        info: byKind.find((r) => r.kind === kind && r.severity === "INFO")?.n ?? 0,
      }));
      return { ...a, phases, kinds, vendors };
    });
  }

  findings(orgId: string, userId: string, auditId: string, q: { severity?: string | undefined; kind?: string | undefined; phase?: string | undefined }) {
    return this.tx(orgId, userId, (tx) => tx.$queryRaw<Record<string, unknown>[]>`
      SELECT id, phase, kind, severity, rule, name, host, vendor, category, page_url AS "pageUrl", detail
      FROM cookie_audit_findings
      WHERE organization_id = ${orgId}::uuid AND audit_id = ${auditId}::uuid
        AND (${q.severity ?? null}::text IS NULL OR severity = ${q.severity ?? null})
        AND (${q.kind ?? null}::text IS NULL OR kind = ${q.kind ?? null})
        AND (${q.phase ?? null}::text IS NULL OR phase = ${q.phase ?? null})
      ORDER BY CASE severity WHEN 'VIOLATION' THEN 0 WHEN 'WARNING' THEN 1 ELSE 2 END, phase NULLS LAST, kind, name
      LIMIT 3000`);
  }

  async exportCsv(orgId: string, userId: string, auditId: string) {
    const a = await this.get(orgId, userId, auditId) as Record<string, unknown>;
    const rows = await this.findings(orgId, userId, auditId, {});
    const cell = (v: unknown) => {
      let s = v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
      if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
      return `"${s.replace(/"/g, '""')}"`;
    };
    const out = [["severity", "test", "type", "rule", "name", "host", "vendor", "category", "page", "detail"].map(cell).join(",")];
    for (const f of rows) out.push([f.severity, f.phase ?? "", f.kind, f.rule, f.name, f.host, f.vendor ?? "", f.category, f.pageUrl, f.detail].map(cell).join(","));
    return { fileName: `cookie-audit-${String(a.origin).replace(/^https?:\/\//, "").replace(/[^a-z0-9.-]+/gi, "-")}-${String(a.id).slice(0, 8)}.csv`, body: out.join("\r\n") + "\r\n" };
  }
}

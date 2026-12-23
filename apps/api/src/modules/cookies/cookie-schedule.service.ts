import { driftCounts } from "./cookie-sense.js";
import { withTenant, type Db } from "../../database/index.js";
import { NotFoundError } from "../../common/errors.js";
import type { EmailSender } from "../notifications/index.js";
import type { CookieService } from "./cookie.service.js";

export type Frequency = "DAILY" | "WEEKLY";

export interface ScanChanges {
  scanId: string;
  previousScanId: string | null;
  added: { name: string; domain: string; category: string }[];
  removed: { name: string; domain: string; category: string }[];
  newViolations: { name: string; domain: string; category: string }[];
  unclassified: number;
}

type Due = { website_id: string; origin: string; frequency: Frequency; notify_emails: boolean; website_name: string; org_name: string };

/** Scheduled scans, change detection between scans, and alerts. */
interface Signals { withdrawalFailed: boolean; newTrackers: string[]; drift: { added: number; removed: number; changed: number; fingerprint: string } | null }

export class CookieScheduleService {
  constructor(private readonly db: Db) {}

  // --------------------------------------------------------------------------- schedule settings

  async getSchedule(orgId: string, userId: string, websiteId: string) {
    const rows = await withTenant(this.db, { organizationId: orgId, userId }, (tx) => tx.$queryRaw<Record<string, unknown>[]>`
      SELECT website_id AS "websiteId", origin, frequency, enabled, notify_emails AS "notifyEmails",
             next_run_at AS "nextRunAt", last_run_at AS "lastRunAt", last_scan_id AS "lastScanId", last_error AS "lastError"
      FROM cookie_scan_schedules WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid`);
    return rows[0] ?? null;
  }

  async saveSchedule(orgId: string, userId: string, websiteId: string, input: { origin: string; frequency: Frequency; enabled: boolean; notifyEmails: boolean }) {
    const origin = new URL(input.origin).origin;
    return withTenant(this.db, { organizationId: orgId, userId }, async (tx) => {
      const site = await tx.website.findFirst({ where: { id: websiteId, organizationId: orgId, status: "active", origins: { some: { origin } } }, select: { id: true } });
      if (!site) throw new NotFoundError("Website or registered origin not found.");
      // Run soon after (re-)enabling or changing what is scanned; otherwise keep the current timing.
      await tx.$executeRaw`
        INSERT INTO cookie_scan_schedules (organization_id, website_id, origin, frequency, enabled, notify_emails, next_run_at, created_by)
        VALUES (${orgId}::uuid, ${websiteId}::uuid, ${origin}, ${input.frequency}, ${input.enabled}, ${input.notifyEmails}, now() + interval '1 minute', ${userId}::uuid)
        ON CONFLICT (organization_id, website_id) DO UPDATE SET
          next_run_at = CASE WHEN EXCLUDED.enabled AND (NOT cookie_scan_schedules.enabled OR cookie_scan_schedules.origin <> EXCLUDED.origin
                                                        OR cookie_scan_schedules.frequency <> EXCLUDED.frequency)
                             THEN now() + interval '1 minute' ELSE cookie_scan_schedules.next_run_at END,
          origin = EXCLUDED.origin, frequency = EXCLUDED.frequency, enabled = EXCLUDED.enabled,
          notify_emails = EXCLUDED.notify_emails, last_error = CASE WHEN EXCLUDED.enabled THEN cookie_scan_schedules.last_error ELSE NULL END,
          updated_at = now()`;
      return { saved: true };
    }).then(() => this.getSchedule(orgId, userId, websiteId));
  }

  // --------------------------------------------------------------------------- changes + alerts

  /** Compares a completed scan with the previous completed scan of the same website. */
  async scanChanges(orgId: string, userId: string | null, websiteId: string, scanId: string): Promise<ScanChanges> {
    return withTenant(this.db, { organizationId: orgId, userId }, async (tx) => {
      const scans = await tx.$queryRaw<{ id: string; started_at: Date }[]>`
        SELECT id, started_at FROM cookie_scans
        WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid AND id = ${scanId}::uuid AND status = 'COMPLETED'`;
      const scan = scans[0];
      if (!scan) throw new NotFoundError("Completed scan not found.");
      const prev = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM cookie_scans
        WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid AND status = 'COMPLETED'
          AND started_at < ${scan.started_at} ORDER BY started_at DESC LIMIT 1`;
      const previousScanId = prev[0]?.id ?? null;
      type Row = { name: string; domain: string; category: string };
      const added = previousScanId ? await tx.$queryRaw<Row[]>`
        SELECT r.cookie_name AS name, r.domain, r.category::text AS category FROM cookie_scan_results r
        WHERE r.organization_id = ${orgId}::uuid AND r.scan_id = ${scanId}::uuid
          AND NOT EXISTS (SELECT 1 FROM cookie_scan_results p WHERE p.organization_id = r.organization_id AND p.scan_id = ${previousScanId}::uuid
                          AND p.cookie_name = r.cookie_name AND p.domain = r.domain)
        ORDER BY r.cookie_name LIMIT 200` : [];
      const removed = previousScanId ? await tx.$queryRaw<Row[]>`
        SELECT p.cookie_name AS name, p.domain, p.category::text AS category FROM cookie_scan_results p
        WHERE p.organization_id = ${orgId}::uuid AND p.scan_id = ${previousScanId}::uuid
          AND NOT EXISTS (SELECT 1 FROM cookie_scan_results r WHERE r.organization_id = p.organization_id AND r.scan_id = ${scanId}::uuid
                          AND r.cookie_name = p.cookie_name AND r.domain = p.domain)
        ORDER BY p.cookie_name LIMIT 200` : [];
      // Current category from the inventory, so reclassifying a cookie updates the result.
      const newViolations = await tx.$queryRaw<Row[]>`
        SELECT r.cookie_name AS name, r.domain, i.category::text AS category
        FROM cookie_scan_results r JOIN cookie_inventory i ON i.id = r.cookie_id AND i.organization_id = r.organization_id
        WHERE r.organization_id = ${orgId}::uuid AND r.scan_id = ${scanId}::uuid AND r.set_before_consent
          AND i.category IN ('ANALYTICS', 'ADVERTISING')
          AND (${previousScanId}::uuid IS NULL OR NOT EXISTS (
            SELECT 1 FROM cookie_scan_results p JOIN cookie_inventory pi ON pi.id = p.cookie_id AND pi.organization_id = p.organization_id
            WHERE p.organization_id = r.organization_id AND p.scan_id = ${previousScanId}::uuid AND p.set_before_consent
              AND p.cookie_name = r.cookie_name AND p.domain = r.domain AND pi.category IN ('ANALYTICS', 'ADVERTISING')))
        ORDER BY r.cookie_name LIMIT 200`;
      const unclassified = await tx.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM cookie_inventory
        WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid AND archived_at IS NULL AND category = 'UNCLASSIFIED'`;
      return { scanId, previousScanId, added, removed, newViolations, unclassified: unclassified[0]?.n ?? 0 };
    });
  }

  listAlerts(orgId: string, userId: string, websiteId: string | null, includeAcknowledged: boolean) {
    return withTenant(this.db, { organizationId: orgId, userId }, (tx) => tx.$queryRaw`
      SELECT a.id, a.website_id AS "websiteId", w.name AS "websiteName", a.scan_id AS "scanId", a.severity, a.summary, a.details,
             a.created_at AS "createdAt", a.acknowledged_at AS "acknowledgedAt"
      FROM cookie_scan_alerts a JOIN websites w ON w.id = a.website_id AND w.organization_id = a.organization_id
      WHERE a.organization_id = ${orgId}::uuid
        AND (${websiteId}::uuid IS NULL OR a.website_id = ${websiteId}::uuid)
        AND (${includeAcknowledged} OR a.acknowledged_at IS NULL)
      ORDER BY a.created_at DESC LIMIT 50`);
  }

  async acknowledgeAlert(orgId: string, userId: string, alertId: string) {
    const rows = await withTenant(this.db, { organizationId: orgId, userId }, (tx) => tx.$queryRaw<{ id: string }[]>`
      UPDATE cookie_scan_alerts SET acknowledged_at = now(), acknowledged_by = ${userId}::uuid
      WHERE id = ${alertId}::uuid AND organization_id = ${orgId}::uuid AND acknowledged_at IS NULL RETURNING id`);
    if (!rows.length) throw new NotFoundError("Alert not found or already acknowledged.");
  }

  // --------------------------------------------------------------------------- scheduler (worker)

  async dueOrganizationIds(now = new Date()): Promise<string[]> {
    const rows = await this.db.$queryRaw<{ organization_id: string }[]>`SELECT organization_id FROM cookie_scan_due_organization_ids(${now})`;
    return rows.map((r) => r.organization_id);
  }

  /**
   * Claims and runs every due schedule of one organization. Claiming moves next_run_at forward in the
   * same statement, so two workers never run the same schedule twice.
   */
  async runDue(orgId: string, cookies: CookieService, email: EmailSender, publicWebUrl: string, log: (msg: string) => void) {
    const due = await withTenant(this.db, { organizationId: orgId, userId: null }, (tx) => tx.$queryRaw<Due[]>`
      WITH claimed AS (
        UPDATE cookie_scan_schedules s SET
          next_run_at = now() + CASE s.frequency WHEN 'DAILY' THEN interval '1 day' ELSE interval '7 days' END,
          last_run_at = now(), updated_at = now()
        WHERE s.organization_id = ${orgId}::uuid AND s.enabled AND s.next_run_at <= now()
        RETURNING s.website_id, s.origin, s.frequency, s.notify_emails)
      SELECT c.website_id, c.origin, c.frequency, c.notify_emails, w.name AS website_name, o.name AS org_name
      FROM claimed c JOIN websites w ON w.id = c.website_id AND w.organization_id = ${orgId}::uuid
      JOIN organizations o ON o.id = ${orgId}::uuid`);

    for (const item of due) {
      let scanId: string | null = null;
      try {
        const result = await cookies.scan(orgId, null, item.website_id, item.origin, "auto");
        scanId = result.id;
        const changes = await this.scanChanges(orgId, null, item.website_id, scanId);
        const alert = await this.recordAlert(orgId, item.website_id, scanId, changes, await this.signals(orgId, item.website_id, scanId));
        await this.finishRun(orgId, item.website_id, scanId, null);
        log(`scan ${item.website_name}: ${result.cookieCount} cookies, ${changes.added.length} new, ${changes.removed.length} removed, ${changes.newViolations.length} new violations`);
        if (alert && item.notify_emails) await this.emailAlert(orgId, item, alert, email, publicWebUrl, log);
      } catch (error) {
        const message = error instanceof Error ? error.message.slice(0, 300) : "Scheduled scan failed.";
        const before = await this.lastError(orgId, item.website_id).catch(() => null);
        await this.finishRun(orgId, item.website_id, scanId, message).catch(() => undefined);
        log(`scan ${item.website_name} FAILED: ${message}`);
        // Tell the people who manage the site once, when scanning starts failing, so a broken schedule is not silent.
        if (!before && item.notify_emails) await this.emailFailure(orgId, item, message, email, publicWebUrl, log);
      }
    }
    return due.length;
  }

  private async lastError(orgId: string, websiteId: string): Promise<string | null> {
    const [r] = await withTenant(this.db, { organizationId: orgId, userId: null }, (tx) => tx.$queryRaw<{ e: string | null }[]>`
      SELECT last_error AS e FROM cookie_scan_schedules WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid`);
    return r?.e ?? null;
  }

  /** One email when automatic scans start failing; the page shows the error until a scan works again. */
  private async emailFailure(orgId: string, item: Due, message: string, email: EmailSender, publicWebUrl: string, log: (msg: string) => void) {
    const recipients = await withTenant(this.db, { organizationId: orgId, userId: null }, (tx) => tx.$queryRaw<{ email: string; name: string }[]>`
      SELECT DISTINCT u.email::text AS email, u.display_name AS name
      FROM memberships m JOIN users u ON u.id = m.user_id
      JOIN role_permissions rp ON rp.organization_id = m.organization_id AND rp.role_id = m.role_id
      WHERE m.organization_id = ${orgId}::uuid AND m.status = 'active' AND rp.permission_key = 'website:manage' LIMIT 25`);
    for (const r of recipients) {
      try {
        await email.send({ template: "breach_notice", to: r.email, data: { name: r.name, orgName: item.org_name, subject: `Automatic cookie scan failed: ${item.website_name}`,
          body: `The automatic cookie scan of ${item.website_name} (${item.origin}) failed, so your cookie list and policy are not being kept up to date.\n\nReason: ${message}\n\nWe will keep trying on schedule and will not email again until a scan works and then fails again. Open Cookies to check the address or run a scan by hand: ${publicWebUrl.replace(/\/+$/, "")}/` } });
      } catch (error) {
        log(`failure email to ${r.email} failed: ${error instanceof Error ? error.message : "unknown error"}`);
      }
    }
  }

  private async finishRun(orgId: string, websiteId: string, scanId: string | null, error: string | null) {
    await withTenant(this.db, { organizationId: orgId, userId: null }, (tx) => tx.$executeRaw`
      UPDATE cookie_scan_schedules SET last_scan_id = COALESCE(${scanId}::uuid, last_scan_id), last_error = ${error}, updated_at = now()
      WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid`);
  }

  /**
   * What else a scheduled scan found that deserves an alert: consent withdrawal that stopped working, new trackers before consent,
   * and a published cookie policy that no longer matches the cookies. The same policy drift is reported once, not on every scan.
   */
  private async signals(orgId: string, websiteId: string, scanId: string): Promise<Signals> {
    return withTenant(this.db, { organizationId: orgId, userId: null }, async (tx) => {
      const [now] = await tx.$queryRaw<{ result: string | null }[]>`SELECT withdrawal_result AS result FROM cookie_scans WHERE id = ${scanId}::uuid AND organization_id = ${orgId}::uuid`;
      const [prev] = await tx.$queryRaw<{ result: string | null }[]>`
        SELECT withdrawal_result AS result FROM cookie_scans WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid AND status = 'COMPLETED'
          AND withdrawal_result IS NOT NULL AND id <> ${scanId}::uuid ORDER BY started_at DESC LIMIT 1`;
      const trackers = await tx.$queryRaw<{ vendor: string | null; name: string }[]>`
        SELECT vendor, name FROM tracker_inventory WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid AND first_scan_id = ${scanId}::uuid
          AND set_before_consent AND category IN ('ANALYTICS','ADVERTISING') AND archived_at IS NULL LIMIT 20`;
      const [ver] = await tx.$queryRaw<{ cookies: { name: string; domain: string; path: string; category: string }[] }[]>`
        SELECT cookies FROM cookie_policy_versions WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid ORDER BY version DESC LIMIT 1`;
      let drift: Signals["drift"] = null;
      if (ver) {
        const cur = await tx.$queryRaw<{ name: string; domain: string; path: string; category: string }[]>`
          SELECT cookie_name AS name, domain, cookie_path AS path, category::text AS category FROM cookie_inventory
          WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid AND archived_at IS NULL LIMIT 2000`;
        const d = driftCounts(ver.cookies, cur);
        if (d.added + d.removed + d.changed > 0) {
          const [lastAlert] = await tx.$queryRaw<{ fp: string | null }[]>`
            SELECT details->'drift'->>'fingerprint' AS fp FROM cookie_scan_alerts
            WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid AND details->'drift' IS NOT NULL ORDER BY created_at DESC LIMIT 1`;
          if (lastAlert?.fp !== d.fingerprint) drift = d;
        }
      }
      return { withdrawalFailed: now?.result === "FAILED" && prev?.result !== "FAILED", newTrackers: trackers.map((t) => t.vendor ?? t.name), drift };
    });
  }

  /** Stores an alert when the scan found something worth a person's attention. */
  private async recordAlert(orgId: string, websiteId: string, scanId: string, c: ScanChanges, x: Signals = { withdrawalFailed: false, newTrackers: [], drift: null }) {
    const parts: string[] = [];
    if (x.withdrawalFailed) parts.push("tracking continues after consent is withdrawn");
    if (x.newTrackers.length) parts.push(`${x.newTrackers.length} new tracker${x.newTrackers.length === 1 ? "" : "s"} load before consent (${x.newTrackers.slice(0, 3).join(", ")})`);
    if (c.newViolations.length) parts.push(`${c.newViolations.length} new cookie${c.newViolations.length === 1 ? "" : "s"} set before consent`);
    if (c.added.length) parts.push(`${c.added.length} new cookie${c.added.length === 1 ? "" : "s"}`);
    if (c.removed.length) parts.push(`${c.removed.length} removed`);
    if (x.drift) parts.push(`your published cookie policy is out of date (${x.drift.added} new, ${x.drift.removed} gone, ${x.drift.changed} regrouped)`);
    if (!parts.length) return null;
    if (c.unclassified) parts.push(`${c.unclassified} unclassified`);
    const severity = c.newViolations.length || x.withdrawalFailed || x.newTrackers.length ? "HIGH" : "INFO";
    const summary = parts.join(", ");
    const details = { added: c.added, removed: c.removed, newViolations: c.newViolations, unclassified: c.unclassified, previousScanId: c.previousScanId, withdrawalFailed: x.withdrawalFailed, newTrackers: x.newTrackers, drift: x.drift };
    await withTenant(this.db, { organizationId: orgId, userId: null }, (tx) => tx.$executeRaw`
      INSERT INTO cookie_scan_alerts (organization_id, website_id, scan_id, severity, summary, details)
      VALUES (${orgId}::uuid, ${websiteId}::uuid, ${scanId}::uuid, ${severity}, ${summary}, ${JSON.stringify(details)}::jsonb)`);
    return { severity, summary, changes: c };
  }

  private async emailAlert(orgId: string, item: Due, alert: { severity: string; summary: string; changes: ScanChanges }, email: EmailSender, publicWebUrl: string, log: (msg: string) => void) {
    const recipients = await withTenant(this.db, { organizationId: orgId, userId: null }, (tx) => tx.$queryRaw<{ email: string; name: string }[]>`
      SELECT DISTINCT u.email::text AS email, u.display_name AS name
      FROM memberships m
      JOIN users u ON u.id = m.user_id
      JOIN role_permissions rp ON rp.organization_id = m.organization_id AND rp.role_id = m.role_id
      WHERE m.organization_id = ${orgId}::uuid AND m.status = 'active' AND rp.permission_key = 'website:manage'
      LIMIT 25`);
    const names = (rows: { name: string }[]) => rows.slice(0, 10).map((r) => r.name).join(", ");
    for (const r of recipients) {
      try {
        await email.send({
          template: "cookie_scan_alert",
          to: r.email,
          data: {
            name: r.name,
            orgName: item.org_name,
            websiteName: item.website_name,
            severity: alert.severity,
            summary: alert.summary,
            newViolations: names(alert.changes.newViolations) || alert.summary,
            added: names(alert.changes.added),
            link: `${publicWebUrl}/`,
          },
        });
      } catch (error) {
        log(`alert email to ${r.email} failed: ${error instanceof Error ? error.message : "unknown error"}`);
      }
    }
  }
}

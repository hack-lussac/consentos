import { loadConfig } from "../../config/env.js";
import { createDb, type Db } from "../../database/index.js";
import { AuditService } from "../audit/index.js";
import { ConsoleEmailSender, ResendEmailSender } from "../notifications/index.js";
import { backupDue, runBackup, settingsFrom } from "../backups/index.js";
import { ContactProtector } from "./breach.crypto.js";
import { BreachService } from "./breach.service.js";
import { BreachWatchService } from "./watch.service.js";
import { BreachActionReminders } from "./response-reminders.js";
// eslint-disable-next-line consentos/module-boundaries
import { DiscoveryService } from "../discovery/discovery.service.js";
// eslint-disable-next-line consentos/module-boundaries
import { VendorService } from "../vendors/vendor.service.js";
import { VendorPortalService } from "../vendors/index.js";
// eslint-disable-next-line consentos/module-boundaries
import { TrainingService } from "../training/training.service.js";
// eslint-disable-next-line consentos/module-boundaries
import { AutomationService } from "../automation/automation.service.js";
import { AuditPackService, BoardPackService, ReportScheduleService } from "../auditpack/index.js";
import { ComplianceAutoService } from "../compliance/index.js";
import { CompliancePostureService } from "../compliance/index.js";
// eslint-disable-next-line consentos/module-boundaries
import { DpdpService } from "../dpdp/dpdp.service.js";

/**
 * Breach deadline worker: reminders (24 h left, 6 h left, daily when overdue), continues large people
 * notices, and removes contact details 90 days after closure.
 *   pnpm --filter @consentos/api worker:breach               # checks every 5 minutes
 *   BREACH_WORKER_ONCE=1 pnpm --filter @consentos/api worker:breach   # single run (cron)
 */
const config = loadConfig();
if (config.email.transport === "capture") throw new Error("Capture email transport cannot be used by the breach worker.");
const db: Db = createDb(config.databaseUrl, { maxConnections: 2 });
const email = config.email.transport === "resend"
  ? new ResendEmailSender(config.email.from, config.email.resendApiKey ?? "")
  : new ConsoleEmailSender({ info: () => undefined } as never);
const service = new BreachService(db, new AuditService(db), email,
  new ContactProtector(config.consent.subjectRefKey, config.dsrEvidence.encryptionKeyBase64), { publicWebUrl: config.publicWebUrl });
const response = new BreachActionReminders(db, { email, publicWebUrl: config.publicWebUrl });
// Breach alerts: each organization's website, account and leak checks run when they are due.
const watch = new BreachWatchService(db, new AuditService(db), email,
  new ContactProtector(config.consent.subjectRefKey, config.dsrEvidence.encryptionKeyBase64), service, { publicWebUrl: config.publicWebUrl });
// Data discovery: scheduled scans of each organization's databases and websites.
const discovery = new DiscoveryService(db, new AuditService(db), { email, publicWebUrl: config.publicWebUrl, warn: (m) => process.stdout.write(`${new Date().toISOString()} breach-worker ${m}\n`) });
const vendors = new VendorService(db, new AuditService(db), { email, publicWebUrl: config.publicWebUrl, warn: (m) => process.stdout.write(`${new Date().toISOString()} breach-worker ${m}\n`) });
const vendorAlerts = new VendorPortalService(db, new AuditService(db), { email, publicWebUrl: config.publicWebUrl, warn: (m) => process.stdout.write(`${new Date().toISOString()} breach-worker ${m}\n`) });
const training = new TrainingService(db, new AuditService(db), { email, publicWebUrl: config.publicWebUrl, warn: (m) => process.stdout.write(`${new Date().toISOString()} breach-worker ${m}\n`) });
const automation = new AutomationService(db, new AuditService(db), {
  email, publicWebUrl: config.publicWebUrl, emailTransport: config.email.transport, publicApiUrl: process.env.PUBLIC_API_URL ?? `http://localhost:${process.env.PORT ?? 4000}`,
  alertEmail: process.env.ALERT_EMAIL || null, vendors, dpdp: new DpdpService(db, new AuditService(db), null, { publicWebUrl: config.publicWebUrl }),
  warn: (m) => process.stdout.write(`${new Date().toISOString()} breach-worker ${m}\n`),
});
const complianceAuto = new ComplianceAutoService(db, new CompliancePostureService(db), { email, publicWebUrl: config.publicWebUrl, warn: (m) => process.stdout.write(`${new Date().toISOString()} breach-worker ${m}\n`) });
const reports = new ReportScheduleService(db, new AuditService(db), new BoardPackService(db, new AuditService(db), new AuditPackService(db, new AuditService(db))), { email, publicWebUrl: config.publicWebUrl, warn: (m) => process.stdout.write(`${new Date().toISOString()} breach-worker ${m}\n`) });
const log = (msg: string) => process.stdout.write(`${new Date().toISOString()} breach-worker ${msg}\n`);
const backupSettings = settingsFrom(process.env);
/** Nightly backup with a restore check (only when BACKUP_ENABLED=1). Never throws. */
async function scheduledBackup(now: Date) {
  if (!backupSettings.enabled) return;
  try {
    const [ok] = await db.$queryRaw<{ last_at: Date }[]>`SELECT last_at FROM system_heartbeats WHERE name = 'backup-ok'`;
    if (!backupDue(ok?.last_at ?? null, now, backupSettings.hourUtc)) return;
    const url = process.env.DATABASE_MIGRATION_URL;
    const r = url ? await runBackup(url, backupSettings, now) : { ok: false, detail: "DATABASE_MIGRATION_URL is not set on the worker, so it cannot make a full backup" };
    await automation.beat("backup", r.ok, r.detail);
    if (r.ok) await automation.beat("backup-ok", true, r.detail);
    log(`backup: ${r.ok ? "done" : "FAILED"}, ${r.detail}`);
  } catch (error) {
    log(`backup failed: ${error instanceof Error ? error.message.replace(/postgres(ql)?:\/\/\S+/gi, "***") : "unknown error"}`);
  }
}

let busy = false;
async function run() {
  if (busy) return;
  busy = true;
  try {
    const now = new Date();
    const orgs = (await db.$queryRaw<{ organization_id: string }[]>`SELECT organization_id FROM breach_worker_organization_ids(${now})`).map((r) => r.organization_id);
    let reminded = 0, emails = 0, notified = 0, purged = 0, actionEmails = 0;
    for (const orgId of new Set(orgs)) {
      try {
        const r = await service.sendDeadlineReminders(orgId, now);
        reminded += r.reminded; emails += r.emails;
        notified += (await service.continueSending(orgId)).sent;
        purged += (await service.purgeContacts(orgId, now)).people;
        actionEmails += (await response.remind(orgId, now)).emails;
      } catch (error) {
        log(`organization ${orgId} failed: ${error instanceof Error ? error.message : "unknown error"}`);
      }
    }
    log(`run: ${orgs.length} organizations, ${reminded} deadline reminders (${emails} emails), ${notified} people notified, ${purged} contacts removed, ${actionEmails} action reminders`);
    const watched = (await db.$queryRaw<{ organization_id: string }[]>`SELECT organization_id FROM breach_watch_organization_ids()`).map((r) => r.organization_id);
    let pages = 0, alerts = 0;
    for (const orgId of watched) {
      try {
        const r = await watch.runOrg(orgId);
        pages += r.pages; alerts += r.alerts;
      } catch (error) {
        log(`breach alerts for ${orgId} failed: ${error instanceof Error ? error.message : "unknown error"}`);
      }
    }
    log(`breach alerts: ${watched.length} organizations, ${pages} pages checked, ${alerts} new alerts`);
    try {
      const d = await discovery.runDue(now);
      const t = await discovery.remindTasks(now);
      log(`data discovery: ${d.sources} scheduled scans (${d.failed} failed), ${t.emails} fix-task reminders`);
    } catch (error) {
      log(`data discovery failed: ${error instanceof Error ? error.message : "unknown error"}`);
    }
    try {
      const v = await vendors.remind(now);
      log(`vendor register: ${v.emails} reminder emails`);
    } catch (error) {
      log(`vendor register failed: ${error instanceof Error ? error.message : "unknown error"}`);
    }
    try {
      const a = await vendorAlerts.digest(now);
      log(`vendor risk alerts: ${a.emails} emails`);
    } catch (error) {
      log(`vendor risk alerts failed: ${error instanceof Error ? error.message : "unknown error"}`);
    }
    try {
      const t = await training.remind(now);
      log(`training sign-offs: ${t.emails} reminder emails`);
    } catch (error) {
      log(`training sign-offs failed: ${error instanceof Error ? error.message : "unknown error"}`);
    }
    try {
      const x = await automation.run(now);
      log(`automation: ${x.organizations} organizations, ${x.sorted} cookies sorted, ${x.drafts} notice drafts, ${x.summaries} weekly summary emails`);
    } catch (error) {
      log(`automation failed: ${error instanceof Error ? error.message : "unknown error"}`);
    }
    try {
      const c = await complianceAuto.run(now);
      if (c.organizations) log(`compliance: ${c.organizations} organizations checked, ${c.raised} findings raised, ${c.assessments} draft assessments, ${c.reminded} reminders`);
    } catch (error) {
      log(`compliance check failed: ${error instanceof Error ? error.message : "unknown error"}`);
    }
    try {
      const r = await reports.runDue(now);
      if (r.schedules) log(`scheduled reports: ${r.schedules} sent (${r.sent} emails, ${r.failed} failed)`);
    } catch (error) {
      log(`scheduled reports failed: ${error instanceof Error ? error.message : "unknown error"}`);
    }
    try {
      if (await automation.selfCheckDue(now)) { const c = await automation.selfCheck(now); log(`self-check: ${c.status}${c.alerted ? " (alert emailed)" : ""}`); }
      await scheduledBackup(now);
      await automation.beat("worker", true, "run finished");
    } catch (error) {
      log(`self-check failed: ${error instanceof Error ? error.message : "unknown error"}`);
    }
  } catch (error) {
    log(`run failed: ${error instanceof Error ? error.message : "unknown error"}`);
  } finally {
    busy = false;
  }
}

if (process.env.BREACH_WORKER_ONCE === "1") {
  try { await run(); } finally { await db.$disconnect(); }
} else {
  const seconds = Math.min(Math.max(Number(process.env.BREACH_WORKER_INTERVAL_SECONDS ?? 300) || 300, 60), 3600);
  const timer = setInterval(() => void run(), seconds * 1000);
  log(`worker started (every ${seconds} seconds)`);
  void run();
  const stop = async () => { clearInterval(timer); while (busy) await new Promise((r) => setTimeout(r, 500)); await db.$disconnect(); process.exit(0); };
  process.on("SIGINT", () => void stop());
  process.on("SIGTERM", () => void stop());
}

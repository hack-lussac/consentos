import { loadConfig } from "../../config/env.js";
import { createDb, type Db } from "../../database/index.js";
import { AuditService } from "../audit/audit.service.js";
import { ConsoleEmailSender, ResendEmailSender } from "../notifications/index.js";
import { DpdpProtector } from "./dpdp.crypto.js";
import { DpdpService } from "./dpdp.service.js";
import { GuardianService } from "./guardian.service.js";
import { RetentionService } from "./retention.service.js";
import { ConsentManagerService } from "./consent-manager.service.js";
import { sendSignedWebhook } from "../integrations/index.js";

/**
 * DPDP worker: 48-hour erasure notices and due erasures (Rule 8), expired guardian links, and guardian
 * documents removed one year after the decision, and consent changes passed back to Consent Managers.
 *   pnpm --filter @consentos/api worker:dpdp                 # checks every 15 minutes
 *   DPDP_WORKER_ONCE=1 pnpm --filter @consentos/api worker:dpdp   # single run (cron)
 */
const config = loadConfig();
if (config.email.transport === "capture") throw new Error("Capture email transport cannot be used by the DPDP worker.");
const db: Db = createDb(config.databaseUrl, { maxConnections: 2 });
const email = config.email.transport === "resend"
  ? new ResendEmailSender(config.email.from, config.email.resendApiKey ?? "")
  : new ConsoleEmailSender({ info: () => undefined } as never);
const audit = new AuditService(db);
const protect = new DpdpProtector(config.consent.subjectRefKey, config.dsrEvidence.encryptionKeyBase64);
const retention = new RetentionService(db, audit, email, protect);
const guardians = new GuardianService(db, audit, email, protect, new DpdpService(db, audit, null), { publicWebUrl: config.publicWebUrl });
const managers = new ConsentManagerService(db, audit, null, protect, sendSignedWebhook);
const log = (msg: string) => process.stdout.write(`${new Date().toISOString()} dpdp-worker ${msg}\n`);

let busy = false;
async function run() {
  if (busy) return;
  busy = true;
  try {
    const now = new Date();
    const orgs = (await db.$queryRaw<{ organization_id: string }[]>`SELECT organization_id FROM dpdp_worker_organization_ids(${now})`).map((r) => r.organization_id);
    let notices = 0, emails = 0, due = 0, unreachable = 0, expired = 0, removed = 0, cmQueued = 0, cmSent = 0, cmFailed = 0;
    for (const orgId of new Set(orgs)) {
      try {
        const r = await retention.runDue(orgId, now);
        notices += r.notices; emails += r.emails; due += r.due; unreachable += r.unreachable;
        const g = await guardians.housekeeping(orgId, now);
        expired += g.expired; removed += g.removed;
        const c = await managers.sync(orgId, now);
        cmQueued += c.queued; cmSent += c.sent; cmFailed += c.failed;
      } catch (error) {
        log(`organization ${orgId} failed: ${error instanceof Error ? error.message : "unknown error"}`);
      }
    }
    log(`run: ${orgs.length} organizations, ${notices} erasure notices (${emails} emails), ${due} erasures due, ${unreachable} could not be told, ${expired} guardian links expired, ${removed} documents removed, Consent Managers: ${cmQueued} queued, ${cmSent} sent, ${cmFailed} failed`);
  } catch (error) {
    log(`run failed: ${error instanceof Error ? error.message : "unknown error"}`);
  } finally {
    busy = false;
  }
}

if (process.env.DPDP_WORKER_ONCE === "1") {
  try { await run(); } finally { await db.$disconnect(); }
} else {
  const seconds = Math.min(Math.max(Number(process.env.DPDP_WORKER_INTERVAL_SECONDS ?? 900) || 900, 60), 3600);
  const timer = setInterval(() => void run(), seconds * 1000);
  log(`worker started (every ${seconds} seconds)`);
  void run();
  const stop = async () => { clearInterval(timer); while (busy) await new Promise((r) => setTimeout(r, 500)); await db.$disconnect(); process.exit(0); };
  process.on("SIGINT", () => void stop());
  process.on("SIGTERM", () => void stop());
}

import { loadConfig } from "../../config/env.js";
import { createDb } from "../../database/index.js";
import { ConsoleEmailSender, ResendEmailSender } from "./index.js";
import { listDocumentReminderOrganizations, sendDocumentExpiryReminders } from "./document-reminders.js";
import { listPrivacyReminderOrganizations, sendPrivacyDeadlineReminders } from "./privacy-reminders.js";

/**
 * Privacy request reminders for requests without a DSR workflow.
 *   pnpm --filter @consentos/api worker:privacy-reminders          # every organization, checks hourly
 *   PRIVACY_REMINDERS_ONCE=1 ...                                   # single run (cron)
 *   CONSENTOS_REMINDER_ORG_ID=<uuid> ...                           # one organization, single run (previous behaviour)
 */
const config = loadConfig();
const singleOrg = process.env.CONSENTOS_REMINDER_ORG_ID;
if (singleOrg && !/^[0-9a-f-]{36}$/i.test(singleOrg)) throw new Error("CONSENTOS_REMINDER_ORG_ID must be an organization UUID.");
if (config.email.transport === "capture") throw new Error("Capture email transport cannot be used by the scheduled reminder worker.");
const db = createDb(config.databaseUrl, { maxConnections: 2 });
const email = config.email.transport === "resend"
  ? new ResendEmailSender(config.email.from, config.email.resendApiKey ?? "")
  : new ConsoleEmailSender({ info: () => undefined } as never);
const log = (msg: string) => process.stdout.write(`${new Date().toISOString()} privacy-reminders ${msg}\n`);

let busy = false;
async function run() {
  if (busy) return;
  busy = true;
  try {
    const orgs = singleOrg ? [singleOrg] : await listPrivacyReminderOrganizations(db);
    let reminded = 0, emails = 0;
    for (const organizationId of orgs) {
      try {
        const r = await sendPrivacyDeadlineReminders(db, email, organizationId, new Date(), { publicWebUrl: config.publicWebUrl });
        reminded += r.reminded; emails += r.emails;
      } catch (error) {
        log(`organization ${organizationId} failed: ${error instanceof Error ? error.message : "unknown error"}`);
      }
    }
    log(`run: ${orgs.length} organizations, ${reminded} requests reminded, ${emails} emails`);
    // Library documents that are expiring or expired are reminded by the same worker.
    try {
      const docOrgs = singleOrg ? [singleOrg] : await listDocumentReminderOrganizations(db);
      let docs = 0, docEmails = 0;
      for (const organizationId of docOrgs) {
        try {
          const r = await sendDocumentExpiryReminders(db, email, organizationId, new Date(), { publicWebUrl: config.publicWebUrl });
          docs += r.reminded; docEmails += r.emails;
        } catch (error) { log(`documents for ${organizationId} failed: ${error instanceof Error ? error.message : "unknown error"}`); }
      }
      log(`documents: ${docOrgs.length} organizations, ${docs} documents reminded, ${docEmails} emails`);
    } catch (error) { log(`documents failed: ${error instanceof Error ? error.message : "unknown error"}`); }
  } finally {
    busy = false;
  }
}

if (singleOrg || process.env.PRIVACY_REMINDERS_ONCE === "1") {
  try { await run(); } finally { await db.$disconnect(); }
} else {
  const seconds = Math.min(Math.max(Number(process.env.PRIVACY_REMINDER_INTERVAL_SECONDS ?? 3600) || 3600, 300), 86_400);
  const timer = setInterval(() => void run(), seconds * 1000);
  log(`worker started (every ${seconds} seconds)`);
  void run();
  const stop = async () => { clearInterval(timer); while (busy) await new Promise((r) => setTimeout(r, 500)); await db.$disconnect(); process.exit(0); };
  process.on("SIGINT", () => void stop());
  process.on("SIGTERM", () => void stop());
}

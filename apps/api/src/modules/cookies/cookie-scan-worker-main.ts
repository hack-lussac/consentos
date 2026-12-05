// Scheduled cookie scans: every minute, runs the scans that are due and records changes and alerts.
// Start with: pnpm --filter @consentos/api worker:cookie-scans
import { loadConfig } from "../../config/env.js";
import { createDb } from "../../database/index.js";
import { ConsoleEmailSender, ResendEmailSender, type EmailSender } from "../notifications/index.js";
import { CookieService } from "./cookie.service.js";
import { CookieScheduleService } from "./cookie-schedule.service.js";

const config = loadConfig();
if (config.email.transport === "capture") throw new Error("Capture email transport cannot be used by the cookie scan worker.");
const db = createDb(config.databaseUrl, { maxConnections: 3 });
const quiet = { info: () => undefined } as never;
const email: EmailSender = config.email.transport === "resend"
  ? new ResendEmailSender(config.email.from, config.email.resendApiKey ?? "")
  : new ConsoleEmailSender(quiet);
const cookies = new CookieService(db);
const schedules = new CookieScheduleService(db);
const log = (msg: string) => process.stdout.write(`${new Date().toISOString()} cookie-scans ${msg}\n`);

let busy = false;
let stopping = false;
async function tick() {
  if (busy || stopping) return;
  busy = true;
  try {
    for (const orgId of await schedules.dueOrganizationIds()) {
      if (stopping) break;
      await schedules.runDue(orgId, cookies, email, config.publicWebUrl, log);
    }
  } catch (error) {
    log(`tick failed: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    busy = false;
  }
}
const timer = setInterval(() => void tick(), 60_000);
log("worker started (checks every 60 seconds)");
void tick();

async function shutdown() {
  stopping = true;
  clearInterval(timer);
  while (busy) await new Promise((r) => setTimeout(r, 500));
  await db.$disconnect();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());

import { loadConfig } from "../../config/env.js";
import { createLogger } from "../../common/logger.js";
import { createDb } from "../../database/index.js";
import { ConsoleEmailSender, ResendEmailSender } from "../notifications/index.js";
import { configureDsrRuntime } from "./dsr-runtime.js";
import { runSlaSweep } from "./dsr-workflow/index.js";

/**
 * DSR SLA worker: refreshes SLA status, records escalations and sends due staff reminders.
 * Safe to run on several hosts at once (per-organization advisory lock). Run under a supervisor:
 *   pnpm --filter @consentos/api worker:dsr-sla            # loop, default every 900 s
 *   DSR_SLA_SWEEP_ONCE=1 pnpm --filter @consentos/api worker:dsr-sla   # single run (cron)
 */
const config = loadConfig();
if (config.email.transport === "capture") throw new Error("The capture email transport cannot be used by the DSR SLA worker.");
const logger = createLogger({ level: config.logLevel });
const db = createDb(config.databaseUrl, { maxConnections: 3 });
const email = config.email.transport === "resend"
  ? new ResendEmailSender(config.email.from, config.email.resendApiKey ?? "")
  : new ConsoleEmailSender(logger);
configureDsrRuntime({ config, db, email, logger });

const intervalSeconds = Math.min(Math.max(Number(process.env.DSR_SLA_SWEEP_INTERVAL_SECONDS ?? 900) || 900, 60), 3600);
let busy = false;
async function tick() {
  if (busy) return;
  busy = true;
  try {
    const summary = await runSlaSweep();
    logger.info({ summary }, "DSR SLA sweep completed");
  } catch (err) {
    logger.error({ errorName: (err as Error)?.name }, "DSR SLA sweep failed");
  } finally {
    busy = false;
  }
}
async function shutdown(timer?: NodeJS.Timeout) {
  if (timer) clearInterval(timer);
  await db.$disconnect();
  process.exit(0);
}
if (process.env.DSR_SLA_SWEEP_ONCE === "1") {
  await tick();
  await shutdown();
} else {
  const timer = setInterval(() => void tick(), intervalSeconds * 1000);
  void tick();
  process.on("SIGINT", () => void shutdown(timer));
  process.on("SIGTERM", () => void shutdown(timer));
}

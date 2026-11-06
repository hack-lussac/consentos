import { loadConfig } from "../../config/env.js";
import { createDb } from "../../database/index.js";
import { ConsoleEmailSender, ResendEmailSender } from "./index.js";
import { sendPrivacyDeadlineReminders } from "./privacy-reminders.js";

const config = loadConfig();
const organizationId = process.env.CONSENTOS_REMINDER_ORG_ID;
if (!organizationId || !/^[0-9a-f-]{36}$/i.test(organizationId)) throw new Error("CONSENTOS_REMINDER_ORG_ID must be an organization UUID.");
if (config.email.transport === "capture") throw new Error("Capture email transport cannot be used by the scheduled reminder worker.");
const db = createDb(config.databaseUrl, { maxConnections: 2 });
const email = config.email.transport === "resend"
  ? new ResendEmailSender(config.email.from, config.email.resendApiKey ?? "")
  : new ConsoleEmailSender({ info: () => undefined } as never);
try {
  const result = await sendPrivacyDeadlineReminders(db, email, organizationId);
  process.stdout.write(`Privacy reminder run: ${JSON.stringify(result)}\n`);
} finally {
  await db.$disconnect();
}

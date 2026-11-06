import { loadConfig } from "../../config/env.js";
import { createDb } from "../../database/index.js";
import { WebhookWorker } from "./webhook-worker.js";

const config = loadConfig();
const db = createDb(config.databaseUrl, { maxConnections: 3 });
const worker = new WebhookWorker(db);
let busy = false;
async function tick() {
  if (busy) return;
  busy = true;
  try {
    await worker.runBatch(20);
  } catch (error) { console.error("Webhook worker batch failed", error); }
  finally { busy = false; }
}
const timer = setInterval(() => void tick(), 5000);
void tick();
async function shutdown() { clearInterval(timer); await db.$disconnect(); process.exit(0); }
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());

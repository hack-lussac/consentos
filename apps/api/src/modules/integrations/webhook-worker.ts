import type { Db } from "../../database/index.js";
import { decryptWebhookSecret } from "./crypto.js";
import { sendSignedWebhook } from "./webhook-transport.js";
import type { HookFormat } from "./chat-format.js";

type ClaimedDelivery = { delivery_id: string; organization_id: string; endpoint_id: string; event_type: string; payload: unknown; attempts: number; endpoint_url: string; secret_encrypted: string; endpoint_format?: string; endpoint_config?: Record<string, unknown> };
const MAX_ATTEMPTS = 8;

export class WebhookWorker {
  constructor(private readonly db: Db) {}

  async runBatch(limit = 20): Promise<{ claimed: number; delivered: number; retried: number; failed: number }> {
    const rows = await this.db.$queryRaw<ClaimedDelivery[]>`SELECT * FROM claim_webhook_deliveries(${limit})`;
    let delivered = 0, retried = 0, failed = 0;
    for (const row of rows) {
      const attempts = row.attempts + 1;
      try {
        const secret = decryptWebhookSecret(row.secret_encrypted);
        const response = await sendSignedWebhook({ url: row.endpoint_url, secret, eventId: row.delivery_id, eventType: row.event_type, payload: row.payload, format: (row.endpoint_format ?? "signed") as HookFormat, config: row.endpoint_config ?? {} });
        if (response.status >= 200 && response.status < 300) {
          await this.finish(row, { status: "DELIVERED", attempts, lastError: null }); delivered++;
        } else {
          const message = `Webhook returned HTTP ${response.status}`;
          if (attempts >= MAX_ATTEMPTS || (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429)) {
            await this.finish(row, { status: "FAILED", attempts, lastError: message }); failed++;
          } else {
            await this.retry(row, attempts, message); retried++;
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message.slice(0, 500) : "Webhook delivery failed.";
        const permanent = /non-public IP|must use HTTPS|embedded credentials|port 443/i.test(message);
        if (permanent || attempts >= MAX_ATTEMPTS) { await this.finish(row, { status: "FAILED", attempts, lastError: message }); failed++; }
        else { await this.retry(row, attempts, message); retried++; }
      }
    }
    return { claimed: rows.length, delivered, retried, failed };
  }

  private async finish(row: ClaimedDelivery, data: { status: string; attempts: number; lastError: string | null }) {
    await this.db.$transaction(async tx => {
      await tx.$executeRaw`SELECT set_config('app.current_org_id', ${row.organization_id}, true), set_config('app.current_user_id', '', true)`;
      await tx.webhookDelivery.updateMany({ where: { id: row.delivery_id, organizationId: row.organization_id, status: "DELIVERING" }, data: { ...data, nextAttemptAt: new Date() } });
    });
  }

  private async retry(row: ClaimedDelivery, attempts: number, message: string) {
    const delaySeconds = Math.min(3600, 15 * 2 ** Math.min(attempts - 1, 8));
    await this.db.$transaction(async tx => {
      await tx.$executeRaw`SELECT set_config('app.current_org_id', ${row.organization_id}, true), set_config('app.current_user_id', '', true)`;
      await tx.webhookDelivery.updateMany({ where: { id: row.delivery_id, organizationId: row.organization_id, status: "DELIVERING" }, data: { status: "PENDING", attempts, lastError: message, nextAttemptAt: new Date(Date.now() + delaySeconds * 1000) } });
    });
  }
}

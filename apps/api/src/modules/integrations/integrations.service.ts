import { createHash, randomBytes } from "node:crypto";
import { withTenant, Prisma, type Db } from "../../database/index.js";
import { encryptWebhookSecret } from "./crypto.js";
import { BadRequestError, NotFoundError } from "../../common/errors.js";
import { checkTarget, type HookFormat } from "./chat-format.js";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const safeUrl = (value: string) => {
  const u = new URL(value);
  if (u.protocol !== "https:" || (u.port && u.port !== "443") || u.username || u.password || u.hostname === "localhost" || u.hostname.endsWith(".local"))
    throw new BadRequestError("Webhook URL must be a public HTTPS URL.");
  return u.toString();
};

export class IntegrationsService {
  constructor(private readonly db: Db) {}

  async createApiKey(orgId: string, userId: string, input: { name: string; scopes: string[]; expiresAt?: string }) {
    const raw = `cos_live_${randomBytes(32).toString("base64url")}`;
    const prefix = raw.slice(0, 16);
    const row = await withTenant(this.db, { organizationId: orgId, userId }, tx => tx.apiKey.create({
      data: { organizationId: orgId, name: input.name, keyPrefix: prefix, keyHash: hash(raw), scopes: input.scopes, expiresAt: input.expiresAt ? new Date(input.expiresAt) : null, createdBy: userId },
      select: { id: true, name: true, keyPrefix: true, scopes: true, expiresAt: true, createdAt: true },
    }));
    // Plaintext is returned once only; it is never persisted.
    return { ...row, secret: raw };
  }

  async listApiKeys(orgId: string, userId: string) {
    return withTenant(this.db, { organizationId: orgId, userId }, tx => tx.apiKey.findMany({
      where: { organizationId: orgId }, orderBy: { createdAt: "desc" },
      select: { id: true, name: true, keyPrefix: true, scopes: true, expiresAt: true, lastUsedAt: true, revokedAt: true, createdAt: true },
    }));
  }

  async rotateApiKey(orgId: string, userId: string, id: string) {
    return withTenant(this.db, { organizationId: orgId, userId }, async (tx) => {
      const current = await tx.apiKey.findFirst({ where: { id, organizationId: orgId, revokedAt: null } });
      if (!current) throw new NotFoundError("API key not found or already revoked.");
      const raw = `cos_live_${randomBytes(32).toString("base64url")}`;
      await tx.apiKey.update({ where: { id: current.id }, data: { revokedAt: new Date() } });
      const row = await tx.apiKey.create({ data: { organizationId: orgId, name: current.name, keyPrefix: raw.slice(0, 16), keyHash: hash(raw), scopes: current.scopes, expiresAt: current.expiresAt, createdBy: userId }, select: { id: true, name: true, keyPrefix: true, scopes: true, expiresAt: true, createdAt: true } });
      return { ...row, secret: raw };
    });
  }

  async revokeApiKey(orgId: string, userId: string, id: string) {
    return withTenant(this.db, { organizationId: orgId, userId }, tx => tx.apiKey.updateMany({
      where: { id, organizationId: orgId, revokedAt: null }, data: { revokedAt: new Date() },
    }));
  }

  async createWebhook(orgId: string, userId: string, input: { name: string; url: string; events: string[]; format?: HookFormat; config?: Record<string, unknown>; credentials?: string }) {
    const format: HookFormat = input.format ?? "signed";
    const config = format === "jira" ? { projectKey: String(input.config?.projectKey ?? "").toUpperCase(), issueType: String(input.config?.issueType || "Task") } : {};
    // Slack and Teams need no secret of their own; Jira keeps its login here instead of a signing key.
    const secret = format === "jira" ? String(input.credentials ?? "") : `whsec_${randomBytes(32).toString("base64url")}`;
    if (format === "jira" && !/^[^:\s]+@[^:\s]+:.{8,}$/.test(secret)) throw new BadRequestError("Enter the Atlassian account email and an API token for Jira.");
    const url = safeUrl(input.url);
    const bad = checkTarget(format, new URL(url), config);
    if (bad) throw new BadRequestError(bad);
    const row = await withTenant(this.db, { organizationId: orgId, userId }, tx => tx.webhookEndpoint.create({
      data: { organizationId: orgId, name: input.name, url, secretHash: hash(secret), secretEncrypted: encryptWebhookSecret(secret), secretPrefix: format === "jira" ? "jira" : secret.slice(0, 14), events: input.events, createdBy: userId, format, config: config as Prisma.InputJsonValue },
      select: { id: true, name: true, url: true, secretPrefix: true, events: true, isActive: true, createdAt: true, format: true },
    }));
    return { ...row, signingSecret: format === "signed" ? secret : null };
  }

  async rotateWebhookSecret(orgId: string, userId: string, id: string) {
    const secret = `whsec_${randomBytes(32).toString("base64url")}`;
    const result = await withTenant(this.db, { organizationId: orgId, userId }, async (tx) => {
      const updated = await tx.webhookEndpoint.updateMany({
        where: { id, organizationId: orgId, format: "signed" },
        data: { secretHash: hash(secret), secretEncrypted: encryptWebhookSecret(secret), secretPrefix: secret.slice(0, 14) },
      });
      return updated;
    });
    if (!result.count) throw new NotFoundError("Webhook endpoint not found.");
    return { signingSecret: secret };
  }

  async listWebhooks(orgId: string, userId: string) {
    return withTenant(this.db, { organizationId: orgId, userId }, tx => tx.webhookEndpoint.findMany({
      where: { organizationId: orgId }, orderBy: { createdAt: "desc" },
      select: { id: true, name: true, url: true, secretPrefix: true, events: true, isActive: true, createdAt: true, updatedAt: true, format: true },
    }));
  }

  async setWebhookActive(orgId: string, userId: string, id: string, isActive: boolean) {
    return withTenant(this.db, { organizationId: orgId, userId }, tx => tx.webhookEndpoint.updateMany({ where: { id, organizationId: orgId }, data: { isActive } }));
  }

  /** Durable event enqueue. A separate worker must deliver pending rows with SSRF-safe egress. */
  async enqueueEvent(orgId: string, eventType: string, payload: unknown) {
    return withTenant(this.db, { organizationId: orgId, userId: null }, async tx => {
      const endpoints = await tx.webhookEndpoint.findMany({ where: { organizationId: orgId, isActive: true, events: { has: eventType } }, select: { id: true } });
      if (!endpoints.length) return { queued: 0 };
      const result = await tx.webhookDelivery.createMany({ data: endpoints.map(endpoint => ({ organizationId: orgId, endpointId: endpoint.id, eventType, payload: payload as Prisma.InputJsonValue })) });
      return { queued: result.count };
    });
  }


  async sendTestWebhook(orgId: string, userId: string, endpointId: string) {
    return withTenant(this.db, { organizationId: orgId, userId }, async tx => {
      const endpoint = await tx.webhookEndpoint.findFirst({ where: { id: endpointId, organizationId: orgId, isActive: true }, select: { id: true } });
      if (!endpoint) throw new NotFoundError("Active webhook endpoint not found.");
      return tx.webhookDelivery.create({ data: { organizationId: orgId, endpointId, eventType: "consentos.test", payload: { message: "ANTIMORA webhook test", sentAt: new Date().toISOString() } }, select: { id: true, status: true, createdAt: true } });
    });
  }

  async retryDelivery(orgId: string, userId: string, deliveryId: string) {
    return withTenant(this.db, { organizationId: orgId, userId }, tx => tx.webhookDelivery.updateMany({
      where: { id: deliveryId, organizationId: orgId, status: "FAILED" },
      data: { status: "PENDING", attempts: 0, nextAttemptAt: new Date(), lastError: null },
    }));
  }

  async listDeliveries(orgId: string, userId: string, limit = 50) {
    return withTenant(this.db, { organizationId: orgId, userId }, tx => tx.webhookDelivery.findMany({
      where: { organizationId: orgId }, orderBy: { createdAt: "desc" }, take: limit,
      select: { id: true, endpointId: true, eventType: true, status: true, attempts: true, nextAttemptAt: true, lastError: true, createdAt: true },
    }));
  }
}

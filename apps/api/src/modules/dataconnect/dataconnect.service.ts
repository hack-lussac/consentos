import type { Logger } from "pino";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "../../common/errors.js";
import { withTenant, type Db, type TenantTx } from "../../database/index.js";
import type { AuditService } from "../audit/index.js";
import { decryptSecret as decrypt, encryptSecret as encrypt } from "./crypto.js";
import type { OrgContext } from "../permissions/index.js";
import { uuidv7 } from "../../utils/uuid.js";
import {
  ConnectorError, HubSpotConnector, MailchimpConnector, mailchimpDc, SalesforceConnector, ShopifyConnector, salesforceHost,
  type DataConnector, type EraseResult, type Fetch, type FoundRecord, type Provider,
} from "./connectors.js";

export interface Actor { userId: string; requestId?: string; ip?: string | null }
export const PROVIDERS = ["shopify", "hubspot", "salesforce", "mailchimp"] as const;
const LABEL: Record<Provider, string> = { shopify: "Shopify", hubspot: "HubSpot", salesforce: "Salesforce", mailchimp: "Mailchimp" };
const MAX_CONNECTIONS = 10;
const CLOSED = ["COMPLETED", "REJECTED", "CANCELLED"];

type Row = { id: string; provider: Provider; name: string; config: Record<string, string>; secret_encrypted: string; status: string; last_checked_at: Date | null; last_error: string | null; created_at: Date };
export interface ConnectionInput { provider: Provider; name: string; shop?: string; instanceUrl?: string; accessToken?: string; clientId?: string; clientSecret?: string; apiKey?: string }

const clean = (s: string | undefined) => (s ?? "").trim();

/** Checks the details for each system and splits them into settings (shown) and credentials (encrypted, never shown). */
export function normalizeConnection(i: ConnectionInput): { config: Record<string, string>; secret: Record<string, string> } {
  const token = clean(i.accessToken), id = clean(i.clientId), sec = clean(i.clientSecret);
  if (i.provider === "shopify") {
    let shop = clean(i.shop).toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    if (shop && !shop.includes(".")) shop = `${shop}.myshopify.com`;
    if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shop)) throw new BadRequestError("Enter the store's myshopify.com address, like acme.myshopify.com (not your own domain).");
    if (token) return { config: { shop }, secret: { accessToken: token } };
    if (id && sec) return { config: { shop }, secret: { clientId: id, clientSecret: sec } };
    throw new BadRequestError("Enter either the Admin API access token, or the app's client ID and client secret.");
  }
  if (i.provider === "hubspot") {
    if (!token) throw new BadRequestError("Enter the access token of a HubSpot private app.");
    return { config: {}, secret: { accessToken: token } };
  }
  if (i.provider === "mailchimp") {
    const key = clean(i.apiKey);
    if (!mailchimpDc(key)) throw new BadRequestError("Enter a Mailchimp API key. It ends with a dash and a code, like -us21.");
    return { config: { dc: mailchimpDc(key)! }, secret: { apiKey: key } };
  }
  let u: URL;
  try { u = new URL(clean(i.instanceUrl).startsWith("http") ? clean(i.instanceUrl) : `https://${clean(i.instanceUrl)}`); } catch { throw new BadRequestError("Enter your Salesforce address, like https://acme.my.salesforce.com."); }
  if (u.protocol !== "https:" || !salesforceHost(u.hostname)) throw new BadRequestError("Enter your Salesforce address, like https://acme.my.salesforce.com.");
  if (!id || !sec) throw new BadRequestError("Enter the connected app's consumer key and consumer secret.");
  return { config: { instanceUrl: u.origin }, secret: { clientId: id, clientSecret: sec } };
}

export function connectorFor(provider: Provider, config: Record<string, string>, secret: Record<string, string>, f: Fetch = fetch): DataConnector {
  if (provider === "shopify") {
    return new ShopifyConnector({ shop: config.shop! }, secret.accessToken ? { accessToken: secret.accessToken } : { clientId: secret.clientId!, clientSecret: secret.clientSecret! }, f);
  }
  if (provider === "hubspot") return new HubSpotConnector({ accessToken: secret.accessToken! }, f);
  if (provider === "mailchimp") return new MailchimpConnector({ apiKey: secret.apiKey! }, f);
  return new SalesforceConnector({ instanceUrl: config.instanceUrl! }, { clientId: secret.clientId!, clientSecret: secret.clientSecret! }, f);
}

const publicView = (r: Row) => ({
  id: r.id, provider: r.provider, providerName: LABEL[r.provider], name: r.name,
  address: r.config.shop ?? r.config.instanceUrl ?? (r.config.dc ? `${r.config.dc}.api.mailchimp.com` : "api.hubapi.com"),
  status: r.status, lastCheckedAt: r.last_checked_at, lastError: r.last_error, createdAt: r.created_at,
});

export class DataConnectService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly logger: Logger,
    private readonly f: Fetch = fetch,
  ) {}

  private tx<T>(ctx: OrgContext, a: Actor, fn: (tx: TenantTx) => Promise<T>) {
    return withTenant(this.db, { organizationId: ctx.orgId, userId: a.userId }, fn);
  }
  private log(tx: TenantTx, ctx: OrgContext, a: Actor, action: string, resourceType: string, resourceId: string, metadata: Record<string, unknown>) {
    return this.audit.record(tx, { organizationId: ctx.orgId, actorUserId: a.userId, requestId: a.requestId ?? null, sourceIp: a.ip ?? null, action, resourceType, resourceId, metadata });
  }
  private async rows(tx: TenantTx, orgId: string): Promise<Row[]> {
    return tx.$queryRaw<Row[]>`
      SELECT id, provider, name, config, secret_encrypted, status, last_checked_at, last_error, created_at
      FROM data_connections WHERE organization_id = ${orgId}::uuid ORDER BY created_at`;
  }
  private connector(r: Row): DataConnector {
    return connectorFor(r.provider, r.config, JSON.parse(decrypt(r.secret_encrypted)) as Record<string, string>, this.f);
  }

  // ------------------------------------------------------------------ connections
  async list(ctx: OrgContext, a: Actor) {
    return (await this.tx(ctx, a, (tx) => this.rows(tx, ctx.orgId))).map(publicView);
  }

  async create(ctx: OrgContext, a: Actor, input: ConnectionInput) {
    const name = clean(input.name) || LABEL[input.provider];
    const { config, secret } = normalizeConnection(input);
    const id = uuidv7();
    await this.tx(ctx, a, async (tx) => {
      const [c] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM data_connections WHERE organization_id = ${ctx.orgId}::uuid`;
      if ((c?.n ?? 0) >= MAX_CONNECTIONS) throw new ConflictError(`An organization can connect at most ${MAX_CONNECTIONS} systems.`);
      await tx.$executeRaw`
        INSERT INTO data_connections (id, organization_id, provider, name, config, secret_encrypted, created_by)
        VALUES (${id}::uuid, ${ctx.orgId}::uuid, ${input.provider}, ${name}, ${JSON.stringify(config)}::jsonb, ${encrypt(JSON.stringify(secret))}, ${a.userId}::uuid)`;
      await this.log(tx, ctx, a, "data_connection.created", "data_connection", id, { provider: input.provider, name, ...config });
    });
    return this.test(ctx, a, id);
  }

  async test(ctx: OrgContext, a: Actor, id: string) {
    const row = (await this.tx(ctx, a, (tx) => this.rows(tx, ctx.orgId))).find((r) => r.id === id);
    if (!row) throw new NotFoundError();
    let message: string, ok = true;
    try { message = await this.connector(row).test(); }
    catch (e) { ok = false; message = e instanceof ConnectorError ? e.message : "The test failed."; if (!(e instanceof ConnectorError)) this.logger.warn({ err: e }, "data connection test failed"); }
    await this.tx(ctx, a, (tx) => tx.$executeRaw`
      UPDATE data_connections SET status = ${ok ? "ok" : "error"}, last_checked_at = now(), last_error = ${ok ? null : message}, updated_at = now()
      WHERE id = ${id}::uuid AND organization_id = ${ctx.orgId}::uuid`);
    const fresh = (await this.list(ctx, a)).find((c) => c.id === id)!;
    return { connection: fresh, ok, message };
  }

  async remove(ctx: OrgContext, a: Actor, id: string) {
    await this.tx(ctx, a, async (tx) => {
      const [r] = await tx.$queryRaw<{ provider: string; name: string }[]>`
        DELETE FROM data_connections WHERE id = ${id}::uuid AND organization_id = ${ctx.orgId}::uuid RETURNING provider, name`;
      if (!r) throw new NotFoundError();
      await this.log(tx, ctx, a, "data_connection.removed", "data_connection", id, { provider: r.provider, name: r.name });
    });
  }

  // ------------------------------------------------------------------ privacy requests
  private async request(tx: TenantTx, orgId: string, requestId: string) {
    const [r] = await tx.$queryRaw<{ id: string; type: string; status: string; email: string; idv: boolean }[]>`
      SELECT id, request_type::text AS type, status::text AS status, subject_email::text AS email, identity_verification_required AS idv
      FROM privacy_requests WHERE organization_id = ${orgId}::uuid AND id = ${requestId}::uuid`;
    if (!r) throw new NotFoundError("Privacy request not found.");
    return r;
  }

  private async record(tx: TenantTx, ctx: OrgContext, a: Actor, requestId: string, row: Row, action: "find" | "erase", status: string, summary: unknown, error: string | null) {
    await tx.$executeRaw`
      INSERT INTO data_connection_runs (id, organization_id, connection_id, request_id, action, status, provider, connection_name, summary, error, actor_user_id)
      VALUES (${uuidv7()}::uuid, ${ctx.orgId}::uuid, ${row.id}::uuid, ${requestId}::uuid, ${action}, ${status}, ${row.provider}, ${row.name},
              ${JSON.stringify(summary)}::jsonb, ${error}, ${a.userId}::uuid)`;
  }

  /**
   * The person an access or portability request is about. Refuses closed requests and, when the request needs
   * identity verification, anyone not yet verified: nothing about a person is compiled for an unverified requester.
   */
  async accessSubject(ctx: OrgContext, a: Actor, requestId: string) {
    return this.tx(ctx, a, async (tx) => {
      const req = await this.request(tx, ctx.orgId, requestId);
      if (req.type !== "ACCESS" && req.type !== "DATA_PORTABILITY") throw new BadRequestError("An access package is only for access and data portability requests.");
      if (CLOSED.includes(req.status)) throw new ConflictError("This request is closed.");
      if (req.idv) {
        const [v] = await tx.$queryRaw<{ decision: string | null; expires_at: Date | null }[]>`
          SELECT d.decision, a.expires_at FROM privacy_identity_verification_attempts a
          LEFT JOIN privacy_identity_verification_decisions d ON d.organization_id = a.organization_id AND d.verification_id = a.id
          WHERE a.organization_id = ${ctx.orgId}::uuid AND a.request_id = ${requestId}::uuid
          ORDER BY a.created_at DESC, a.id DESC LIMIT 1`;
        if (!v || v.decision !== "VERIFIED" || (v.expires_at && v.expires_at <= new Date())) {
          throw new ForbiddenError("Verify the person's identity before compiling their data.");
        }
      }
      return { type: req.type, email: req.email };
    });
  }

  async hasConnections(ctx: OrgContext, a: Actor) {
    return (await this.tx(ctx, a, (tx) => this.rows(tx, ctx.orgId))).length > 0;
  }

  /** Looks the person up by email in every connected system. Staff see the records; only counts and ids are stored. */
  async find(ctx: OrgContext, a: Actor, requestId: string) {
    const { req, rows, wf } = await this.tx(ctx, a, async (tx) => {
      const req = await this.request(tx, ctx.orgId, requestId);
      const [w] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM dsr_workflows WHERE organization_id = ${ctx.orgId}::uuid AND request_id = ${requestId}::uuid`;
      return { req, rows: await this.rows(tx, ctx.orgId), wf: Boolean(w) };
    });
    if (!rows.length) throw new BadRequestError("No systems are connected yet. Connect Shopify, HubSpot, Salesforce or Mailchimp under Connect > Customer systems.");
    const results: { connectionId: string; provider: Provider; providerName: string; name: string; status: "found" | "not_found" | "error"; records: FoundRecord[]; error: string | null }[] = [];
    for (const row of rows) {
      try {
        const { records } = await this.connector(row).find(req.email);
        results.push({ connectionId: row.id, provider: row.provider, providerName: LABEL[row.provider], name: row.name, status: records.length ? "found" : "not_found", records, error: null });
      } catch (e) {
        const msg = e instanceof ConnectorError ? e.message : "The search failed.";
        if (!(e instanceof ConnectorError)) this.logger.warn({ err: e, provider: row.provider }, "data connection search failed");
        results.push({ connectionId: row.id, provider: row.provider, providerName: LABEL[row.provider], name: row.name, status: "error", records: [], error: msg });
      }
    }
    await this.tx(ctx, a, async (tx) => {
      for (const r of results) {
        const row = rows.find((x) => x.id === r.connectionId)!;
        await this.record(tx, ctx, a, requestId, row, "find", r.status, { count: r.records.length, records: r.records.map((x) => ({ kind: x.kind, id: x.id })) }, r.error);
        // The request workflow's discovery log, so the search counts towards the workflow's checks.
        if (wf) {
          await tx.$executeRaw`
            INSERT INTO dsr_discovery_records (id, organization_id, request_id, system_name, system_identifier, search_criteria_summary, result,
                                               record_count_estimate, notes, is_automated, searched_by_id, searched_at)
            VALUES (${uuidv7()}::uuid, ${ctx.orgId}::uuid, ${requestId}::uuid, ${`${r.providerName}: ${r.name}`}, ${row.config.shop ?? row.config.instanceUrl ?? "hubspot"},
                    'Email address of the requester', ${r.status === "found" ? "DATA_FOUND" : r.status === "not_found" ? "NO_DATA_FOUND" : "ERROR"}::dsr_discovery_result,
                    ${r.records.length}, ${r.error}, true, ${a.userId}::uuid, now())`;
        }
      }
      await this.log(tx, ctx, a, "data_connection.searched", "privacy_request", requestId, {
        systems: results.map((r) => ({ provider: r.provider, name: r.name, status: r.status, count: r.records.length })),
      });
    });
    return { requestType: req.type, results };
  }

  /**
   * Erases the person in the chosen systems. Only for erasure requests that are still open, with a verified
   * identity when the request needs one, and, when the request has a workflow, an approved erasure execution.
   */
  async erase(ctx: OrgContext, a: Actor, requestId: string, connectionIds: string[]) {
    const { req, rows } = await this.tx(ctx, a, async (tx) => {
      const req = await this.request(tx, ctx.orgId, requestId);
      if (req.type !== "ERASURE") throw new BadRequestError("Deleting data in connected systems is only for erasure requests.");
      if (CLOSED.includes(req.status)) throw new ConflictError("This request is closed.");
      if (req.idv) {
        const [v] = await tx.$queryRaw<{ decision: string | null; expires_at: Date | null }[]>`
          SELECT d.decision, a.expires_at FROM privacy_identity_verification_attempts a
          LEFT JOIN privacy_identity_verification_decisions d ON d.organization_id = a.organization_id AND d.verification_id = a.id
          WHERE a.organization_id = ${ctx.orgId}::uuid AND a.request_id = ${requestId}::uuid
          ORDER BY a.created_at DESC, a.id DESC LIMIT 1`;
        if (!v || v.decision !== "VERIFIED" || (v.expires_at && v.expires_at <= new Date())) {
          throw new ForbiddenError("Verify the person's identity before deleting their data.");
        }
      }
      const [w] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM dsr_workflows WHERE organization_id = ${ctx.orgId}::uuid AND request_id = ${requestId}::uuid`;
      if (w) {
        const [ok] = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM dsr_approvals WHERE organization_id = ${ctx.orgId}::uuid AND request_id = ${requestId}::uuid
            AND stage = 'ERASURE_EXECUTION' AND status = 'APPROVED' LIMIT 1`;
        if (!ok) throw new ForbiddenError("Erasure execution has not been approved in the request workflow yet.");
      }
      return { req, rows: await this.rows(tx, ctx.orgId) };
    });
    const chosen = rows.filter((r) => connectionIds.includes(r.id));
    if (!chosen.length) throw new BadRequestError("Choose at least one connected system.");
    const results: { connectionId: string; providerName: string; name: string; status: EraseResult["status"] | "error"; erased: EraseResult["erased"]; note: string | null; error: string | null }[] = [];
    for (const row of chosen) {
      try {
        const r = await this.connector(row).erase(req.email);
        results.push({ connectionId: row.id, providerName: LABEL[row.provider], name: row.name, status: r.status, erased: r.erased, note: r.note, error: null });
      } catch (e) {
        const msg = e instanceof ConnectorError ? e.message : "The deletion failed.";
        if (!(e instanceof ConnectorError)) this.logger.warn({ err: e, provider: row.provider }, "data connection erase failed");
        results.push({ connectionId: row.id, providerName: LABEL[row.provider], name: row.name, status: "error", erased: [], note: null, error: msg });
      }
    }
    await this.tx(ctx, a, async (tx) => {
      for (const r of results) {
        const row = chosen.find((x) => x.id === r.connectionId)!;
        await this.record(tx, ctx, a, requestId, row, "erase", r.status, { erased: r.erased, note: r.note }, r.error);
      }
      await tx.$executeRaw`
        INSERT INTO privacy_request_events (id, organization_id, request_id, actor_user_id, event_type, event_data)
        VALUES (${uuidv7()}::uuid, ${ctx.orgId}::uuid, ${requestId}::uuid, ${a.userId}::uuid, 'external_erasure',
                ${JSON.stringify({ systems: results.map((r) => ({ system: `${r.providerName}: ${r.name}`, status: r.status, records: r.erased.length })) })}::jsonb)`;
      await this.log(tx, ctx, a, "data_connection.erased", "privacy_request", requestId, {
        systems: results.map((r) => ({ system: `${r.providerName}: ${r.name}`, status: r.status, records: r.erased.length })),
      });
    });
    return { results };
  }

  /** Looks an email address up in every connected system without tying it to a request (for the "everything we hold on this person" report). */
  async lookup(ctx: OrgContext, a: Actor, email: string) {
    const rows = await this.tx(ctx, a, (tx) => this.rows(tx, ctx.orgId));
    const results: { connectionId: string; provider: Provider; providerName: string; name: string; status: "found" | "not_found" | "error"; records: FoundRecord[]; error: string | null }[] = [];
    for (const row of rows) {
      try {
        const { records } = await this.connector(row).find(email);
        results.push({ connectionId: row.id, provider: row.provider, providerName: LABEL[row.provider], name: row.name, status: records.length ? "found" : "not_found", records, error: null });
      } catch (e) {
        const msg = e instanceof ConnectorError ? e.message : "The search failed.";
        if (!(e instanceof ConnectorError)) this.logger.warn({ err: e, provider: row.provider }, "data connection lookup failed");
        results.push({ connectionId: row.id, provider: row.provider, providerName: LABEL[row.provider], name: row.name, status: "error", records: [], error: msg });
      }
    }
    await this.tx(ctx, a, (tx) => this.log(tx, ctx, a, "data_connection.person_lookup", "organization", ctx.orgId, {
      systems: results.map((r) => ({ provider: r.provider, name: r.name, status: r.status, count: r.records.length })),
    }));
    return results;
  }

  async runs(ctx: OrgContext, a: Actor, requestId: string) {
    return this.tx(ctx, a, async (tx) => {
      await this.request(tx, ctx.orgId, requestId);
      return tx.$queryRaw<Record<string, unknown>[]>`
        SELECT r.id, r.action, r.status, r.provider, r.connection_name AS "connectionName", r.summary, r.error, r.created_at AS "createdAt",
               u.display_name AS "actorName"
        FROM data_connection_runs r LEFT JOIN users u ON u.id = r.actor_user_id
        WHERE r.organization_id = ${ctx.orgId}::uuid AND r.request_id = ${requestId}::uuid ORDER BY r.created_at DESC LIMIT 50`;
    });
  }
}

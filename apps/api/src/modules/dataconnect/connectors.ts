import { createHash } from "node:crypto";
/**
 * Customers' own systems (Shopify, HubSpot, Salesforce): find a person's records by email address and erase them.
 * Server-side only. Every call goes to the provider's own domain over HTTPS, with redirects refused and a timeout.
 */
export type Provider = "shopify" | "hubspot" | "salesforce" | "mailchimp";
export interface FoundRecord {
  kind: string;            // "Customer", "Contact", "Lead"
  id: string;              // the provider's record id
  label: string;           // a name to show staff
  fields: Record<string, string | number | null>;
}
export interface FindResult { records: FoundRecord[] }
export interface EraseResult {
  status: "done" | "queued" | "not_found";
  erased: { kind: string; id: string }[];
  note: string | null;
}
export interface DataConnector {
  test(): Promise<string>;
  find(email: string): Promise<FindResult>;
  erase(email: string): Promise<EraseResult>;
}
export class ConnectorError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "ConnectorError";
  }
}

export type Fetch = typeof fetch;
const TIMEOUT_MS = 15_000;

/** Test hook: in development and tests every provider call can be sent to a local mock. Never in production. */
function target(url: string): { url: string; headers: Record<string, string> } {
  const base = process.env.DATA_CONNECTOR_TEST_BASE;
  if (!base || process.env.NODE_ENV === "production") return { url, headers: {} };
  const u = new URL(url);
  return { url: base.replace(/\/+$/, "") + u.pathname + u.search, headers: { "x-test-host": u.host } };
}

async function call(f: Fetch, url: string, init: RequestInit & { json?: unknown; form?: Record<string, string> } = {}) {
  const t = target(url);
  const headers = new Headers(init.headers);
  for (const [k, v] of Object.entries(t.headers)) headers.set(k, v);
  let body = init.body;
  if (init.json !== undefined) { headers.set("content-type", "application/json"); body = JSON.stringify(init.json); }
  if (init.form) { headers.set("content-type", "application/x-www-form-urlencoded"); body = new URLSearchParams(init.form).toString(); }
  headers.set("accept", "application/json");
  let res: Response;
  try {
    res = await f(t.url, { ...init, headers, body, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new ConnectorError("The system could not be reached. Check the address and try again.");
  }
  const text = await res.text();
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  return { status: res.status, ok: res.ok, data: (data ?? {}) as Record<string, unknown> };
}

const authError = (status: number, what: string) =>
  status === 401 || status === 403
    ? new ConnectorError(`${what} refused the credentials (HTTP ${status}). Check the token or app secret and its permissions.`, status)
    : new ConnectorError(`${what} answered HTTP ${status}.`, status);
const same = (a: unknown, b: string) => typeof a === "string" && a.trim().toLowerCase() === b.toLowerCase();
const str = (v: unknown) => (typeof v === "string" && v ? v : null);

// ------------------------------------------------------------------------------------------------ Shopify
export interface ShopifyConfig { shop: string }
export type ShopifySecret = { accessToken: string } | { clientId: string; clientSecret: string };
const SHOPIFY_API = "2025-01";

export class ShopifyConnector implements DataConnector {
  private token: { value: string; until: number } | null = null;
  constructor(private readonly cfg: ShopifyConfig, private readonly secret: ShopifySecret, private readonly f: Fetch = fetch) {}

  private async accessToken(): Promise<string> {
    if ("accessToken" in this.secret) return this.secret.accessToken;
    if (this.token && Date.now() < this.token.until) return this.token.value;
    // Client credentials grant for apps made in the Shopify Dev Dashboard (tokens last 24 hours).
    const r = await call(this.f, `https://${this.cfg.shop}/admin/oauth/access_token`, {
      method: "POST",
      form: { grant_type: "client_credentials", client_id: this.secret.clientId, client_secret: this.secret.clientSecret },
    });
    const token = str(r.data.access_token);
    if (!r.ok || !token) {
      const why = str(r.data.error_description) ?? str(r.data.error);
      throw new ConnectorError(`Shopify did not issue a token${why ? `: ${why}` : ` (HTTP ${r.status})`}. The app must belong to the same Shopify organization as the store.`, r.status);
    }
    const expires = Number(r.data.expires_in ?? 3600);
    this.token = { value: token, until: Date.now() + Math.max(60, expires - 120) * 1000 };
    return token;
  }

  private async gql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    const r = await call(this.f, `https://${this.cfg.shop}/admin/api/${SHOPIFY_API}/graphql.json`, {
      method: "POST",
      headers: { "x-shopify-access-token": await this.accessToken() },
      json: { query, variables },
    });
    if (!r.ok) throw authError(r.status, "Shopify");
    const errors = r.data.errors as { message?: string }[] | undefined;
    if (Array.isArray(errors) && errors.length) {
      const msg = errors.map((e) => e.message).filter(Boolean).join("; ");
      throw new ConnectorError(/access/i.test(msg) ? `Shopify: ${msg}. Give the app the read_customers and write_customer_data_erasure scopes.` : `Shopify: ${msg}`);
    }
    return r.data.data as T;
  }

  async test() {
    const d = await this.gql<{ shop: { name: string } }>("{ shop { name } }");
    return `Connected to the Shopify store ${d.shop.name}.`;
  }

  async find(email: string): Promise<FindResult> {
    const d = await this.gql<{ customers: { nodes: Record<string, unknown>[] } }>(
      `query($q: String!) { customers(first: 10, query: $q) { nodes { id email firstName lastName phone createdAt numberOfOrders } } }`,
      { q: `email:"${email}"` },
    );
    // Shopify's search is not exact: keep only the same address.
    const nodes = (d.customers?.nodes ?? []).filter((n) => same(n.email, email));
    return {
      records: nodes.map((n) => ({
        kind: "Customer",
        id: String(n.id),
        label: [str(n.firstName), str(n.lastName)].filter(Boolean).join(" ") || String(n.email),
        fields: { Email: str(n.email), Phone: str(n.phone), "Customer since": str(n.createdAt), Orders: n.numberOfOrders === null || n.numberOfOrders === undefined ? null : Number(n.numberOfOrders) },
      })),
    };
  }

  async erase(email: string): Promise<EraseResult> {
    const { records } = await this.find(email);
    if (!records.length) return { status: "not_found", erased: [], note: null };
    const erased: EraseResult["erased"] = [];
    for (const r of records) {
      const d = await this.gql<{ customerRequestDataErasure: { customerId: string | null; userErrors: { message: string }[] } }>(
        `mutation($id: ID!) { customerRequestDataErasure(customerId: $id) { customerId userErrors { field message code } } }`,
        { id: r.id },
      );
      const errs = d.customerRequestDataErasure?.userErrors ?? [];
      if (errs.length) throw new ConnectorError(`Shopify refused the erasure: ${errs.map((e) => e.message).join("; ")}`);
      erased.push({ kind: r.kind, id: r.id });
    }
    return { status: "queued", erased, note: "Shopify has accepted the erasure request and completes it on its own schedule." };
  }
}

// ------------------------------------------------------------------------------------------------ HubSpot
export type HubSpotSecret = { accessToken: string };
const HUBSPOT = "https://api.hubapi.com";

export class HubSpotConnector implements DataConnector {
  constructor(private readonly secret: HubSpotSecret, private readonly f: Fetch = fetch) {}
  private auth() { return { authorization: `Bearer ${this.secret.accessToken}` }; }

  async test() {
    const r = await call(this.f, `${HUBSPOT}/crm/v3/objects/contacts?limit=1`, { headers: this.auth() });
    if (!r.ok) throw authError(r.status, "HubSpot");
    return "Connected to HubSpot.";
  }

  async find(email: string): Promise<FindResult> {
    const r = await call(this.f, `${HUBSPOT}/crm/v3/objects/contacts/search`, {
      method: "POST",
      headers: this.auth(),
      json: { filterGroups: [{ filters: [{ propertyName: "email", operator: "EQ", value: email }] }], properties: ["email", "firstname", "lastname", "phone", "createdate"], limit: 10 },
    });
    if (!r.ok) throw authError(r.status, "HubSpot");
    const results = (Array.isArray(r.data.results) ? r.data.results : []) as { id: string; properties?: Record<string, unknown> }[];
    return {
      records: results.filter((x) => same(x.properties?.email, email)).map((x) => ({
        kind: "Contact",
        id: String(x.id),
        label: [str(x.properties?.firstname), str(x.properties?.lastname)].filter(Boolean).join(" ") || String(x.properties?.email),
        fields: { Email: str(x.properties?.email), Phone: str(x.properties?.phone), Created: str(x.properties?.createdate) },
      })),
    };
  }

  async erase(email: string): Promise<EraseResult> {
    const { records } = await this.find(email);
    if (!records.length) return { status: "not_found", erased: [], note: null };
    // GDPR delete by email: removes the contact and its associations, and blocks the address from being re-added.
    const r = await call(this.f, `${HUBSPOT}/crm/v3/objects/contacts/gdpr-delete`, {
      method: "POST", headers: this.auth(), json: { idProperty: "email", objectId: email },
    });
    if (r.status === 404) return { status: "not_found", erased: [], note: null };
    if (!r.ok) throw authError(r.status, "HubSpot");
    return { status: "done", erased: records.map((x) => ({ kind: x.kind, id: x.id })), note: "Permanently deleted with HubSpot's GDPR delete." };
  }
}

// ------------------------------------------------------------------------------------------------ Mailchimp
export interface MailchimpSecret { apiKey: string }
/** A Mailchimp API key ends in its data center, like "…-us21". That decides which address to call. */
export const mailchimpDc = (key: string) => /^[0-9a-f]{20,40}-([a-z]{2}\d{1,2})$/i.exec(key.trim())?.[1]?.toLowerCase() ?? null;

export class MailchimpConnector implements DataConnector {
  private readonly base: string;
  constructor(private readonly secret: MailchimpSecret, private readonly f: Fetch = fetch) {
    const dc = mailchimpDc(secret.apiKey);
    if (!dc) throw new ConnectorError("That does not look like a Mailchimp API key. It ends with a dash and a code, like -us21.");
    this.base = `https://${dc}.api.mailchimp.com/3.0`;
  }
  private auth() { return { authorization: `Basic ${Buffer.from(`antimora:${this.secret.apiKey.trim()}`).toString("base64")}` }; }
  private hash(email: string) { return createHash("md5").update(email.trim().toLowerCase()).digest("hex"); }

  async test() {
    const r = await call(this.f, `${this.base}/ping`, { headers: this.auth() });
    if (!r.ok) throw authError(r.status, "Mailchimp");
    return "Connected to Mailchimp.";
  }

  private async audiences(): Promise<{ id: string; name: string }[]> {
    const r = await call(this.f, `${this.base}/lists?count=100&fields=lists.id,lists.name`, { headers: this.auth() });
    if (!r.ok) throw authError(r.status, "Mailchimp");
    return ((Array.isArray(r.data.lists) ? r.data.lists : []) as { id: string; name?: string }[]).map((l) => ({ id: String(l.id), name: str(l.name) ?? String(l.id) }));
  }

  async find(email: string): Promise<FindResult> {
    const records: FoundRecord[] = [];
    for (const a of await this.audiences()) {
      const r = await call(this.f, `${this.base}/lists/${a.id}/members/${this.hash(email)}`, { headers: this.auth() });
      if (r.status === 404) continue;
      if (!r.ok) throw authError(r.status, "Mailchimp");
      if (!same(r.data.email_address, email)) continue;
      const m = (r.data.merge_fields ?? {}) as Record<string, unknown>;
      records.push({
        kind: "Subscriber",
        id: `${a.id}:${this.hash(email)}`,
        label: [str(m.FNAME), str(m.LNAME)].filter(Boolean).join(" ") || String(r.data.email_address),
        fields: { Email: str(r.data.email_address), Audience: a.name, Status: str(r.data.status), Phone: str(m.PHONE), Joined: str(r.data.timestamp_opt) },
      });
    }
    return { records };
  }

  async erase(email: string): Promise<EraseResult> {
    const { records } = await this.find(email);
    if (!records.length) return { status: "not_found", erased: [], note: null };
    const erased: EraseResult["erased"] = [];
    for (const rec of records) {
      const [list, h] = rec.id.split(":");
      const r = await call(this.f, `${this.base}/lists/${list}/members/${h}/actions/delete-permanent`, { method: "POST", headers: this.auth() });
      if (r.status === 404) continue;
      if (!r.ok) throw authError(r.status, "Mailchimp");
      erased.push({ kind: rec.kind, id: rec.id });
    }
    return { status: erased.length ? "done" : "not_found", erased, note: "Permanently deleted from each Mailchimp audience. The address cannot be re-imported later." };
  }
}

// ------------------------------------------------------------------------------------------------ Salesforce
export interface SalesforceConfig { instanceUrl: string }
export type SalesforceSecret = { clientId: string; clientSecret: string };
const SF_API = "v60.0";
export const salesforceHost = (h: string) => /^[a-z0-9-]+(\.[a-z0-9-]+)*\.(my\.salesforce\.com|salesforce\.com|force\.com)$/.test(h);

export class SalesforceConnector implements DataConnector {
  private token: { value: string; base: string; until: number } | null = null;
  constructor(private readonly cfg: SalesforceConfig, private readonly secret: SalesforceSecret, private readonly f: Fetch = fetch) {}

  private async session() {
    if (this.token && Date.now() < this.token.until) return this.token;
    const r = await call(this.f, `${this.cfg.instanceUrl}/services/oauth2/token`, {
      method: "POST",
      form: { grant_type: "client_credentials", client_id: this.secret.clientId, client_secret: this.secret.clientSecret },
    });
    const token = str(r.data.access_token);
    if (!r.ok || !token) {
      const why = str(r.data.error_description) ?? str(r.data.error);
      throw new ConnectorError(`Salesforce did not issue a token${why ? `: ${why}` : ` (HTTP ${r.status})`}. Turn on the client credentials flow for the connected app and choose a Run As user.`, r.status);
    }
    // Use the instance Salesforce returns, but only if it is still a Salesforce domain.
    let base = this.cfg.instanceUrl;
    const inst = str(r.data.instance_url);
    if (inst) { const u = new URL(inst); if (u.protocol === "https:" && salesforceHost(u.hostname)) base = u.origin; }
    this.token = { value: token, base, until: Date.now() + 25 * 60_000 };
    return this.token;
  }

  private async query(soql: string) {
    const s = await this.session();
    const r = await call(this.f, `${s.base}/services/data/${SF_API}/query?q=${encodeURIComponent(soql)}`, { headers: { authorization: `Bearer ${s.value}` } });
    if (!r.ok) throw authError(r.status, "Salesforce");
    return (Array.isArray(r.data.records) ? r.data.records : []) as Record<string, unknown>[];
  }

  async test() {
    await this.query("SELECT Id FROM Contact LIMIT 1");
    return "Connected to Salesforce.";
  }

  async find(email: string): Promise<FindResult> {
    const e = email.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
    const contacts = await this.query(`SELECT Id, FirstName, LastName, Email, Phone, CreatedDate FROM Contact WHERE Email = '${e}' LIMIT 50`);
    const leads = await this.query(`SELECT Id, FirstName, LastName, Email, Phone, Company, CreatedDate FROM Lead WHERE Email = '${e}' AND IsConverted = false LIMIT 50`);
    const rec = (kind: string) => (x: Record<string, unknown>): FoundRecord => ({
      kind, id: String(x.Id),
      label: [str(x.FirstName), str(x.LastName)].filter(Boolean).join(" ") || String(x.Email),
      fields: { Email: str(x.Email), Phone: str(x.Phone), ...(kind === "Lead" ? { Company: str(x.Company) } : {}), Created: str(x.CreatedDate) },
    });
    return { records: [...contacts.map(rec("Contact")), ...leads.map(rec("Lead"))] };
  }

  async erase(email: string): Promise<EraseResult> {
    const { records } = await this.find(email);
    if (!records.length) return { status: "not_found", erased: [], note: null };
    const s = await this.session();
    const erased: EraseResult["erased"] = [];
    for (const r of records) {
      const d = await call(this.f, `${s.base}/services/data/${SF_API}/sobjects/${r.kind}/${encodeURIComponent(r.id)}`, {
        method: "DELETE", headers: { authorization: `Bearer ${s.value}` },
      });
      if (d.status === 404) continue;
      if (!d.ok) throw authError(d.status, "Salesforce");
      erased.push({ kind: r.kind, id: r.id });
    }
    return { status: erased.length ? "done" : "not_found", erased, note: "Deleted records stay in the Salesforce Recycle Bin until it is emptied (Salesforce keeps them up to 15 days)." };
  }
}

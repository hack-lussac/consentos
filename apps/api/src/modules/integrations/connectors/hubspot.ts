import { crmFetch } from "./http.js";
import type { ConsentSyncRecord, CrmConnector } from "./types.js";
export class HubSpotConnector implements CrmConnector {
  readonly provider = "hubspot" as const;
  constructor(private readonly accessToken: string) { if (!accessToken) throw new Error("HubSpot access token is required."); }
  async upsertConsent(record: ConsentSyncRecord) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(record.email)) throw new Error("A valid contact email is required for CRM sync.");
    const properties = { email: record.email, consentos_analytics_consent: String(record.analytics), consentos_marketing_consent: String(record.marketing), consentos_functional_consent: String(record.functional), consentos_consent_updated_at: record.updatedAt };
    const found = await crmFetch("https://api.hubapi.com/crm/v3/objects/contacts/search", this.accessToken, { method: "POST", body: JSON.stringify({ filterGroups: [{ filters: [{ propertyName: "email", operator: "EQ", value: record.email }] }], properties: ["email"], limit: 1 }) });
    const results = Array.isArray(found.results) ? found.results as Array<{ id: string }> : [];
    if (results[0]?.id) {
      await crmFetch(`https://api.hubapi.com/crm/v3/objects/contacts/${encodeURIComponent(results[0].id)}`, this.accessToken, { method: "PATCH", body: JSON.stringify({ properties }) });
      return { externalId: results[0].id };
    }
    const created = await crmFetch("https://api.hubapi.com/crm/v3/objects/contacts", this.accessToken, { method: "POST", body: JSON.stringify({ properties }) });
    return { externalId: String(created.id ?? "") };
  }
}

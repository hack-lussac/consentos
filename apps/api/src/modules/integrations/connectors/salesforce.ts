import { crmFetch } from "./http.js";
import type { ConsentSyncRecord, CrmConnector } from "./types.js";
export class SalesforceConnector implements CrmConnector {
  readonly provider = "salesforce" as const;
  private base: string;
  constructor(instanceUrl: string, private readonly accessToken: string) {
    const u = new URL(instanceUrl);
    if (u.protocol !== "https:" || !(u.hostname.endsWith(".salesforce.com") || u.hostname.endsWith(".force.com"))) throw new Error("Salesforce instance URL must be a Salesforce HTTPS domain.");
    this.base = u.origin; if (!accessToken) throw new Error("Salesforce access token is required.");
  }
  async upsertConsent(record: ConsentSyncRecord) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(record.email)) throw new Error("A valid contact email is required for CRM sync.");
    const query = `SELECT Id FROM Contact WHERE Email = '${record.email.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}' LIMIT 1`;
    const found = await crmFetch(`${this.base}/services/data/v60.0/query?q=${encodeURIComponent(query)}`, this.accessToken);
    const records = Array.isArray(found.records) ? found.records as Array<{ Id: string }> : [];
    const fields = { ConsentOS_Analytics__c: record.analytics, ConsentOS_Marketing__c: record.marketing, ConsentOS_Functional__c: record.functional, ConsentOS_Consent_Updated_At__c: record.updatedAt };
    if (records[0]?.Id) {
      await crmFetch(`${this.base}/services/data/v60.0/sobjects/Contact/${encodeURIComponent(records[0].Id)}`, this.accessToken, { method: "PATCH", body: JSON.stringify(fields) });
      return { externalId: records[0].Id };
    }
    const created = await crmFetch(`${this.base}/services/data/v60.0/sobjects/Contact`, this.accessToken, { method: "POST", body: JSON.stringify({ Email: record.email, ...fields }) });
    return { externalId: String(created.id ?? "") };
  }
}

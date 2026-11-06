export type ConsentSyncRecord = { email: string; analytics: boolean; marketing: boolean; functional: boolean; updatedAt: string };
export interface CrmConnector { readonly provider: "salesforce" | "hubspot"; upsertConsent(record: ConsentSyncRecord): Promise<{ externalId: string }>; }
export class ConnectorError extends Error { constructor(message: string, public readonly retryable: boolean, public readonly status?: number) { super(message); this.name = "ConnectorError"; } }

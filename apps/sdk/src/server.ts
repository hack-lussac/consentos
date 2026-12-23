import { verifyWebhookSignature } from "./webhook-signature.js";
export { verifyWebhookSignature };
export type { WebhookSignatureInput } from "./webhook-signature.js";

export type ConsentOSServerOptions = { baseUrl: string; apiKey: string; timeoutMs?: number };
export class ConsentOSApiError extends Error {
  constructor(message: string, public readonly status: number, public readonly code?: string) { super(message); this.name = "ConsentOSApiError"; }
}

/** Server-side API client. Never expose this API key in a browser bundle. */
export class ConsentOSServerClient {
  private readonly baseUrl: string;
  constructor(private readonly options: ConsentOSServerOptions) {
    const url = new URL(options.baseUrl);
    if (url.protocol !== "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") throw new Error("ANTIMORA API URL must use HTTPS.");
    this.baseUrl = url.toString().replace(/\/$/, "");
  }
  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), this.options.timeoutMs ?? 10000);
    try {
      const response = await fetch(new URL(path.replace(/^\//, ""), `${this.baseUrl}/`), { ...init, signal: controller.signal, headers: { authorization: `Bearer ${this.options.apiKey}`, accept: "application/json", ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers } });
      const data = await response.json().catch(() => null) as { error?: { message?: string; code?: string } } | null;
      if (!response.ok) throw new ConsentOSApiError(data?.error?.message ?? `ANTIMORA request failed (${response.status}).`, response.status, data?.error?.code);
      return data as T;
    } finally { clearTimeout(timer); }
  }
  whoAmI<T = { data: { organizationId: string; apiKeyId: string; scopes: string[] } }>() { return this.request<T>("/api/v1/integrations/machine/whoami"); }
  lookupConsent<T = unknown>(input: { subjectRef: string; subjectKind?: "user" | "visitor" }) { return this.request<T>("/api/v1/integrations/machine/consents/lookup", { method: "POST", body: JSON.stringify({ ...input, subjectKind: input.subjectKind ?? "user" }) }); }
  /** May I contact or process these people (up to 50) for these purposes? A person is allowed only when every purpose is currently granted. */
  checkConsent<T = { data: { checkedAt: string; allowed: number; refused: number; results: Array<{ subjectRef: string; subjectKind: string; found: boolean; allowed: boolean; purposes: Record<string, "granted" | "denied" | "withdrawn" | "expired" | "none"> }> } }>(input: { subjects: Array<{ subjectRef: string; subjectKind?: "user" | "visitor" }>; purposes: string[] }) { return this.request<T>("/api/v1/integrations/machine/consents/check", { method: "POST", body: JSON.stringify(input) }); }
  getConsentReceipt<T = unknown>(input: { subjectRef: string; subjectKind?: "user" | "visitor" }) { return this.request<T>("/api/v1/integrations/machine/consents/receipt", { method: "POST", body: JSON.stringify({ ...input, subjectKind: input.subjectKind ?? "user" }) }); }
  recordConsent<T = unknown>(input: { websiteId: string; subjectRef: string; subjectKind?: "user" | "visitor"; decisions: Array<{ purpose: string; action: "grant" | "deny" | "withdraw" }>; jurisdiction?: string }) { return this.request<T>("/api/v1/integrations/machine/consents", { method: "POST", body: JSON.stringify(input) }); }
  withdrawConsent<T = unknown>(input: { websiteId: string; subjectRef: string; subjectKind?: "user" | "visitor"; purposes?: string[] }) { return this.request<T>("/api/v1/integrations/machine/consents/withdraw", { method: "POST", body: JSON.stringify(input) }); }
  listPrivacyRequests<T = unknown>(query: { limit?: number; status?: string } = {}) { const params = new URLSearchParams(); if (query.limit) params.set("limit", String(query.limit)); if (query.status) params.set("status", query.status); return this.request<T>(`/api/v1/integrations/machine/privacy/requests${params.toString() ? `?${params}` : ""}`); }
}

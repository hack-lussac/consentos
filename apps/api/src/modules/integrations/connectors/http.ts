import { ConnectorError } from "./types.js";
export async function crmFetch(url: string, token: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("authorization", `Bearer ${token}`);
  headers.set("content-type", "application/json");
  const response = await fetch(url, { ...init, headers, redirect: "error", signal: AbortSignal.timeout(10000) });
  const body = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) throw new ConnectorError(`CRM provider returned HTTP ${response.status}.`, response.status === 408 || response.status === 429 || response.status >= 500, response.status);
  return body;
}

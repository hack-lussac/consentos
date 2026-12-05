import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { isPublicIpAddress } from "../integrations/index.js";
import { AppError } from "../../common/errors.js";

export class UnsafeTargetError extends AppError {
  constructor() { super(400, "unsafe_scan_target", "The scan target resolves to a restricted or unsupported network address."); }
}

/** Hostnames that must never be contacted by the scanner, whatever they resolve to. */
export function isForbiddenHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  return host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host === "";
}

/**
 * Resolves a hostname and returns its addresses only if ALL of them are public unicast addresses.
 * Callers must connect to one of the returned addresses (DNS pinning) instead of resolving again.
 */
export async function resolvePublicHost(hostname: string): Promise<{ address: string; family: number }[]> {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (isForbiddenHostname(host)) throw new UnsafeTargetError();
  const family = isIP(host);
  if (family) {
    if (!isPublicIpAddress(host)) throw new UnsafeTargetError();
    return [{ address: host, family }];
  }
  let addresses: { address: string; family: number }[];
  try {
    addresses = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw new UnsafeTargetError();
  }
  if (!addresses.length || addresses.some((entry) => !isPublicIpAddress(entry.address))) throw new UnsafeTargetError();
  return addresses;
}

/** Validates a full scan URL: http(s) only, default ports only, no credentials, public addresses only. */
export async function resolvePublicTarget(url: URL): Promise<{ address: string; family: number }[]> {
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new UnsafeTargetError();
  if (url.username || url.password || (url.port && !["80", "443"].includes(url.port))) throw new UnsafeTargetError();
  return resolvePublicHost(url.hostname);
}

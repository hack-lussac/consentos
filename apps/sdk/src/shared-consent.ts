/**
 * Share the visitor's choice between subdomains (www.example.com, shop.example.com, app.example.com).
 * The choice is kept in one small first-party cookie on the parent domain, next to the copy in localStorage.
 * It is the record of the visitor's choice itself, so the cookie works without asking first.
 * It does not cross different domains (example.com and example.org): browsers block that kind of sharing.
 */
export const SHARED_COOKIE = "consentos_shared";

export type CookieJar = { get(): string; set(value: string): void };
export type SharedState = { subjectRef: string; categories: Record<string, boolean>; savedAt: string; versions?: Record<string, number> };

/** The shortest parent domain the browser accepts for a cookie (so never a public suffix such as co.uk), or null. */
export function sharedDomain(hostname: string, jar: CookieJar): string | null {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (!host.includes(".") || /^[\d.]+$/.test(host) || host.includes(":")) return null;
  const labels = host.split(".");
  for (let i = labels.length - 2; i >= 1; i--) {
    const candidate = labels.slice(i).join(".");
    jar.set(`consentos_probe=1; Domain=${candidate}; Path=/; Max-Age=60; SameSite=Lax`);
    const accepted = /(?:^|;\s*)consentos_probe=1(?:;|$)/.test(jar.get());
    jar.set(`consentos_probe=; Domain=${candidate}; Path=/; Max-Age=0; SameSite=Lax`);
    if (accepted) return candidate;
  }
  return null;
}

export function encodeShared(state: SharedState): string { return encodeURIComponent(JSON.stringify(state)); }

export function decodeShared(value: string | null | undefined): SharedState | null {
  if (!value) return null;
  try {
    const s = JSON.parse(decodeURIComponent(value)) as SharedState;
    if (typeof s?.subjectRef !== "string" || typeof s.savedAt !== "string" || !s.categories || typeof s.categories !== "object") return null;
    if (Object.values(s.categories).some((v) => typeof v !== "boolean")) return null;
    return s;
  } catch { return null; }
}

export function readShared(cookieHeader: string): SharedState | null {
  for (const part of cookieHeader.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === SHARED_COOKIE) return decodeShared(part.slice(i + 1).trim());
  }
  return null;
}

/** Writes the choice for a year on the parent domain. Returns false when there is no parent domain to share on. */
export function writeShared(state: SharedState, hostname: string, jar: CookieJar, secure: boolean): boolean {
  const domain = sharedDomain(hostname, jar);
  if (!domain) return false;
  const value = encodeShared(state);
  if (value.length > 3500) return false; // would not fit in a cookie
  jar.set(`${SHARED_COOKIE}=${value}; Domain=${domain}; Path=/; Max-Age=31536000; SameSite=Lax${secure ? "; Secure" : ""}`);
  return true;
}

/** Newest of the two copies of the choice. */
export function newest<T extends { savedAt: string }>(a: T | null, b: T | null): T | null {
  if (!a) return b;
  if (!b) return a;
  return b.savedAt > a.savedAt ? b : a;
}

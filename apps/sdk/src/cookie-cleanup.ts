/** Helpers to delete cookies of categories the visitor has not allowed. */

/** Parent domains a cookie may have been set on, from the full host down to the registrable-looking domain. */
export function domainCandidates(hostname: string, cookieDomain?: string | null): string[] {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  const out = new Set<string>();
  if (!/^[\d.]+$/.test(host) && !host.includes(":")) {
    const labels = host.split(".");
    for (let i = 0; i <= labels.length - 2; i++) out.add(labels.slice(i).join("."));
  }
  const listed = cookieDomain?.toLowerCase().replace(/^\./, "");
  if (listed && (host === listed || host.endsWith(`.${listed}`))) out.add(listed);
  return [...out];
}

/** document.cookie assignments that expire `name` on every plausible domain and path. */
export function cookieDeletionStrings(
  name: string,
  opts: { hostname: string; cookieDomain?: string | null | undefined; cookiePath?: string | null | undefined; currentPath?: string | undefined; secure?: boolean | undefined },
): string[] {
  if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(name)) return []; // not a valid cookie name token
  const paths = new Set<string>(["/"]);
  if (opts.cookiePath && opts.cookiePath.startsWith("/")) paths.add(opts.cookiePath);
  if (opts.currentPath && opts.currentPath.startsWith("/")) {
    const parts = opts.currentPath.split("/").filter(Boolean);
    for (let i = 1; i <= parts.length; i++) paths.add(`/${parts.slice(0, i).join("/")}`);
  }
  const secure = opts.secure || name.startsWith("__Secure-") || name.startsWith("__Host-") ? "; Secure" : "";
  const base = `${name}=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
  const out: string[] = [];
  for (const path of paths) {
    out.push(`${base}; Path=${path}${secure}`);
    if (name.startsWith("__Host-")) continue; // host-only by definition
    for (const domain of domainCandidates(opts.hostname, opts.cookieDomain)) out.push(`${base}; Path=${path}; Domain=${domain}${secure}`);
  }
  return out;
}

/** Names of cookies currently readable by JavaScript (HttpOnly cookies cannot be seen or deleted). */
export function presentCookieNames(cookieHeader: string): Set<string> {
  const names = new Set<string>();
  for (const part of cookieHeader.split(";")) {
    const name = part.split("=")[0]?.trim();
    if (name) names.add(name);
  }
  return names;
}

/**
 * Origins allowed in addition to the static WEB_ORIGIN list: customers' own verified domains.
 * Set once at start-up by the API router; CORS and CSRF consult it only when the static list does not match.
 */
type OriginCheck = (origin: string) => Promise<boolean>;
let extra: OriginCheck | null = null;

export function setDynamicOriginCheck(check: OriginCheck | null): void {
  extra = check;
}

export async function isAllowedOrigin(origin: string | undefined, allowed: ReadonlySet<string>): Promise<boolean> {
  if (!origin) return false;
  if (allowed.has(origin)) return true;
  if (!extra) return false;
  try { return await extra(origin); } catch { return false; }
}

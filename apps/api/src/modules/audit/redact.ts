/**
 * Allow-list-minded metadata sanitiser for audit records: audit logs are retained for years, so they must
 * never contain secrets and should carry as little personal data as possible.
 *  - keys that look secret are dropped entirely (not masked: even their presence can be sensitive)
 *  - strings are capped, nesting and array sizes are bounded
 *  - only JSON-safe primitives survive
 */
const SECRET_KEY =
  /pass(word)?|secret|token|cookie|authori[sz]ation|api[-_]?key|private|pepper|otp|totp|recovery|code|hash|signature|credential/i;
const MAX_STRING = 200;
const MAX_DEPTH = 4;
const MAX_ARRAY = 50;
const MAX_KEYS = 50;

export function sanitizeMetadata(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (depth >= MAX_DEPTH) return "[truncated]";
  if (Array.isArray(value)) return value.slice(0, MAX_ARRAY).map((v) => sanitizeMetadata(v, depth + 1));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, MAX_KEYS)) {
      if (SECRET_KEY.test(k)) continue;
      out[k] = sanitizeMetadata(v, depth + 1);
    }
    return out;
  }
  return null; // functions, symbols, buffers etc.
}

/** Neutralise spreadsheet formula injection in CSV exports (OWASP CSV injection guidance). */
export function csvCell(value: unknown): string {
  let s =
    value === null || value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

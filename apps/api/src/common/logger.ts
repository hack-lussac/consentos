import { pino, type DestinationStream, type Logger } from "pino";

/**
 * Backstop redaction for values developers log explicitly. Primary protection is the
 * allow-list request/response serializers below, which never include headers, query or body.
 */
export const REDACT_PATHS = [
  "password",
  "*.password",
  "newPassword",
  "*.newPassword",
  "token",
  "*.token",
  "*.accessToken",
  "*.refreshToken",
  "*.secret",
  "*.apiKey",
  "*.code",
  "*.recoveryCode",
  "authorization",
  "*.authorization",
  "cookie",
  "*.cookie",
  "headers",
  "*.headers",
  "*.mfaSecret",
];

export function createLogger(opts: { level: string; destination?: DestinationStream }): Logger {
  return pino(
    {
      level: opts.level,
      base: { service: "consentos-api" },
      redact: { paths: REDACT_PATHS, censor: "[REDACTED]" },
      timestamp: pino.stdTimeFunctions.isoTime,
      formatters: { level: (label) => ({ level: label }) },
    },
    opts.destination,
  );
}

/** Strip the query string: it may carry single-use tokens (verification, reset, invitation). */
/** Bearer-style secrets that can appear in a URL path segment (e.g. DSR export download tokens). */
const PATH_SECRET = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[A-Za-z0-9_-]{20,}/gi;

/** Path for logs: no query string, and no secret-bearing path segments. */
export function safePath(url: string | undefined): string {
  if (!url) return "";
  const q = url.indexOf("?");
  const path = q === -1 ? url : url.slice(0, q);
  return path.replace(PATH_SECRET, "[redacted-token]");
}

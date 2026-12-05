import { lookup } from "node:dns/promises";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { isPublicIpAddress } from "../integrations/index.js";
import { withTenant, type Db } from "../../database/index.js";
import { AppError, NotFoundError } from "../../common/errors.js";

const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 8_000;
const MAX_RESPONSE_BYTES = 1_000_000;

class UnsafeTargetError extends AppError {
  constructor() { super(400, "unsafe_scan_target", "The scan target resolves to a restricted or unsupported network address."); }
}

async function resolvePublicTarget(url: URL): Promise<{ address: string; family: number }[]> {
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new UnsafeTargetError();
  }

  if (url.username || url.password || (url.port && !["80", "443"].includes(url.port))) {
    throw new UnsafeTargetError();
  }

  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");

  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    throw new UnsafeTargetError();
  }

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

  if (!addresses.length || addresses.some(entry => !isPublicIpAddress(entry.address))) {
    throw new UnsafeTargetError();
  }

  return addresses;
}

async function requestCookieHeaders(url: URL): Promise<IncomingMessage> {
  const addresses = await resolvePublicTarget(url);
  const selected = addresses[0]!;

  const lookupPinned = ((
    _hostname: string,
    options: number | { all?: boolean; family?: number; hints?: number },
    callback:
      | ((error: NodeJS.ErrnoException | null, address: string, family: number) => void)
      | ((error: NodeJS.ErrnoException | null, addresses: { address: string; family: number }[]) => void),
  ) => {
    if (typeof options === "object" && options.all) {
      (callback as (
        error: NodeJS.ErrnoException | null,
        addresses: { address: string; family: number }[],
      ) => void)(null, [selected]);
    } else {
      (callback as (
        error: NodeJS.ErrnoException | null,
        address: string,
        family: number,
      ) => void)(null, selected.address, selected.family);
    }
  }) as LookupFunction;

  const host = url.hostname.replace(/^\[|\]$/g, "");
  const requestFn = url.protocol === "https:" ? httpsRequest : httpRequest;

  return new Promise((resolve, reject) => {
    const options = {
      method: "GET",
      lookup: lookupPinned,
      timeout: TIMEOUT_MS,
      ...(url.protocol === "https:" && !isIP(host) ? { servername: host } : {}),
      headers: {
        "User-Agent": "ConsentOS-CookieScanner/1.0 (+authorized compliance scan)",
        Accept: "text/html,application/xhtml+xml",
      },
    };

    const req = requestFn(url, options, resolve);

    req.setTimeout(TIMEOUT_MS, () => {
      req.destroy(new Error("Cookie scan request timed out."));
    });

    req.once("error", reject);
    req.end();
  });
}

function parseSetCookie(line: string, host: string) {
  const parts = line.split(";").map((part) => part.trim());
  const first = parts.shift() ?? "";
  const eq = first.indexOf("=");
  if (eq <= 0) return null;
  const attrs = new Map(parts.map((part) => {
    const i = part.indexOf("=");
    return [part.slice(0, i).toLowerCase(), i < 0 ? "" : part.slice(i + 1)] as const;
  }));
  const domain = (attrs.get("domain") || host).replace(/^\./, "").toLowerCase();
  return {
    name: first.slice(0, eq).trim().slice(0, 256), domain,
    path: (attrs.get("path") || "/").slice(0, 512),
    secure: parts.some((p) => p.toLowerCase() === "secure"),
    httpOnly: parts.some((p) => p.toLowerCase() === "httponly"),
    sameSite: attrs.get("samesite")?.slice(0, 20) ?? null,
    duration: attrs.get("max-age") ? `${attrs.get("max-age")} seconds` : attrs.get("expires") ?? "Session",
  };
}

function getSetCookieHeaders(response: IncomingMessage): string[] {
  const value = response.headers["set-cookie"];
  if (Array.isArray(value)) return value;
  return value ? [value] : [];
}

export class CookieService {
  constructor(private readonly db: Db) {}

  async scan(orgId: string, userId: string, websiteId: string, origin: string) {
    const target = new URL(origin);
    await resolvePublicTarget(target);
    const registered = await withTenant(this.db, { organizationId: orgId, userId }, (tx) =>
      tx.website.findFirst({ where: { id: websiteId, organizationId: orgId, status: "active", origins: { some: { origin: target.origin } } }, select: { id: true } }),
    );
    if (!registered) throw new NotFoundError("Website or registered origin not found.");

    const started = new Date();
    const scan = await withTenant(this.db, { organizationId: orgId, userId }, (tx) =>
      tx.$queryRaw<{id:string}[]>`INSERT INTO cookie_scans (organization_id, website_id, status, target_origin) VALUES (${orgId}::uuid, ${websiteId}::uuid, 'FAILED', ${target.origin}) RETURNING id`,
    );
    const scanId = scan[0]!.id;
    try {
      let current = target;
      let response: IncomingMessage | undefined;

      for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        response = await requestCookieHeaders(current);

        const status = response.statusCode ?? 0;

        if ([301, 302, 303, 307, 308].includes(status)) {
          const location = response.headers.location;
          response.destroy();

          if (typeof location !== "string" || !location || hop === MAX_REDIRECTS) {
            throw new AppError(400, "scan_redirect_limit", "Scan stopped because the redirect limit was reached.");
          }

          current = new URL(location, current);

          if (current.origin !== target.origin) throw new UnsafeTargetError();
          continue;
        }

        break;
      }

      if (
        !response ||
        response.statusCode === null || response.statusCode === undefined ||
        response.statusCode < 200 ||
        response.statusCode >= 300
      ) {
        const status = response?.statusCode ?? "unknown";
        response?.destroy();
        throw new AppError(502, "scan_fetch_failed", `Website returned HTTP ${status}.`);
      }

      const len = Number(response.headers["content-length"] ?? 0);

      if (Number.isFinite(len) && len > MAX_RESPONSE_BYTES) {
        response.destroy();
        throw new AppError(413, "scan_response_too_large", "The website response exceeds the scan size limit.");
      }

      const rawCookies = getSetCookieHeaders(response);
      response.destroy();
      const cookies = rawCookies.map((line) => parseSetCookie(line, current.hostname)).filter((x): x is NonNullable<typeof x> => Boolean(x));
      await withTenant(this.db, { organizationId: orgId, userId }, async (tx) => {
        for (const cookie of cookies) {
          const rows = await tx.$queryRaw<{id:string}[]>`
            INSERT INTO cookie_inventory (organization_id, website_id, cookie_name, domain, cookie_path, category, duration, is_first_party, secure, http_only, same_site, classification_source, last_scan_id, first_detected_at, last_detected_at)
            VALUES (${orgId}::uuid, ${websiteId}::uuid, ${cookie.name}, ${cookie.domain}, ${cookie.path}, 'UNCLASSIFIED', ${cookie.duration}, ${cookie.domain === current.hostname}, ${cookie.secure}, ${cookie.httpOnly}, ${cookie.sameSite}, 'scanner', ${scanId}::uuid, now(), now())
            ON CONFLICT (organization_id, website_id, cookie_name, domain, cookie_path)
            DO UPDATE SET duration=EXCLUDED.duration, secure=EXCLUDED.secure, http_only=EXCLUDED.http_only, same_site=EXCLUDED.same_site, last_scan_id=EXCLUDED.last_scan_id, last_detected_at=now()
            RETURNING id`;
          await tx.$executeRaw`INSERT INTO cookie_scan_results (organization_id, scan_id, cookie_id, cookie_name, domain) VALUES (${orgId}::uuid, ${scanId}::uuid, ${rows[0]!.id}::uuid, ${cookie.name}, ${cookie.domain})`;
        }
        await tx.$executeRaw`UPDATE cookie_scans SET status='COMPLETED', completed_at=now(), cookie_count=${cookies.length} WHERE id=${scanId}::uuid AND organization_id=${orgId}::uuid`;
      });
      return { id: scanId, status: "COMPLETED", cookieCount: cookies.length, durationMs: Date.now() - started.getTime(), note: "This HTTP scan detects response Set-Cookie headers only; it does not discover JavaScript-created or third-party browser cookies." };
    } catch (error) {
      await withTenant(this.db, { organizationId: orgId, userId }, (tx) => tx.$executeRaw`UPDATE cookie_scans SET status='FAILED', completed_at=now(), error_code=${error instanceof AppError ? error.code : "scan_failed"} WHERE id=${scanId}::uuid AND organization_id=${orgId}::uuid`);
      throw error;
    }
  }

  listCookies(orgId: string, userId: string, websiteId: string) {
    return withTenant(this.db, { organizationId: orgId, userId }, (tx) => tx.$queryRaw`
      SELECT id, website_id AS "websiteId", cookie_name AS "name", domain, cookie_path AS "path", category,
      purpose, provider, duration, is_first_party AS "isFirstParty", secure, http_only AS "httpOnly", same_site AS "sameSite",
      classification_source AS "classificationSource", first_detected_at AS "firstDetectedAt", last_detected_at AS "lastDetectedAt"
      FROM cookie_inventory WHERE organization_id=${orgId}::uuid AND website_id=${websiteId}::uuid AND archived_at IS NULL ORDER BY category, cookie_name LIMIT 500`);
  }

  updateCookie(orgId: string, userId: string, cookieId: string, patch: {category?: string; purpose?: string; provider?: string|null}) {
    return withTenant(this.db, { organizationId: orgId, userId }, async (tx) => {
      const rows = await tx.$queryRaw<{id:string}[]>`UPDATE cookie_inventory SET category=COALESCE(${patch.category ?? null}::cookie_category, category), purpose=COALESCE(${patch.purpose ?? null}, purpose), provider=CASE WHEN ${patch.provider === undefined} THEN provider ELSE ${patch.provider ?? null} END, classification_source='manual' WHERE id=${cookieId}::uuid AND organization_id=${orgId}::uuid AND archived_at IS NULL RETURNING id`;
      if (!rows.length) throw new NotFoundError("Cookie not found.");
      return { updated: true };
    });
  }

  listScans(orgId: string, userId: string, websiteId: string) {
    return withTenant(this.db, { organizationId: orgId, userId }, (tx) => tx.$queryRaw`
      SELECT id, status, target_origin AS "origin", started_at AS "startedAt", completed_at AS "completedAt", cookie_count AS "cookieCount", error_code AS "errorCode"
      FROM cookie_scans WHERE organization_id=${orgId}::uuid AND website_id=${websiteId}::uuid ORDER BY started_at DESC LIMIT 100`);
  }
}

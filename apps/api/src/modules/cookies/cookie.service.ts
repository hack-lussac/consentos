import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { withTenant, type Db, type TenantTx } from "../../database/index.js";
import { AppError, NotFoundError } from "../../common/errors.js";
import { classifyCookie, KNOWN_COOKIE_RULE_COUNT } from "./cookie-classifier.js";
import { lifetimeDays, suggestCookie } from "./cookie-sense.js";
import { resolvePublicTarget, UnsafeTargetError } from "./safe-target.js";
import {
  browserScannerAvailable,
  browserScanSlotsFree,
  defaultExtraPages,
  runBrowserScan,
  type ConsentAction,
  type ScannedCookie,
  type ScannedTracker,
  type WithdrawalOutcome,
} from "./browser-scanner.js";

const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 8_000;
const MAX_RESPONSE_BYTES = 1_000_000;

export type ScanMode = "auto" | "browser" | "http";

/** Categories that always need consent: present before consent = violation. */
const CONSENT_REQUIRED = new Set(["ANALYTICS", "ADVERTISING"]);
/** Categories that may need consent depending on the use: present before consent = review. */
const REVIEW_BEFORE_CONSENT = new Set(["FUNCTIONAL", "UNCLASSIFIED"]);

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
      (callback as (error: NodeJS.ErrnoException | null, addresses: { address: string; family: number }[]) => void)(null, [selected]);
    } else {
      (callback as (error: NodeJS.ErrnoException | null, address: string, family: number) => void)(null, selected.address, selected.family);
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
        "User-Agent": "ANTIMORA-CookieScanner/1.0 (+authorized compliance scan)",
        Accept: "text/html,application/xhtml+xml",
      },
    };
    const req = requestFn(url, options, resolve);
    req.setTimeout(TIMEOUT_MS, () => req.destroy(new Error("Cookie scan request timed out.")));
    req.once("error", reject);
    req.end();
  });
}

function parseSetCookie(line: string, host: string): ScannedCookie | null {
  const parts = line.split(";").map((part) => part.trim());
  const first = parts.shift() ?? "";
  const eq = first.indexOf("=");
  if (eq <= 0) return null;
  const attrs = new Map(parts.map((part) => {
    const i = part.indexOf("=");
    return [part.slice(0, i < 0 ? undefined : i).toLowerCase(), i < 0 ? "" : part.slice(i + 1)] as const;
  }));
  const domain = (attrs.get("domain") || host).replace(/^\./, "").toLowerCase();
  return {
    name: first.slice(0, eq).trim().slice(0, 256), domain,
    path: (attrs.get("path") || "/").slice(0, 512),
    secure: parts.some((p) => p.toLowerCase() === "secure"),
    httpOnly: parts.some((p) => p.toLowerCase() === "httponly"),
    sameSite: attrs.get("samesite")?.slice(0, 20) ?? null,
    duration: attrs.get("max-age") ? `${attrs.get("max-age")} seconds` : attrs.get("expires") ?? "Session",
    // The first response is served before any consent can have been given.
    phase: "PRE_CONSENT",
  };
}

function getSetCookieHeaders(response: IncomingMessage): string[] {
  const value = response.headers["set-cookie"];
  if (Array.isArray(value)) return value;
  return value ? [value] : [];
}

function isFirstParty(cookieDomain: string, host: string): boolean {
  const d = cookieDomain.replace(/^\./, "").toLowerCase();
  const h = host.toLowerCase();
  return d === h || h.endsWith(`.${d}`) || d.endsWith(`.${h}`);
}

async function httpScan(target: URL): Promise<{ cookies: ScannedCookie[]; host: string }> {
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
  if (!response || response.statusCode == null || response.statusCode < 200 || response.statusCode >= 300) {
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
  const cookies = rawCookies.map((line) => parseSetCookie(line, current.hostname)).filter((x): x is ScannedCookie => Boolean(x));
  return { cookies, host: current.hostname };
}

export class CookieService {
  constructor(private readonly db: Db) {}

  /**
   * Scans a registered origin. mode "browser" runs a real browser and checks which cookies are set
   * before and after consent; "http" reads Set-Cookie headers of one request; "auto" (default) uses
   * the browser when it is installed and otherwise falls back to HTTP.
   */
  async scan(orgId: string, userId: string | null, websiteId: string, origin: string, mode: ScanMode = "auto") {
    const target = new URL(origin);
    await resolvePublicTarget(target);
    const registered = await withTenant(this.db, { organizationId: orgId, userId }, (tx) =>
      tx.website.findFirst({ where: { id: websiteId, organizationId: orgId, status: "active", origins: { some: { origin: target.origin } } }, select: { id: true } }),
    );
    if (!registered) throw new NotFoundError("Website or registered origin not found.");

    const browserReady = await browserScannerAvailable();
    if (mode === "browser" && !browserReady)
      throw new AppError(503, "browser_scanner_unavailable", "The browser scanner is not installed on the server. Install playwright-core and Chromium, or use the HTTP scan.");
    const useBrowser = mode === "browser" || (mode === "auto" && browserReady);
    if (useBrowser && !browserScanSlotsFree())
      throw new AppError(429, "scan_busy", "Another browser scan is running. Try again in a minute.");
    const scanMode = useBrowser ? "BROWSER" : "HTTP";

    const started = new Date();
    const scan = await withTenant(this.db, { organizationId: orgId, userId }, (tx) =>
      tx.$queryRaw<{ id: string }[]>`INSERT INTO cookie_scans (organization_id, website_id, status, target_origin, scan_mode) VALUES (${orgId}::uuid, ${websiteId}::uuid, 'FAILED', ${target.origin}, ${scanMode}) RETURNING id`,
    );
    const scanId = scan[0]!.id;
    try {
      let cookies: ScannedCookie[];
      let host = target.hostname;
      let consentAction: ConsentAction = "NOT_ATTEMPTED";
      let blockedRequests = 0;
      let pagesScanned = 1;
      let trackers: ScannedTracker[] = [];
      let withdrawal: WithdrawalOutcome | null = null;
      if (useBrowser) {
        try {
          const result = await runBrowserScan(target.toString(), { extraPages: defaultExtraPages(), withdraw: true });
          cookies = result.cookies;
          consentAction = result.consentAction;
          blockedRequests = result.blockedRequests;
          pagesScanned = result.pagesScanned;
          trackers = result.trackers;
          withdrawal = result.withdrawal;
          try { host = new URL(result.finalUrl).hostname; } catch { /* keep target host */ }
        } catch (error) {
          const message = error instanceof Error ? error.message.split("\n")[0]!.slice(0, 200) : "Browser scan failed.";
          throw new AppError(502, "browser_scan_failed", message);
        }
      } else {
        ({ cookies, host } = await httpScan(target));
      }

      const totals = await this.record(orgId, userId, websiteId, scanId, cookies, host, { origin: target.origin, mode: scanMode, consentAction, pagesScanned, trackers, withdrawal });

      const preConsent = cookies.filter((c) => c.phase === "PRE_CONSENT").length;
      return {
        id: scanId,
        status: "COMPLETED",
        mode: scanMode,
        pagesScanned,
        trackerCount: trackers.length,
        withdrawal: totals.withdrawal ? { result: totals.withdrawal.result, method: totals.withdrawal.detail.method, remaining: (totals.withdrawal.detail.cookies?.length ?? 0) + (totals.withdrawal.detail.trackers?.length ?? 0) } : null,
        cookieCount: cookies.length,
        preConsentCount: preConsent,
        violationCount: totals.violations,
        reviewCount: totals.review,
        consentAction,
        blockedRequests,
        durationMs: Date.now() - started.getTime(),
        note: useBrowser
          ? consentAction === "ACCEPTED"
            ? `Browser scan of ${pagesScanned} page${pagesScanned === 1 ? "" : "s"}: ${preConsent} cookies were set before consent, ${cookies.length - preConsent} after accepting the banner.${trackers.length ? ` ${trackers.length} tracker${trackers.length === 1 ? "" : "s"} without cookies found.` : ""}${totals.withdrawal ? totals.withdrawal.result === "WITHDRAWN_OK" ? " Withdrawing consent stopped tracking." : totals.withdrawal.result === "FAILED" ? " Tracking continued after consent was withdrawn." : " Consent withdrawal could not be tested: no way to reopen the cookie settings was found." : ""}`
            : `Browser scan: no consent banner "Accept" button was found, so all ${cookies.length} cookies were set without consent.`
          : "HTTP scan: reads Set-Cookie headers of the first response only. Install the browser scanner to detect JavaScript and third-party cookies.",
      };
    } catch (error) {
      await withTenant(this.db, { organizationId: orgId, userId }, (tx) => tx.$executeRaw`UPDATE cookie_scans SET status='FAILED', completed_at=now(), error_code=${error instanceof AppError ? error.code : "scan_failed"} WHERE id=${scanId}::uuid AND organization_id=${orgId}::uuid`);
      throw error;
    }
  }


  /**
   * Stores what a scan found: sorts each cookie (known lists, then what your team sorted before, then a reasoned guess that waits
   * for a person), notes how long it lasts, and counts the scans a cookie has been missing from.
   */
  async record(orgId: string, userId: string | null, websiteId: string, scanId: string, cookies: ScannedCookie[], host: string,
    info: { origin: string; mode: "BROWSER" | "HTTP"; consentAction: ConsentAction; pagesScanned: number; trackers?: ScannedTracker[]; withdrawal?: WithdrawalOutcome | null }) {
    return withTenant(this.db, { organizationId: orgId, userId }, async (tx) => {
      let violations = 0, review = 0;
      for (const cookie of cookies) {
        const firstParty = isFirstParty(cookie.domain, host);
        const life = lifetimeDays(cookie.duration);
        const known = classifyCookie(cookie.name, cookie.domain);
        const remembered = known ? null : await this.remembered(tx, orgId, websiteId, cookie.name, cookie.domain);
        const sure = known ?? (remembered?.exact ? remembered : null);
        const guess = sure ? null : remembered?.category ? { category: remembered.category, provider: remembered.provider, reason: `You sorted a cookie called "${cookie.name}" as ${remembered.category.toLowerCase()} on another website.`, confidence: "medium" as const }
          : suggestCookie(cookie.name, { thirdParty: !firstParty, lifetime: life });
        const preConsent = cookie.phase === "PRE_CONSENT";
        const rows = await tx.$queryRaw<{ id: string; category: string }[]>`
          INSERT INTO cookie_inventory (organization_id, website_id, cookie_name, domain, cookie_path, category, purpose, provider, duration,
                                        is_first_party, secure, http_only, same_site, classification_source, last_scan_id,
                                        first_detected_at, last_detected_at, set_before_consent,
                                        confidence, suggested_category, suggested_provider, suggested_reason, lifetime_days, missed_scans)
          VALUES (${orgId}::uuid, ${websiteId}::uuid, ${cookie.name}, ${cookie.domain}, ${cookie.path},
                  ${sure?.category ?? "UNCLASSIFIED"}::cookie_category, ${sure?.purpose ?? ""}, ${sure?.provider ?? null}, ${cookie.duration},
                  ${firstParty}, ${cookie.secure}, ${cookie.httpOnly}, ${cookie.sameSite},
                  ${known ? "auto" : sure ? "memory" : "scanner"}, ${scanId}::uuid, now(), now(), ${preConsent},
                  ${sure ? "high" : guess?.confidence ?? "low"}, ${guess?.category ?? null}::cookie_category, ${guess?.provider ?? null}, ${guess?.reason ?? ""}, ${life}, 0)
          ON CONFLICT (organization_id, website_id, cookie_name, domain, cookie_path)
          DO UPDATE SET
            duration = EXCLUDED.duration, secure = EXCLUDED.secure, http_only = EXCLUDED.http_only, same_site = EXCLUDED.same_site,
            is_first_party = EXCLUDED.is_first_party, last_scan_id = EXCLUDED.last_scan_id, last_detected_at = now(),
            set_before_consent = EXCLUDED.set_before_consent, lifetime_days = EXCLUDED.lifetime_days, missed_scans = 0,
            confidence = CASE WHEN cookie_inventory.category = 'UNCLASSIFIED' AND cookie_inventory.classification_source <> 'manual' THEN EXCLUDED.confidence ELSE cookie_inventory.confidence END,
            suggested_category = CASE WHEN cookie_inventory.category = 'UNCLASSIFIED' THEN EXCLUDED.suggested_category ELSE NULL END,
            suggested_provider = CASE WHEN cookie_inventory.category = 'UNCLASSIFIED' THEN EXCLUDED.suggested_provider ELSE NULL END,
            suggested_reason = CASE WHEN cookie_inventory.category = 'UNCLASSIFIED' THEN EXCLUDED.suggested_reason ELSE '' END,
            category = CASE WHEN cookie_inventory.category = 'UNCLASSIFIED' AND cookie_inventory.classification_source <> 'manual'
                            THEN EXCLUDED.category ELSE cookie_inventory.category END,
            provider = CASE WHEN cookie_inventory.category = 'UNCLASSIFIED' AND cookie_inventory.classification_source <> 'manual' AND EXCLUDED.category <> 'UNCLASSIFIED'
                            THEN EXCLUDED.provider ELSE cookie_inventory.provider END,
            purpose = CASE WHEN cookie_inventory.category = 'UNCLASSIFIED' AND cookie_inventory.classification_source <> 'manual' AND EXCLUDED.category <> 'UNCLASSIFIED'
                           THEN EXCLUDED.purpose ELSE cookie_inventory.purpose END,
            classification_source = CASE WHEN cookie_inventory.category = 'UNCLASSIFIED' AND cookie_inventory.classification_source <> 'manual' AND EXCLUDED.category <> 'UNCLASSIFIED'
                                         THEN EXCLUDED.classification_source ELSE cookie_inventory.classification_source END
          RETURNING id, category::text AS category`;
        const category = rows[0]!.category;
        if (preConsent && CONSENT_REQUIRED.has(category)) violations++;
        else if (preConsent && REVIEW_BEFORE_CONSENT.has(category)) review++;
        await tx.$executeRaw`
          INSERT INTO cookie_scan_results (organization_id, scan_id, cookie_id, cookie_name, domain, category, phase, set_before_consent)
          VALUES (${orgId}::uuid, ${scanId}::uuid, ${rows[0]!.id}::uuid, ${cookie.name}, ${cookie.domain}, ${category}::cookie_category,
                  ${cookie.phase}, ${preConsent})`;
      }
      // A cookie that a full browser scan of this address no longer sees is counted as missed; after three misses it is offered for archiving.
      if (info.mode === "BROWSER") {
        await tx.$executeRaw`
          UPDATE cookie_inventory SET missed_scans = missed_scans + 1
          WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid AND archived_at IS NULL AND last_scan_id <> ${scanId}::uuid
            AND last_scan_id IN (SELECT id FROM cookie_scans WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid AND target_origin = ${info.origin})`;
      }
      // Trackers that set no cookie (pixels, scripts, storage), and the result of the consent-withdrawal test.
      const trackers = info.trackers ?? [];
      for (const t of trackers) {
        await tx.$executeRaw`
          INSERT INTO tracker_inventory (organization_id, website_id, kind, name, host, vendor, category, set_before_consent, first_scan_id, last_scan_id)
          VALUES (${orgId}::uuid, ${websiteId}::uuid, ${t.kind}, ${t.name}, ${t.host}, ${t.vendor}, ${t.category}::cookie_category, ${t.phase === "PRE_CONSENT"}, ${scanId}::uuid, ${scanId}::uuid)
          ON CONFLICT (organization_id, website_id, kind, name, host)
          DO UPDATE SET last_scan_id = EXCLUDED.last_scan_id, last_detected_at = now(), set_before_consent = EXCLUDED.set_before_consent, vendor = EXCLUDED.vendor, category = EXCLUDED.category, archived_at = NULL`;
      }
      const wd = info.withdrawal && info.withdrawal.status !== "NOT_RUN" ? await this.judgeWithdrawal(tx, orgId, websiteId, info.withdrawal) : null;
      await tx.$executeRaw`
        UPDATE cookie_scans SET status = 'COMPLETED', completed_at = now(), cookie_count = ${cookies.length},
               violation_count = ${violations}, review_count = ${review}, consent_action = ${info.consentAction}, pages_scanned = ${info.pagesScanned},
               tracker_count = ${trackers.length}, withdrawal_result = ${wd?.result ?? null}, withdrawal_detail = ${JSON.stringify(wd?.detail ?? {})}::jsonb
        WHERE id = ${scanId}::uuid AND organization_id = ${orgId}::uuid`;
      return { violations, review, trackers: trackers.length, withdrawal: wd };
    });
  }

  /** After consent was withdrawn: anything analytics or advertising that is still set or loaded means the withdrawal did not work. */
  private async judgeWithdrawal(tx: TenantTx, orgId: string, websiteId: string, w: WithdrawalOutcome) {
    if (w.status === "NO_CONTROL") return { result: "NO_CONTROL" as const, detail: { method: null, cookies: [], trackers: [] } };
    const rows = await tx.$queryRaw<{ name: string; domain: string; category: string }[]>`
      SELECT cookie_name AS name, domain, category::text AS category FROM cookie_inventory
      WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid AND archived_at IS NULL`;
    const known = new Map(rows.map((r) => [`${r.name}\u0000${r.domain}`, r.category]));
    const tracking = new Set(["ANALYTICS", "ADVERTISING"]);
    const cookies = w.cookiesAfter
      .map((c) => ({ ...c, category: known.get(`${c.name}\u0000${c.domain}`) ?? classifyCookie(c.name, c.domain)?.category ?? "UNCLASSIFIED" }))
      .filter((c) => tracking.has(c.category));
    const trackers = w.trackersAfter.filter((t) => tracking.has(t.category)).map((t) => ({ name: t.name, vendor: t.vendor, kind: t.kind }));
    return { result: (cookies.length || trackers.length ? "FAILED" : "WITHDRAWN_OK") as "FAILED" | "WITHDRAWN_OK", detail: { method: w.method, cookies: cookies.slice(0, 50), trackers: trackers.slice(0, 50) } };
  }

  /** What your team already decided about a cookie with this name: the same cookie on another website (exact), or the same name from another domain (a hint only). */
  private async remembered(tx: TenantTx, orgId: string, websiteId: string, name: string, domain: string) {
    const rows = await tx.$queryRaw<{ category: string; provider: string | null; purpose: string; same: boolean }[]>`
      SELECT category::text AS category, provider, purpose, (domain = ${domain}) AS same FROM cookie_inventory
      WHERE organization_id = ${orgId}::uuid AND website_id <> ${websiteId}::uuid AND cookie_name = ${name}
        AND classification_source = 'manual' AND category <> 'UNCLASSIFIED' AND archived_at IS NULL
      ORDER BY (domain = ${domain}) DESC, last_detected_at DESC LIMIT 1`;
    const r = rows[0];
    if (!r) return null;
    return { category: r.category as "NECESSARY" | "FUNCTIONAL" | "ANALYTICS" | "ADVERTISING", provider: r.provider, purpose: r.purpose, exact: r.same };
  }

  /**
   * Sorts cookies that are still unsorted: known lists and your own earlier choices are applied; anything else gets a reasoned
   * suggestion that waits for a person. Manual choices are never changed.
   */
  async autoClassify(orgId: string, userId: string | null, websiteId: string) {
    return withTenant(this.db, { organizationId: orgId, userId }, async (tx) => {
      const rows = await tx.$queryRaw<{ id: string; name: string; domain: string; first: boolean; life: number | null }[]>`
        SELECT id, cookie_name AS name, domain, is_first_party AS first, lifetime_days AS life FROM cookie_inventory
        WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid AND archived_at IS NULL
          AND category = 'UNCLASSIFIED' AND classification_source <> 'manual'`;
      let classified = 0, suggested = 0;
      for (const row of rows) {
        const known = classifyCookie(row.name, row.domain);
        const mem = known ? null : await this.remembered(tx, orgId, websiteId, row.name, row.domain);
        const sure = known ?? (mem?.exact ? mem : null);
        if (sure) {
          await tx.$executeRaw`
            UPDATE cookie_inventory SET category = ${sure.category}::cookie_category, provider = ${sure.provider}, purpose = ${sure.purpose},
                   classification_source = ${known ? "auto" : "memory"}, confidence = 'high', suggested_category = NULL, suggested_provider = NULL, suggested_reason = ''
            WHERE id = ${row.id}::uuid AND organization_id = ${orgId}::uuid AND category = 'UNCLASSIFIED' AND classification_source <> 'manual'`;
          classified++;
          continue;
        }
        const guess = mem ? { category: mem.category, provider: mem.provider, reason: `You sorted a cookie called "${row.name}" as ${mem.category.toLowerCase()} on another website.`, confidence: "medium" as const }
          : suggestCookie(row.name, { thirdParty: !row.first, lifetime: row.life });
        if (!guess) continue;
        await tx.$executeRaw`
          UPDATE cookie_inventory SET confidence = ${guess.confidence}, suggested_category = ${guess.category}::cookie_category,
                 suggested_provider = ${guess.provider}, suggested_reason = ${guess.reason}
          WHERE id = ${row.id}::uuid AND organization_id = ${orgId}::uuid AND category = 'UNCLASSIFIED'`;
        suggested++;
      }
      return { classified, suggested, remaining: rows.length - classified, knownPatterns: KNOWN_COOKIE_RULE_COUNT };
    });
  }

  /** Applies waiting suggestions. With no ids it takes only the medium-confidence ones; the low-confidence guesses need an explicit pick. */
  async acceptSuggestions(orgId: string, userId: string, websiteId: string, ids?: string[]) {
    const rows = await withTenant(this.db, { organizationId: orgId, userId }, (tx) => tx.$queryRaw<{ id: string; category: string; provider: string | null }[]>`
      SELECT id, suggested_category::text AS category, suggested_provider AS provider FROM cookie_inventory
      WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid AND archived_at IS NULL AND category = 'UNCLASSIFIED'
        AND suggested_category IS NOT NULL AND (${ids ? 1 : 0} = 1 AND id = ANY(${ids ?? []}::uuid[]) OR ${ids ? 0 : 1} = 1 AND confidence = 'medium')
      LIMIT 500`);
    let applied = 0, pendingReview = 0;
    for (const r of rows) {
      const out = await this.updateCookie(orgId, userId, r.id, { category: r.category, ...(r.provider ? { provider: r.provider } : {}) });
      if (out.updated) applied++; else pendingReview++;
    }
    return { applied, pendingReview };
  }

  /** Archives cookies that stopped appearing in full browser scans, so the policy does not list cookies you no longer use. */
  async archiveStale(orgId: string, userId: string, websiteId: string) {
    return withTenant(this.db, { organizationId: orgId, userId }, async (tx) => {
      const n = await tx.$executeRaw`
        UPDATE cookie_inventory SET archived_at = now()
        WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid AND archived_at IS NULL AND missed_scans >= 3`;
      return { archived: Number(n) };
    });
  }

  listCookies(orgId: string, userId: string, websiteId: string) {
    return withTenant(this.db, { organizationId: orgId, userId }, (tx) => tx.$queryRaw`
      SELECT id, website_id AS "websiteId", cookie_name AS "name", domain, cookie_path AS "path", category,
      purpose, provider, duration, is_first_party AS "isFirstParty", secure, http_only AS "httpOnly", same_site AS "sameSite",
      classification_source AS "classificationSource", first_detected_at AS "firstDetectedAt", last_detected_at AS "lastDetectedAt",
      set_before_consent AS "setBeforeConsent", confidence, missed_scans AS "missedScans", lifetime_days AS "lifetimeDays",
      CASE WHEN category = 'UNCLASSIFIED' THEN suggested_category::text END AS "suggestedCategory",
      CASE WHEN category = 'UNCLASSIFIED' THEN suggested_provider END AS "suggestedProvider",
      CASE WHEN category = 'UNCLASSIFIED' THEN suggested_reason END AS "suggestedReason",
      CASE WHEN NOT set_before_consent THEN NULL
           WHEN category IN ('ANALYTICS','ADVERTISING') THEN 'VIOLATION'
           WHEN category IN ('FUNCTIONAL','UNCLASSIFIED') THEN 'REVIEW'
           ELSE 'OK' END AS "preConsentStatus"
      FROM cookie_inventory WHERE organization_id=${orgId}::uuid AND website_id=${websiteId}::uuid AND archived_at IS NULL
      ORDER BY (set_before_consent AND category IN ('ANALYTICS','ADVERTISING')) DESC, category, cookie_name LIMIT 500`);
  }

  updateCookie(orgId: string, userId: string, cookieId: string, patch: { category?: string; purpose?: string; provider?: string | null }) {
    return withTenant(this.db, { organizationId: orgId, userId }, async (tx) => {
      // Review before changes: with review on, the change waits for a second person (Cookie policy > Reviews).
      const [review] = await tx.$queryRaw<{ require_review: boolean }[]>`SELECT require_review FROM cookie_review_settings WHERE organization_id = ${orgId}::uuid`;
      if (review?.require_review) {
        const [cur] = await tx.$queryRaw<{ category: string; purpose: string; provider: string | null }[]>`
          SELECT category::text AS category, purpose, provider FROM cookie_inventory WHERE id = ${cookieId}::uuid AND organization_id = ${orgId}::uuid AND archived_at IS NULL`;
        if (!cur) throw new NotFoundError("Cookie not found.");
        await tx.$executeRaw`UPDATE cookie_change_requests SET status = 'SUPERSEDED' WHERE organization_id = ${orgId}::uuid AND cookie_id = ${cookieId}::uuid AND status = 'PENDING'`;
        const [request] = await tx.$queryRaw<{ id: string }[]>`
          INSERT INTO cookie_change_requests (organization_id, cookie_id, requested_by, change, previous)
          VALUES (${orgId}::uuid, ${cookieId}::uuid, ${userId}::uuid, ${JSON.stringify(patch)}::jsonb, ${JSON.stringify(cur)}::jsonb) RETURNING id`;
        return { updated: false as const, pendingReview: true as const, requestId: request!.id };
      }
      const rows = await tx.$queryRaw<{ id: string }[]>`UPDATE cookie_inventory SET category=COALESCE(${patch.category ?? null}::cookie_category, category), purpose=COALESCE(${patch.purpose ?? null}, purpose), provider=CASE WHEN ${patch.provider === undefined} THEN provider ELSE ${patch.provider ?? null} END, classification_source='manual' WHERE id=${cookieId}::uuid AND organization_id=${orgId}::uuid AND archived_at IS NULL RETURNING id`;
      if (!rows.length) throw new NotFoundError("Cookie not found.");
      return { updated: true };
    });
  }

  listTrackers(orgId: string, userId: string, websiteId: string) {
    return withTenant(this.db, { organizationId: orgId, userId }, (tx) => tx.$queryRaw`
      SELECT id, kind, name, host, vendor, category::text AS category, set_before_consent AS "setBeforeConsent",
             first_detected_at AS "firstDetectedAt", last_detected_at AS "lastDetectedAt"
      FROM tracker_inventory WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid AND archived_at IS NULL
      ORDER BY (set_before_consent AND category IN ('ANALYTICS','ADVERTISING')) DESC, category, vendor, name LIMIT 300`);
  }

  listScans(orgId: string, userId: string, websiteId: string) {
    return withTenant(this.db, { organizationId: orgId, userId }, (tx) => tx.$queryRaw`
      SELECT id, status, target_origin AS "origin", started_at AS "startedAt", completed_at AS "completedAt", cookie_count AS "cookieCount",
             error_code AS "errorCode", scan_mode AS "mode", violation_count AS "violationCount", review_count AS "reviewCount",
             consent_action AS "consentAction", pages_scanned AS "pagesScanned", tracker_count AS "trackerCount",
             withdrawal_result AS "withdrawalResult", withdrawal_detail AS "withdrawalDetail"
      FROM cookie_scans WHERE organization_id=${orgId}::uuid AND website_id=${websiteId}::uuid ORDER BY started_at DESC LIMIT 100`);
  }

  /** Tells the UI whether the browser scanner is installed on this server. */
  async scannerInfo() {
    return { browserScanner: await browserScannerAvailable(), knownPatterns: KNOWN_COOKIE_RULE_COUNT };
  }
}

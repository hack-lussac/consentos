import { createHash } from "node:crypto";
import { isIP } from "node:net";
// Imported directly (not through cookies/index) so this works whichever optional updates are installed.
// eslint-disable-next-line consentos/module-boundaries
import { matchTracker } from "../cookies/tracker-catalog.js";

/**
 * Breach alerts: the detection rules, kept free of I/O so they can be tested on their own.
 * The service feeds them pages, account activity, tool alerts and Have I Been Pwned answers, and stores what they return.
 */

export type AlertSource = "WEBSITE" | "ACCOUNT" | "SECURITY_TOOL" | "LEAK";
export type AlertSeverity = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
export const SEVERITY_RANK: Record<AlertSeverity, number> = { LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };

export interface NewAlert {
  source: AlertSource;
  kind: string;
  severity: AlertSeverity;
  title: string;
  summary: string;
  details: Record<string, unknown>;
  /** Same fingerprint = same alert (counted again, not repeated). */
  fingerprint: string;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
export const shortHash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);

// ------------------------------------------------------------------------------------------ domains

/** Second-level public suffixes common for the sites this product serves (India first). Not the full list, by design. */
const TWO_PART = new Set([
  "co.in", "net.in", "org.in", "firm.in", "gen.in", "ind.in", "ac.in", "edu.in", "res.in", "gov.in", "nic.in",
  "co.uk", "org.uk", "ac.uk", "gov.uk", "com.au", "net.au", "org.au", "co.nz", "com.sg", "com.my", "co.jp", "com.br", "co.za", "com.cn",
]);

/** "shop.example.co.in" → "example.co.in". Good enough to tell first-party from third-party. */
export function registrableDomain(host: string): string {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (isIP(h)) return h;
  const parts = h.split(".").filter(Boolean);
  if (parts.length <= 2) return parts.join(".");
  const lastTwo = parts.slice(-2).join(".");
  return TWO_PART.has(lastTwo) ? parts.slice(-3).join(".") : lastTwo;
}

/** Domains attackers like to imitate on checkout and login pages. */
const TRUSTED = [
  "google.com", "google-analytics.com", "googletagmanager.com", "googleapis.com", "gstatic.com", "googlesyndication.com", "doubleclick.net",
  "facebook.com", "facebook.net", "jquery.com", "cloudflare.com", "jsdelivr.net", "unpkg.com", "bootstrapcdn.com", "cloudfront.net",
  "razorpay.com", "paytm.com", "paytm.in", "payu.in", "cashfree.com", "ccavenue.com", "phonepe.com", "billdesk.com", "juspay.in",
  "stripe.com", "paypal.com", "braintreegateway.com", "adyen.com", "shopify.com", "hotjar.com", "clarity.ms", "recaptcha.net",
];
const PAYMENT = new Set(["razorpay.com", "paytm.com", "paytm.in", "payu.in", "cashfree.com", "ccavenue.com", "phonepe.com", "billdesk.com", "juspay.in", "stripe.com", "paypal.com", "braintreegateway.com", "adyen.com"]);
const TRUSTED_SET = new Set(TRUSTED);

function distance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return row[b.length]!;
}

/** The trusted domain this host pretends to be, or null. "googIe-analytics.com", "google-analytics.com.cdn-x.top", "rnzorpay.com". */
export function lookalikeOf(host: string): string | null {
  const h = host.toLowerCase();
  const reg = registrableDomain(h);
  if (TRUSTED_SET.has(reg) || isIP(h)) return null;
  for (const t of TRUSTED) if (h.includes(t)) return t; // a trusted name inside someone else's domain
  const name = reg.split(".")[0]!;
  const unleet = name.replace(/0/g, "o").replace(/1/g, "l").replace(/3/g, "e").replace(/5/g, "s").replace(/rn/g, "m");
  for (const t of TRUSTED) {
    const tn = t.split(".")[0]!;
    if (tn.length < 5) continue;
    if (unleet === tn || name.replace(/-/g, "") === tn.replace(/-/g, "")) return t;
    if (!tn.includes("-") && name.split(/[-_]/).includes(tn)) return t; // "razorpay-checkout.net", "secure-paytm.in"
    if (distance(name, tn) <= (tn.length >= 9 ? 2 : 1)) return t;
  }
  return null;
}

// ------------------------------------------------------------------------------------------ pages

export interface PageFacts {
  url: string;
  scripts: string[];        // absolute URLs of <script src>
  forms: string[];          // absolute form destinations
  iframes: string[];        // absolute URLs of <iframe src>
  inline: string[];         // inline script bodies (first 40, each up to 50 kB)
  hasPassword: boolean;
  hasCard: boolean;
}

const attrs = (s: string) => {
  const out: Record<string, string> = {};
  for (const m of s.matchAll(/([\w:-]+)\s*(?:=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) out[m[1]!.toLowerCase()] = m[3] ?? m[4] ?? m[5] ?? "";
  return out;
};
const decode = (s: string) => s.replace(/&amp;/g, "&").replace(/&quot;/g, "\"").replace(/&#39;|&apos;/g, "'").trim();
const absolute = (raw: string, base: string): string | null => {
  const v = decode(raw);
  if (!v || /^(javascript|data|blob|about|mailto|tel):/i.test(v)) return null;
  try { const u = new URL(v, base); return /^https?:$/.test(u.protocol) ? u.toString() : null; } catch { return null; }
};
const CARD_FIELD = /(cc[-_ ]?(num|number|cvv|cvc|exp)|card[-_ ]?(number|num|no|cvv|cvc|holder|expiry)|cardnumber|\bcvv\b|\bcvc\b|security[-_ ]?code|autocomplete=["']?cc-)/i;

/** Reads what a page loads and where it sends data, from its HTML (scripts are not run). */
export function readPage(html: string, pageUrl: string): PageFacts {
  const scripts: string[] = [], forms: string[] = [], iframes: string[] = [], inline: string[] = [];
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const a = attrs(m[1] ?? "");
    if (a.src) { const u = absolute(a.src, pageUrl); if (u) scripts.push(u); }
    else if (inline.length < 40 && !/^(application\/(ld\+)?json|text\/template|text\/x-template|importmap)$/i.test(a.type ?? "")) {
      const body = (m[2] ?? "").trim();
      if (body) inline.push(body.slice(0, 50_000));
    }
  }
  for (const m of html.matchAll(/<iframe\b([^>]*)>/gi)) { const u = absolute(attrs(m[1] ?? "").src ?? "", pageUrl); if (u) iframes.push(u); }
  for (const m of html.matchAll(/<form\b([^>]*)>/gi)) {
    const a = attrs(m[1] ?? "");
    const u = a.action === undefined || a.action.trim() === "" ? pageUrl : absolute(a.action, pageUrl);
    if (u) forms.push(u);
  }
  const inputs = [...html.matchAll(/<input\b([^>]*)>/gi)].map((m) => m[1] ?? "");
  return {
    url: pageUrl, scripts: [...new Set(scripts)], forms: [...new Set(forms)], iframes: [...new Set(iframes)], inline,
    hasPassword: inputs.some((i) => /type\s*=\s*["']?password/i.test(i)),
    hasCard: inputs.some((i) => CARD_FIELD.test(i)),
  };
}

const hostOf = (u: string) => { try { return new URL(u).hostname.toLowerCase(); } catch { return ""; } };

/** What gets remembered for a page: third-party hosts per kind. New ones later raise alerts. */
export function pageValues(p: PageFacts): { kind: "SCRIPT" | "FORM" | "IFRAME"; value: string }[] {
  const own = registrableDomain(hostOf(p.url));
  const out = new Map<string, { kind: "SCRIPT" | "FORM" | "IFRAME"; value: string }>();
  const add = (kind: "SCRIPT" | "FORM" | "IFRAME", list: string[]) => {
    for (const u of list) {
      const h = hostOf(u);
      if (h && registrableDomain(h) !== own) out.set(`${kind}:${h}`, { kind, value: h.slice(0, 300) });
    }
  };
  add("SCRIPT", p.scripts); add("FORM", p.forms); add("IFRAME", p.iframes);
  return [...out.values()];
}

/** Inline code that reads card fields and quietly sends data out, often hidden (the usual shape of a card skimmer). */
export function skimmerSigns(code: string, pageHost: string): string[] {
  const signs: string[] = [];
  const readsCard = CARD_FIELD.test(code) && /\.value\b|FormData|querySelectorAll?\(|getElementsBy/i.test(code);
  const sends = /new\s+WebSocket|navigator\.sendBeacon|new\s+Image\s*\(|\.src\s*=\s*["'`]https?:|XMLHttpRequest|fetch\s*\(/i.test(code);
  const hidden = /atob\s*\(|String\.fromCharCode|\beval\s*\(|new\s+Function\s*\(|(\\x[0-9a-f]{2}){6,}|[A-Za-z0-9+/]{400,}={0,2}/i.test(code);
  const own = registrableDomain(pageHost);
  const outside = [...code.matchAll(/https?:\/\/([a-z0-9.-]+\.[a-z]{2,})/gi)].map((m) => m[1]!.toLowerCase())
    .filter((h) => registrableDomain(h) !== own && !PAYMENT.has(registrableDomain(h)));
  if (readsCard && sends && (hidden || outside.length)) {
    signs.push("reads card fields and sends data out");
    if (hidden) signs.push("the code is hidden (encoded or built at run time)");
    if (outside.length) signs.push(`sends to ${[...new Set(outside)].slice(0, 3).join(", ")}`);
  }
  return signs;
}

const KIND_WORD = { SCRIPT: "script", FORM: "form destination", IFRAME: "embedded frame" } as const;

/**
 * Alerts for one page check. `known` is what was remembered before (null on the first check: then only the
 * always-wrong signs raise alerts, and everything else becomes the starting point).
 */
export function pageAlerts(p: PageFacts, known: Set<string> | null, opts: { pageId: string; label: string; sensitive: boolean }): NewAlert[] {
  const alerts: NewAlert[] = [];
  const pageHost = hostOf(p.url);
  const sensitive = opts.sensitive || p.hasCard || p.hasPassword;
  const where = opts.label ? `${opts.label} (${p.url})` : p.url;
  const what = p.hasCard ? "card details" : p.hasPassword ? "passwords" : "personal data";
  const push = (a: Omit<NewAlert, "source" | "details"> & { details?: Record<string, unknown> }) =>
    alerts.push({ source: "WEBSITE", ...a, title: clip(a.title, 200), summary: clip(a.summary, 4000), details: { page: p.url, pageId: opts.pageId, sensitive, ...(a.details ?? {}) } });

  const secure = p.url.startsWith("https:");
  for (const s of p.scripts) {
    const h = hostOf(s);
    if (!h) continue;
    if (isIP(h)) push({ kind: "SCRIPT_FROM_IP", severity: "HIGH", fingerprint: `web:${opts.pageId}:ip:${h}`,
      title: `Script loaded from a bare IP address on ${pageHost}`,
      summary: `${where} loads ${clip(s, 200)}. Real services use domain names; scripts from raw IP addresses are a common sign of injected code.`, details: { script: s } });
    if (secure && s.startsWith("http:")) push({ kind: "INSECURE_SCRIPT", severity: sensitive ? "HIGH" : "MEDIUM", fingerprint: `web:${opts.pageId}:http:${h}`,
      title: `Unencrypted script on ${pageHost}`,
      summary: `${where} loads ${clip(s, 200)} over plain http. Anyone on the network path can change it.`, details: { script: s } });
  }
  for (const [kind, list] of [["SCRIPT", p.scripts], ["FORM", p.forms], ["IFRAME", p.iframes]] as const) {
    for (const u of list) {
      const h = hostOf(u);
      const fake = h ? lookalikeOf(h) : null;
      if (fake) push({ kind: "LOOKALIKE_DOMAIN", severity: sensitive ? "CRITICAL" : "HIGH", fingerprint: `web:${opts.pageId}:look:${h}`,
        title: `Look-alike domain ${h} on ${pageHost}`,
        summary: `${where} has a ${KIND_WORD[kind]} on ${h}, which imitates ${fake}. Attackers use names like this to hide stolen-data collectors.`,
        details: { host: h, imitates: fake, url: u, kind } });
    }
  }
  p.inline.forEach((code) => {
    const signs = skimmerSigns(code, pageHost);
    if (signs.length) push({ kind: "SKIMMER_CODE", severity: sensitive ? "CRITICAL" : "HIGH", fingerprint: `web:${opts.pageId}:skim:${shortHash(code.slice(0, 5000))}`,
      title: `Possible card-skimming code on ${pageHost}`,
      summary: `Code on ${where} ${signs.join("; ")}. Check whether your team added it.`, details: { excerpt: clip(code.replace(/\s+/g, " "), 400) } });
  });

  if (known) {
    const flagged = new Set(alerts.filter((a) => a.kind === "LOOKALIKE_DOMAIN").map((a) => String(a.details.host)));
    for (const v of pageValues(p)) {
      if (known.has(`${v.kind}:${v.value}`) || flagged.has(v.value)) continue;
      const tracker = v.kind === "SCRIPT" ? matchTracker(`https://${v.value}/`) : null;
      const pay = PAYMENT.has(registrableDomain(v.value));
      const severity: AlertSeverity = v.kind === "FORM"
        ? (pay ? "LOW" : sensitive ? "HIGH" : "MEDIUM")
        : v.kind === "SCRIPT" ? (pay || tracker ? "LOW" : sensitive ? "HIGH" : "MEDIUM")
        : (pay ? "LOW" : sensitive ? "MEDIUM" : "LOW");
      const known3 = tracker ? ` It belongs to ${tracker.vendor}.` : pay ? " It belongs to a known payment provider." : "";
      push({ kind: `NEW_${v.kind}`, severity, fingerprint: `web:${opts.pageId}:new:${v.kind}:${v.value}`,
        title: v.kind === "FORM" ? `A form on ${pageHost} now sends data to ${v.value}` : `New ${KIND_WORD[v.kind]} from ${v.value} on ${pageHost}`,
        summary: v.kind === "FORM"
          ? `A form on ${where} now submits to ${v.value}, which it didn't before. If this page collects ${what}, make sure your team made this change.${known3}`
          : `${where} now loads a ${KIND_WORD[v.kind]} from ${v.value}, which it didn't before.${known3} If nobody on your team added it, treat it as suspicious: injected scripts can copy what visitors type.`,
        details: { host: v.value, kind: v.kind, vendor: tracker?.vendor ?? null } });
    }
  }
  return alerts;
}

// ------------------------------------------------------------------------------------------ account activity

export interface MemberEvent { userId: string; name: string; type: string; createdAt: Date }
export interface ActorBurst { actorId: string; name: string; hour: Date; count: number; actions: string[] }
export interface SettingChange { action: string; actorName: string; createdAt: Date; id: string }

const hourKey = (d: Date) => d.toISOString().slice(0, 13);

export function accountAlerts(input: {
  events: MemberEvent[]; exports: ActorBurst[]; deletions: ActorBurst[]; changes: SettingChange[];
}): NewAlert[] {
  const out: NewAlert[] = [];
  const A = (a: Omit<NewAlert, "source">) => out.push({ source: "ACCOUNT", ...a, title: clip(a.title, 200), summary: clip(a.summary, 4000) });
  for (const e of input.events) {
    if (e.type === "refresh_token_reuse") A({ kind: "SESSION_THEFT", severity: "HIGH", fingerprint: `acct:reuse:${e.userId}:${hourKey(e.createdAt)}`,
      title: `Possible stolen sign-in for ${e.name}`,
      summary: `An old sign-in token of ${e.name} was used again after it had been replaced. This usually means someone copied it. ANTIMORA signed that session out; ask ${e.name} to change their password and check what was viewed or exported.`,
      details: { userId: e.userId, at: e.createdAt.toISOString() } });
    if (e.type === "mfa_disabled") A({ kind: "MFA_DISABLED", severity: "MEDIUM", fingerprint: `acct:mfa:${e.userId}:${hourKey(e.createdAt)}`,
      title: `Two-step sign-in turned off for ${e.name}`,
      summary: `${e.name} turned off two-step sign-in. If they didn't do this themselves, their account may be in someone else's hands.`,
      details: { userId: e.userId, at: e.createdAt.toISOString() } });
  }
  const locks = input.events.filter((e) => e.type === "account_locked");
  const byHour = new Map<string, MemberEvent[]>();
  for (const e of locks) byHour.set(hourKey(e.createdAt), [...(byHour.get(hourKey(e.createdAt)) ?? []), e]);
  for (const [h, list] of byHour) {
    const people = [...new Map(list.map((e) => [e.userId, e.name])).values()];
    if (people.length >= 3) A({ kind: "PASSWORD_ATTACK", severity: "HIGH", fingerprint: `acct:locks:${h}`,
      title: `${people.length} team accounts locked in one hour`,
      summary: `${people.join(", ")} were locked after many wrong passwords within the same hour. This looks like someone trying passwords against your team.`,
      details: { hour: `${h}:00Z`, people } });
    else for (const e of list) A({ kind: "ACCOUNT_LOCKED", severity: "MEDIUM", fingerprint: `acct:lock:${e.userId}:${h}`,
      title: `${e.name}'s account was locked after wrong passwords`,
      summary: `Someone entered the wrong password for ${e.name} many times. If ${e.name} didn't, someone may be guessing their password.`,
      details: { userId: e.userId, at: e.createdAt.toISOString() } });
  }
  for (const b of input.exports) A({ kind: "MASS_EXPORT", severity: "HIGH", fingerprint: `acct:export:${b.actorId}:${hourKey(b.hour)}`,
    title: `${b.name} took out an unusual amount of data`,
    summary: `${b.name} ran ${b.count} exports, downloads or searches of personal data within one hour (${[...new Set(b.actions)].slice(0, 4).join(", ")}). Check that this was planned work.`,
    details: { actorId: b.actorId, hour: b.hour.toISOString(), count: b.count, actions: [...new Set(b.actions)] } });
  for (const b of input.deletions) A({ kind: "MASS_DELETE", severity: "HIGH", fingerprint: `acct:delete:${b.actorId}:${hourKey(b.hour)}`,
    title: `${b.name} deleted an unusual amount of data`,
    summary: `${b.name} made ${b.count} deletions or erasures within one hour (${[...new Set(b.actions)].slice(0, 4).join(", ")}). Loss of data is a breach too if it wasn't intended.`,
    details: { actorId: b.actorId, hour: b.hour.toISOString(), count: b.count, actions: [...new Set(b.actions)] } });
  for (const c of input.changes) A({ kind: "SECURITY_SETTING", severity: "LOW", fingerprint: `acct:setting:${c.id}`,
    title: `Access setting changed: ${CHANGE_WORD[c.action] ?? c.action}`,
    summary: `${c.actorName} changed who can get into this organization (${CHANGE_WORD[c.action] ?? c.action}). Shown so unexpected changes don't go unnoticed.`,
    details: { action: c.action, at: c.createdAt.toISOString() } });
  return out;
}

export const EXPORT_ACTIONS = "(export|download|searched)";
export const DELETE_ACTIONS = "(deleted|erased|erasure|removed|purged)";
export const CHANGE_WORD: Record<string, string> = {
  "organization.email_domains_updated": "email domains that can join",
  "organization.custom_domain_added": "custom sign-in domain added",
  "role.created": "role created", "role.updated": "role permissions changed", "role.deleted": "role deleted",
  "invitation.accepted": "new member joined",
};

// ------------------------------------------------------------------------------------------ security tools

export interface ToolAlert { title: string; severity: AlertSeverity; summary: string; externalId: string | null; occurredAt: string | null }

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : null);
const pick = (o: Record<string, unknown>, ...keys: string[]) => { for (const k of keys) { const v = str(o[k]); if (v) return v; } return null; };
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {});

/** Words and numbers that tools use for severity, mapped to ours. `scale` says what a number means. */
export function severityFrom(v: unknown, scale: "wazuh" | "ten" = "ten"): AlertSeverity {
  if (typeof v === "number" || (typeof v === "string" && /^\d+(\.\d+)?$/.test(v.trim()))) {
    const n = Number(v);
    if (scale === "wazuh") return n >= 12 ? "CRITICAL" : n >= 8 ? "HIGH" : n >= 5 ? "MEDIUM" : "LOW";
    return n >= 9 ? "CRITICAL" : n >= 7 ? "HIGH" : n >= 4 ? "MEDIUM" : "LOW";
  }
  const s = String(v ?? "").toLowerCase();
  if (/crit|emerg|fatal|sev ?1|\bp1\b|disaster/.test(s)) return "CRITICAL";
  if (/high|error|major|severe|sev ?2|\bp2\b|alert/.test(s)) return "HIGH";
  if (/med|warn|moderate|average|sev ?3|\bp3\b/.test(s)) return "MEDIUM";
  if (/low|info|minor|notice|debug|sev ?[45]|\bp[45]\b/.test(s)) return "LOW";
  return "MEDIUM";
}

/**
 * Turns what a security tool posts into alerts. Understands Prometheus Alertmanager / Grafana, Wazuh,
 * AWS SNS and EventBridge (GuardDuty, Security Hub) and plain JSON with a title and a severity.
 */
export function readToolAlerts(body: unknown): ToolAlert[] {
  const b = obj(body);
  if (Array.isArray(b.alerts)) {
    return (b.alerts as unknown[]).slice(0, 20).map(obj).filter((a) => a.status !== "resolved").map((a) => {
      const labels = obj(a.labels), notes = obj(a.annotations);
      const title = pick(notes, "summary", "title") ?? pick(labels, "alertname") ?? "Alert";
      return { title, severity: severityFrom(labels.severity ?? labels.priority), summary: pick(notes, "description", "message") ?? "",
        externalId: pick(a, "fingerprint") ?? (pick(labels, "alertname") && pick(a, "startsAt") ? `${pick(labels, "alertname")}@${pick(a, "startsAt")}` : null), occurredAt: pick(a, "startsAt") };
    });
  }
  if (b.Type === "SubscriptionConfirmation") {
    return [{ title: "Confirm the AWS SNS subscription", severity: "LOW", externalId: pick(b, "MessageId"), occurredAt: pick(b, "Timestamp"),
      summary: `AWS asks you to confirm this alert address. Open this link once in your browser: ${pick(b, "SubscribeURL") ?? "(no link sent)"}` }];
  }
  if (b.Type === "Notification" && typeof b.Message === "string") {
    let inner: unknown = null;
    try { inner = JSON.parse(b.Message); } catch { /* plain text message */ }
    const nested = inner ? readToolAlerts(inner) : [];
    if (nested.length) return nested.map((a) => ({ ...a, externalId: a.externalId ?? pick(b, "MessageId") }));
    return [{ title: pick(b, "Subject") ?? "AWS alert", severity: severityFrom(b.Subject), summary: String(b.Message).slice(0, 3000), externalId: pick(b, "MessageId"), occurredAt: pick(b, "Timestamp") }];
  }
  if (b["detail-type"] && b.detail) {
    const d = obj(b.detail);
    const findings = Array.isArray(d.findings) ? (d.findings as unknown[]).slice(0, 20).map(obj) : null;
    if (findings) return findings.map((f) => ({ title: pick(f, "Title") ?? "Security Hub finding", severity: severityFrom(obj(f.Severity).Label ?? obj(f.Severity).Normalized),
      summary: pick(f, "Description") ?? "", externalId: pick(f, "Id"), occurredAt: pick(f, "UpdatedAt", "CreatedAt") }));
    return [{ title: pick(d, "title", "Title") ?? String(b["detail-type"]), severity: severityFrom(d.severity ?? d.Severity),
      summary: pick(d, "description", "Description") ?? "", externalId: pick(d, "id", "Id") ?? pick(b, "id"), occurredAt: pick(b, "time") }];
  }
  if (b.rule && typeof b.rule === "object") {
    const r = obj(b.rule), agent = obj(b.agent);
    const title = pick(r, "description") ?? "Wazuh alert";
    return [{ title: agent.name ? `${title} (${String(agent.name)})` : title, severity: severityFrom(r.level, "wazuh"),
      summary: pick(b, "full_log") ?? "", externalId: pick(b, "id"), occurredAt: pick(b, "timestamp") }];
  }
  const title = pick(b, "title", "name", "subject", "alert", "alertname", "event", "message", "text");
  if (!title) return [];
  return [{ title, severity: severityFrom(b.severity ?? b.level ?? b.priority ?? b.risk),
    summary: pick(b, "description", "details", "summary", "body", "text", "message") ?? "",
    externalId: pick(b, "id", "alert_id", "alertId", "incident_id", "fingerprint", "uuid"), occurredAt: pick(b, "occurredAt", "timestamp", "time", "created_at", "date") }];
}

export function toolAlert(a: ToolAlert, src: { id: string; name: string }, raw: string): NewAlert {
  const fp = a.externalId ? `tool:${src.id}:${a.externalId.slice(0, 200)}` : `tool:${src.id}:${shortHash(`${a.title}|${a.summary}`)}:${new Date().toISOString().slice(0, 13)}`;
  return { source: "SECURITY_TOOL", kind: "TOOL_ALERT", severity: a.severity, fingerprint: fp,
    title: clip(a.title, 200).padEnd(3, "."), summary: clip(a.summary || `Sent by ${src.name}.`, 4000),
    details: { sourceName: src.name, externalId: a.externalId, occurredAt: a.occurredAt, raw: clip(raw, 8000) } };
}

// ------------------------------------------------------------------------------------------ leaks (Have I Been Pwned)

export interface HibpBreach { Name: string; Title?: string; Domain?: string; BreachDate?: string; AddedDate?: string; PwnCount?: number; DataClasses?: string[]; IsVerified?: boolean; IsSensitive?: boolean }

const SERIOUS = /password|credit card|bank|financial|government|passport|aadhaar|pan|health|biometric|security question/i;

export function siteLeakAlert(domain: string, b: HibpBreach): NewAlert {
  const data = (b.DataClasses ?? []).slice(0, 12);
  return { source: "LEAK", kind: "SITE_IN_BREACH", severity: data.some((d) => SERIOUS.test(d)) ? "CRITICAL" : "HIGH",
    fingerprint: `leak:site:${domain}:${b.Name}`, title: clip(`${domain} is listed in a known data breach (${b.Title ?? b.Name})`, 200),
    summary: `Have I Been Pwned lists a breach of ${b.Domain || domain}${b.BreachDate ? ` dated ${b.BreachDate}` : ""} affecting ${b.PwnCount?.toLocaleString("en-IN") ?? "an unknown number of"} accounts. Data exposed: ${data.join(", ") || "not stated"}. If you didn't already handle this, open it as a breach.`,
    details: { domain, breach: b.Name, breachDate: b.BreachDate ?? null, added: b.AddedDate ?? null, accounts: b.PwnCount ?? null, dataClasses: data, verified: b.IsVerified ?? null } };
}

export function emailLeakAlert(masked: string, emailHash: string, b: HibpBreach): NewAlert {
  const data = (b.DataClasses ?? []).slice(0, 12);
  const pw = data.some((d) => /password/i.test(d));
  return { source: "LEAK", kind: "STAFF_EMAIL_LEAKED", severity: pw ? "HIGH" : "MEDIUM",
    fingerprint: `leak:email:${emailHash}:${b.Name}`, title: clip(`${masked} was in the ${b.Title ?? b.Name} leak`, 200),
    summary: `This address appears in the ${b.Title ?? b.Name} breach${b.BreachDate ? ` (${b.BreachDate})` : ""}. Exposed: ${data.join(", ") || "not stated"}.${pw ? " Make sure this person doesn't reuse that password anywhere, including ANTIMORA, and has two-step sign-in on." : ""} This is usually a breach of another company, not yours.`,
    details: { email: masked, breach: b.Name, breachDate: b.BreachDate ?? null, dataClasses: data } };
}

export function domainLeakAlert(domain: string, breach: string, count: number): NewAlert {
  return { source: "LEAK", kind: "DOMAIN_ADDRESSES_LEAKED", severity: count >= 25 ? "HIGH" : "MEDIUM",
    fingerprint: `leak:domain:${domain}:${breach}`, title: clip(`${count} @${domain} address${count === 1 ? "" : "es"} found in the ${breach} leak`, 200),
    summary: `Have I Been Pwned found ${count} address${count === 1 ? "" : "es"} at ${domain} in the ${breach} breach. Ask those people to change reused passwords and turn on two-step sign-in.`,
    details: { domain, breach, count } };
}

export function maskAddress(email: string): string {
  const [u = "", d = ""] = email.split("@");
  return `${u.slice(0, 1)}***@${d}`;
}

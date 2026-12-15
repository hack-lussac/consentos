import { normalizeName, type ColumnInput } from "./classifier.js";

/**
 * Turns what a customer gives us (an exported file, a pasted column list, a web page's forms, a connected system's standard
 * fields) into columns for the classifier. Nothing here touches the network or the database.
 */
const BOM = new RegExp(`^${String.fromCharCode(0xfeff)}`);
export const MAX_COLUMNS = 20_000;
export const MAX_CONTENT = 60_000;

// ------------------------------------------------------------------------------------------------ CSV and JSON files
/** Splits delimited text (comma, semicolon, tab or pipe, quotes allowed) into a header and rows. */
export function parseDelimited(text: string, maxRows = 1000): { header: string[]; rows: string[][] } {
  const src = text.replace(BOM, "");
  const first = src.split(/\r?\n/, 1)[0] ?? "";
  const delim = [",", ";", "\t", "|"].map((d) => ({ d, n: first.split(d).length })).sort((a, b) => b.n - a.n)[0]!.d;
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  const endRow = () => { row.push(cell); cell = ""; if (row.length > 1 || row[0] !== "") rows.push(row); row = []; };
  for (let i = 0; i < src.length && rows.length <= maxRows; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += ch;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === delim) { row.push(cell); cell = ""; }
    else if (ch === "\n") endRow();
    else if (ch !== "\r") cell += ch;
  }
  if (cell !== "" || row.length) endRow();
  const header = (rows.shift() ?? []).slice(0, 300).map((h, i) => h.trim() || `column_${i + 1}`);
  return { header, rows: rows.slice(0, maxRows) };
}

type Json = unknown;
function flatten(v: Json, path: string, out: Map<string, string[]>, depth = 0) {
  if (v === null || v === undefined) return;
  if (Array.isArray(v)) { for (const x of v.slice(0, 20)) flatten(x, `${path}[]`, out, depth + 1); return; }
  if (typeof v === "object") {
    if (depth >= 4) return;
    for (const [k, x] of Object.entries(v as Record<string, Json>).slice(0, 200)) flatten(x, path ? `${path}.${k}` : k, out, depth + 1);
    return;
  }
  const list = out.get(path) ?? [];
  if (list.length < 1000) list.push(String(v));
  out.set(path, list);
}

/** An array of records, an object holding one, or one record per line. Null when the text is not JSON. */
export function parseJsonRecords(text: string): Json[] | null {
  const t = text.trim().replace(BOM, "");
  try {
    const j = JSON.parse(t) as Json;
    if (Array.isArray(j)) return j;
    if (j && typeof j === "object") {
      const arr = Object.values(j as Record<string, Json>).find((x) => Array.isArray(x) && x.some((e) => e && typeof e === "object"));
      return (arr as Json[] | undefined) ?? [j];
    }
    return null;
  } catch {
    const lines = t.split(/\r?\n/).filter((l) => l.trim());
    if (lines.length < 2) return null;
    const recs: Json[] = [];
    for (const l of lines.slice(0, 1000)) { try { recs.push(JSON.parse(l) as Json); } catch { return null; } }
    return recs;
  }
}

export interface ScanColumns { columns: (ColumnInput & { rowEstimate?: number | null })[]; stats: { tables: number; columns: number; rows: number } }

/** An exported file (CSV, TSV or JSON). Only the first rows are read. */
export function scanFile(fileName: string, content: string, sample: number): ScanColumns {
  const table = (fileName.split(/[\\/]/).pop() || "file").slice(0, 120);
  const limit = Math.min(Math.max(sample, 0), 1000);
  const trimmed = content.trim();
  const columns: ScanColumns["columns"] = [];
  let rowCount = 0;
  if (/^[[{]/.test(trimmed)) {
    const recs = parseJsonRecords(trimmed);
    if (!recs) throw new Error("That file is not valid JSON.");
    const out = new Map<string, string[]>();
    rowCount = recs.length;
    for (const r of recs.slice(0, Math.max(limit, 1))) flatten(r, "", out);
    for (const [name, values] of [...out.entries()].slice(0, 500)) columns.push({ table, column: name.replace(/^\./, ""), dataType: "text", values: limit ? values : null });
  } else {
    const { header, rows } = parseDelimited(trimmed, Math.max(limit, 1));
    if (!header.length) throw new Error("The file is empty.");
    rowCount = rows.length;
    header.forEach((h, i) => columns.push({ table, column: h, dataType: "text", values: limit ? rows.slice(0, limit).map((r) => r[i] ?? "") : null }));
  }
  return { columns, stats: { tables: 1, columns: columns.length, rows: rowCount } };
}

// ------------------------------------------------------------------------------------------------ pasted column lists
const CONSTRAINT = /^(primary|foreign|unique|key|index|constraint|check|fulltext|spatial|exclude|like|period|partition|using|with|engine|comment)\b/i;
const unquote = (s: string) => s.trim().replace(/^[`"[]|[`"\]]$/g, "").replace(/[`"\]]$/, "").replace(/^[`"[]/, "");

function topLevelSplit(body: string): string[] {
  const parts: string[] = []; let depth = 0, cur = "", q = "";
  for (const ch of body) {
    if (q) { cur += ch; if (ch === q) q = ""; continue; }
    if (ch === "'" || ch === '"' || ch === "`") { q = ch; cur += ch; continue; }
    if (ch === "(") depth++; else if (ch === ")") depth--;
    if (ch === "," && depth === 0) { parts.push(cur); cur = ""; } else cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}

/**
 * Reads a column list in any of these forms: CREATE TABLE statements (PostgreSQL, MySQL, SQL Server, SQLite), rows of
 * "table,column,type" (for example an information_schema export), "table.column" lines, or bare column names.
 */
export function parseSchemaText(text: string): ScanColumns {
  const columns: ScanColumns["columns"] = [];
  const tables = new Set<string>();
  const add = (table: string, column: string, dataType: string | null) => {
    if (columns.length >= MAX_COLUMNS || !column || column.length > 128) return;
    tables.add(table);
    columns.push({ table: table.slice(0, 160), column: column.slice(0, 128), dataType: dataType ? dataType.slice(0, 60) : null });
  };
  if (/create\s+(?:or\s+replace\s+)?(?:temp\w*\s+|global\s+)?table/i.test(text)) {
    const re = /create\s+(?:or\s+replace\s+)?(?:temp\w*\s+|global\s+)?table\s+(?:if\s+not\s+exists\s+)?([^\s(]+)\s*\(/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const table = m[1]!.split(".").map(unquote).join(".");
      let depth = 1, i = re.lastIndex;
      const start = i;
      for (; i < text.length && depth > 0; i++) { if (text[i] === "(") depth++; else if (text[i] === ")") depth--; }
      for (const def of topLevelSplit(text.slice(start, i - 1))) {
        const d = def.trim().replace(/\s+/g, " ");
        if (!d || CONSTRAINT.test(d)) continue;
        const col = /^("[^"]+"|`[^`]+`|\[[^\]]+\]|[^\s]+)\s*([A-Za-z_][\w ]*(?:\([^)]*\))?)?/.exec(d);
        if (col) add(table, unquote(col[1]!), col[2] ?? null);
      }
    }
    return { columns, stats: { tables: tables.size, columns: columns.length, rows: 0 } };
  }
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("--") && !l.startsWith("#") && !l.startsWith("//"));
  const isHeader = (l: string) => /^"?(table_?name|table|table_schema)"?\s*[,;\t|]\s*"?(column_?name|column|field)"?/i.test(l);
  for (const line of lines) {
    if (isHeader(line)) continue;
    const csv = line.split(/[,;\t|]/).map((c) => c.trim().replace(/^"|"$/g, ""));
    if (lines.length >= 2 && csv.length >= 3 && /^[\w$.-]+$/.test(csv[0]!) && /^[\w$.-]+$/.test(csv[1]!) && lines.filter((l) => /[,;\t|]/.test(l)).length > lines.length / 2) {
      // table_schema, table_name, column_name, data_type exports have four columns; table, column, type have three.
      if (csv.length >= 4 && /^[\w$.-]+$/.test(csv[2]!)) add(`${csv[0]}.${csv[1]}`, csv[2]!, csv[3] ?? null); else add(csv[0]!, csv[1]!, csv[2] ?? null);
      continue;
    }
    const dotted = /^([\w$]+(?:\.[\w$]+)?)\.([\w$ -]+?)(?:\s+(\w[\w() ,]*))?$/.exec(line);
    if (dotted) { add(dotted[1]!, dotted[2]!.trim(), dotted[3] ?? null); continue; }
    for (const name of line.split(/[,\s]+/)) if (/^[\w$.-]+$/.test(name)) add("(pasted list)", name, null);
  }
  return { columns, stats: { tables: tables.size, columns: columns.length, rows: 0 } };
}

// ------------------------------------------------------------------------------------------------ connected systems
type Catalog = Record<string, [string, string][]>;
/** The standard fields each platform holds about a person. Custom fields an organization added are not listed. */
export const PLATFORM_FIELDS: Record<string, { label: string; tables: Catalog }> = {
  shopify: { label: "Shopify", tables: {
    customers: [["email", "string"], ["phone", "string"], ["first_name", "string"], ["last_name", "string"], ["default_address", "object"], ["addresses", "array"], ["accepts_marketing", "boolean"], ["note", "text"], ["tags", "string"], ["tax_exempt", "boolean"]],
    orders: [["email", "string"], ["phone", "string"], ["billing_address", "object"], ["shipping_address", "object"], ["browser_ip", "string"], ["customer_locale", "string"], ["note", "text"], ["payment_gateway_names", "array"]],
    "abandoned checkouts": [["email", "string"], ["phone", "string"], ["billing_address", "object"], ["shipping_address", "object"], ["customer_locale", "string"]],
  } },
  hubspot: { label: "HubSpot", tables: {
    contacts: [["email", "string"], ["phone", "string"], ["mobilephone", "string"], ["firstname", "string"], ["lastname", "string"], ["address", "string"], ["zip", "string"], ["date_of_birth", "date"], ["gender", "string"], ["hs_ip_timezone", "string"], ["ip_address", "string"], ["jobtitle", "string"], ["notes_last_contacted", "text"]],
    companies: [["name", "string"], ["phone", "string"], ["address", "string"], ["zip", "string"]],
    tickets: [["subject", "string"], ["content", "text"], ["hs_ticket_category", "string"]],
  } },
  salesforce: { label: "Salesforce", tables: {
    Contact: [["Email", "string"], ["Phone", "string"], ["MobilePhone", "string"], ["FirstName", "string"], ["LastName", "string"], ["MailingStreet", "string"], ["MailingPostalCode", "string"], ["Birthdate", "date"], ["Description", "text"]],
    Lead: [["Email", "string"], ["Phone", "string"], ["MobilePhone", "string"], ["FirstName", "string"], ["LastName", "string"], ["Street", "string"], ["PostalCode", "string"], ["Description", "text"]],
    Account: [["PersonEmail", "string"], ["PersonMobilePhone", "string"], ["PersonBirthdate", "date"], ["BillingStreet", "string"], ["Phone", "string"]],
    Case: [["SuppliedEmail", "string"], ["SuppliedPhone", "string"], ["Description", "text"]],
  } },
};

export function scanPlatform(provider: string): ScanColumns {
  const p = PLATFORM_FIELDS[provider];
  if (!p) throw new Error("This system is not supported for discovery.");
  const columns: ScanColumns["columns"] = [];
  for (const [table, cols] of Object.entries(p.tables)) for (const [column, dataType] of cols) columns.push({ table: `${p.label} ${table}`, column, dataType });
  return { columns, stats: { tables: Object.keys(p.tables).length, columns: columns.length, rows: 0 } };
}

// ------------------------------------------------------------------------------------------------ website forms
const attrs = (s: string) => {
  const out: Record<string, string> = {};
  for (const m of s.matchAll(/([\w:-]+)\s*(?:=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) out[m[1]!.toLowerCase()] = m[3] ?? m[4] ?? m[5] ?? "";
  return out;
};
const text = (s: string) => s.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const AUTOCOMPLETE: Record<string, string> = {
  email: "email", tel: "phone", "tel-national": "phone", name: "full name", "given-name": "first name", "family-name": "last name", "street-address": "address", "address-line1": "address",
  "postal-code": "pin code", bday: "date of birth", "cc-number": "card number", "cc-csc": "cvv", "one-time-code": "otp", "new-password": "password", "current-password": "password",
};
const INPUT_TYPE: Record<string, string> = { email: "email", tel: "phone", password: "password" };
const SKIP_TYPES = new Set(["submit", "button", "reset", "image", "hidden", "checkbox", "radio", "range", "color", "search"]);

export interface FormFacts { location: string; fields: { display: string; input: ColumnInput }[]; hasConsent: boolean }
export interface PageForms { url: string; forms: FormFacts[]; hasPrivacyLink: boolean; links: string[] }

const LINK_WORDS = /(contact|sign-?up|register|log-?in|sign-?in|checkout|cart|account|subscribe|newsletter|apply|enqui|inqui|booking|appointment|career|support|feedback|donate|membership|admission)/i;

export function readForms(html: string, pageUrl: string): PageForms {
  let path = "/";
  try { const u = new URL(pageUrl); path = (u.pathname || "/") + (u.search ? "?…" : ""); } catch { /* keep "/" */ }
  const labels = new Map<string, string>();
  for (const m of html.matchAll(/<label\b([^>]*)>([\s\S]*?)<\/label\s*>/gi)) { const f = attrs(m[1] ?? "")["for"]; if (f) labels.set(f, text(m[2] ?? "").slice(0, 80)); }
  const hasPrivacyLink = /<a\b[^>]*href\s*=\s*["'][^"']*(privacy|data-protection|dpdp)[^"']*["']/i.test(html) || /<a\b[^>]*>[^<]*privacy[^<]*<\/a>/i.test(html);
  const chunks: { html: string; whole: boolean }[] = [...html.matchAll(/<form\b[^>]*>([\s\S]*?)<\/form\s*>/gi)].map((m) => ({ html: m[1] ?? "", whole: false }));
  const outside = html.replace(/<form\b[^>]*>[\s\S]*?<\/form\s*>/gi, " ");
  if (/<input\b/i.test(outside)) chunks.push({ html: outside, whole: true });
  const forms: FormFacts[] = [];
  chunks.forEach((chunk, i) => {
    const fields: FormFacts["fields"] = [];
    const seen = new Set<string>();
    for (const m of chunk.html.matchAll(/<(input|select|textarea)\b([^>]*)>/gi)) {
      const a = attrs(m[2] ?? "");
      const type = (a.type ?? "text").toLowerCase();
      if (m[1]!.toLowerCase() === "input" && SKIP_TYPES.has(type)) continue;
      const name = a.name || a.id || "";
      const label = (a.id && labels.get(a.id)) || a["aria-label"] || "";
      const display = (name || a.autocomplete || a.placeholder || label || type).slice(0, 100);
      const hints = [AUTOCOMPLETE[(a.autocomplete ?? "").toLowerCase().split(" ").pop() ?? ""], INPUT_TYPE[type]].filter(Boolean).join(" ");
      const column = [name || (hints ? "" : label || a.placeholder || ""), hints].filter(Boolean).join(" ").trim() || display;
      const key = `${display}|${column}`;
      if (seen.has(key)) continue;
      seen.add(key);
      fields.push({ display, input: { table: "", column, dataType: type === "file" ? "file" : "form field" } });
    }
    if (!fields.length) return;
    const body = chunk.html;
    const hasConsent = /<input\b[^>]*type\s*=\s*["']?checkbox/i.test(body) && /(agree|consent|accept|privacy|terms|permission)/i.test(body);
    forms.push({ location: `${chunk.whole ? "Fields outside a form" : forms.length || i ? `Form ${forms.length + 1}` : "Form 1"} on ${path}`, fields, hasConsent });
  });
  const links: string[] = [];
  try {
    const base = new URL(pageUrl);
    for (const m of html.matchAll(/<a\b([^>]*)>/gi)) {
      const href = attrs(m[1] ?? "").href;
      if (!href || /^(#|mailto:|tel:|javascript:)/i.test(href)) continue;
      const u = new URL(href, base);
      if (u.origin === base.origin && LINK_WORDS.test(u.pathname) && !/\.(pdf|jpg|png|zip|css|js)$/i.test(u.pathname)) { u.hash = ""; links.push(u.toString()); }
    }
  } catch { /* ignore bad links */ }
  return { url: pageUrl, forms, hasPrivacyLink, links: [...new Set(links)].slice(0, 20) };
}

export const formColumnName = (c: string) => normalizeName(c);

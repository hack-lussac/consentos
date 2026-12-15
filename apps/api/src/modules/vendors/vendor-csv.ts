import type { AGREEMENT, SECURITY, VENDOR_ROLES, VendorInput } from "./vendor.service.js";

/** Reads CSV text (Excel and Google Sheets exports, with or without a BOM, quoted cells, commas inside quotes, CRLF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let cell = ""; let quoted = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (quoted) {
      if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && s[i + 1] === "\n") i++; row.push(cell); cell = ""; if (row.some((x) => x.trim() !== "")) rows.push(row); row = []; }
    else cell += c;
  }
  row.push(cell); if (row.some((x) => x.trim() !== "")) rows.push(row);
  return rows;
}

const norm = (h: string) => h.toLowerCase().replace(/[^a-z]+/g, " ").trim();
const FIELD: Record<string, string> = {
  vendor: "name", name: "name", "vendor name": "name", company: "name",
  role: "role", service: "service", "what they do": "service", website: "website", url: "website", country: "country",
  "personal data": "dataTypes", "data types": "dataTypes", data: "dataTypes", "contact name": "contactName", contact: "contactName",
  "contact email": "contactEmail", email: "contactEmail", agreement: "agreement", "security review": "security", notes: "notes",
  signed: "signed", ends: "ends", "last reviewed": "lastReviewed",
};
const ROLE: Record<string, (typeof VENDOR_ROLES)[number]> = { processor: "PROCESSOR", recipient: "RECIPIENT", joint: "JOINT", "joint controller": "JOINT" };
const AGR: Record<string, (typeof AGREEMENT)[number]> = { none: "NONE", requested: "REQUESTED", signed: "SIGNED", yes: "SIGNED", no: "NONE" };
const SEC: Record<string, (typeof SECURITY)[number]> = { "not done": "NOT_DONE", passed: "PASSED", "problems found": "ISSUES", issues: "ISSUES", failed: "ISSUES" };
const dateOf = (v: string): string | null => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v.trim()); return m && !Number.isNaN(Date.parse(v.trim())) ? v.trim() : null; };

export interface ParsedVendors { rows: { line: number; input: VendorInput }[]; problems: { line: number; message: string }[]; unknownColumns: string[] }

/** Turns CSV text into vendor inputs. Works with this app's own "Download (CSV)" file and a simple sheet with a Vendor column. */
export function parseVendorCsv(text: string, max = 200): ParsedVendors {
  const table = parseCsv(text);
  const out: ParsedVendors = { rows: [], problems: [], unknownColumns: [] };
  if (!table.length) { out.problems.push({ line: 1, message: "The file is empty." }); return out; }
  const head = table[0]!.map((h) => FIELD[norm(h)] ?? "");
  out.unknownColumns = table[0]!.filter((_, i) => !head[i] && table[0]![i]!.trim()).map((h) => h.trim()).slice(0, 12);
  if (!head.includes("name")) { out.problems.push({ line: 1, message: "The first row needs a “Vendor” column with each company’s name." }); return out; }
  if (table.length - 1 > max) out.problems.push({ line: max + 2, message: `Only the first ${max} vendors are read at a time. Import the rest in another file.` });
  for (let r = 1; r < table.length && r <= max; r++) {
    const cells = table[r]!; const line = r + 1; const v: Record<string, string> = {};
    head.forEach((k, i) => { if (k) v[k] = (cells[i] ?? "").trim(); });
    if (!v.name) { out.problems.push({ line, message: "No vendor name." }); continue; }
    const i: VendorInput = { name: v.name.slice(0, 120) };
    if (v.role) { const x = ROLE[v.role.toLowerCase()]; if (x) i.role = x; else out.problems.push({ line, message: `Role “${v.role}” isn’t Processor, Recipient or Joint; used Processor.` }); }
    if (v.service) i.service = v.service.slice(0, 400);
    if (v.website) i.website = v.website.slice(0, 300);
    if (v.country) i.country = v.country.slice(0, 60);
    if (v.dataTypes) i.dataTypes = v.dataTypes.split(/[;|]/).map((x) => x.trim()).filter(Boolean).slice(0, 30).map((x) => x.slice(0, 60));
    if (v.contactName) i.contactName = v.contactName.slice(0, 120);
    if (v.contactEmail) i.contactEmail = v.contactEmail.slice(0, 254);
    if (v.agreement) { const x = AGR[v.agreement.toLowerCase()]; if (x) i.agreementStatus = x; }
    if (v.security) { const x = SEC[v.security.toLowerCase()]; if (x) i.securityReview = x; }
    if (v.notes) i.notes = v.notes.slice(0, 2000);
    for (const [k, to] of [["signed", "agreementSignedAt"], ["ends", "agreementExpiresAt"], ["lastReviewed", "lastReviewedAt"]] as const) {
      if (v[k]) { const d = dateOf(v[k]!); if (d) (i as Record<string, unknown>)[to] = d; else out.problems.push({ line, message: `“${v[k]}” isn’t a date like 2026-12-31; left blank.` }); }
    }
    out.rows.push({ line, input: i });
  }
  return out;
}

export const VENDOR_CSV_TEMPLATE = "Vendor,Role,Service,Website,Country,Personal data,Contact name,Contact email,Agreement,Security review,Notes\r\n" +
  "Example Payments Ltd,Processor,Takes card payments,https://example.com,India,Name; Email; Payment details,Asha Rao,asha@example.com,Signed,Passed,Replace this row with your own vendors\r\n";

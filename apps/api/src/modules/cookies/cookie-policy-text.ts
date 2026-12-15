/** Writes the readable cookie policy from a website's cookie list, in Markdown and in HTML. A starting point for a lawyer to review, not legal advice. */
export interface PolicyCookie { name: string; domain: string; category: string; provider: string | null; purpose: string; duration: string | null }
export interface PolicyTracker { kind: string; name: string; host: string; vendor: string | null; category: string }
export interface PolicyInput { siteName: string; orgName: string; version: number | null; date: string; cookies: PolicyCookie[]; trackers: PolicyTracker[] }

const GROUPS: { key: string; title: string; blurb: string }[] = [
  { key: "NECESSARY", title: "Strictly necessary", blurb: "These make the website work, for example keeping you signed in, remembering your cart or your cookie choices, and protecting the site. They are always on." },
  { key: "FUNCTIONAL", title: "Functional", blurb: "These remember choices you make, such as language or display settings, and support features like chat. We use them only if you allow them." },
  { key: "ANALYTICS", title: "Analytics", blurb: "These help us understand how the website is used so we can improve it. We use them only if you allow them." },
  { key: "ADVERTISING", title: "Advertising", blurb: "These measure our advertising and may be used to show you ads elsewhere. We use them only if you allow them." },
];
const KIND = { STORAGE: "Browser storage", PIXEL: "Tracking pixel", REQUEST: "Script or request" } as Record<string, string>;
const cell = (s: string | null | undefined) => (s ?? "").replace(/\|/g, "/").replace(/\s+/g, " ").trim() || "-";
const esc = (s: string | null | undefined) => (s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

type Block = { t: "h1" | "h2" | "p" | "table"; text?: string; head?: string[]; rows?: string[][] };

export function buildPolicy(i: PolicyInput): { markdown: string; html: string } {
  const b: Block[] = [];
  b.push({ t: "h1", text: `Cookie policy for ${i.siteName}` });
  b.push({ t: "p", text: `Last updated ${i.date}${i.version ? ` (version ${i.version})` : ""}. This policy is published by ${i.orgName}.` });
  b.push({ t: "h2", text: "What cookies are" });
  b.push({ t: "p", text: "Cookies are small text files that a website stores on your device. Similar technologies, such as browser storage and tracking pixels, do the same kind of job. We call all of them \"cookies\" below unless we say otherwise." });
  b.push({ t: "h2", text: "The cookies we use" });
  let any = false;
  for (const g of GROUPS) {
    const rows = i.cookies.filter((c) => c.category === g.key);
    if (!rows.length) continue;
    any = true;
    b.push({ t: "p", text: `${g.title}. ${g.blurb}` });
    b.push({ t: "table", head: ["Cookie", "Set by", "What it is for", "How long it lasts"], rows: rows.map((c) => [cell(c.name), cell(c.provider ?? c.domain), cell(c.purpose), cell(c.duration)]) });
  }
  if (!any) b.push({ t: "p", text: "We do not currently use any cookies on this website." });
  if (i.trackers.length) {
    b.push({ t: "h2", text: "Other tracking technologies" });
    b.push({ t: "p", text: "Some services work without a cookie. They are used only after you agree, unless they are strictly necessary." });
    b.push({ t: "table", head: ["Technology", "Service", "Purpose group"], rows: i.trackers.map((t) => [cell(KIND[t.kind] ?? t.kind), cell(t.vendor ?? t.host ?? t.name), cell(GROUPS.find((g) => g.key === t.category)?.title ?? t.category)]) });
  }
  b.push({ t: "h2", text: "Your choices" });
  b.push({ t: "p", text: "When you first visit, we ask whether you agree to cookies that are not strictly necessary. You can say no and still use the website. You can change your mind at any time through the \"Cookie settings\" link on this website, and withdrawing your consent is as easy as giving it. After you withdraw, we stop using those cookies and clear them." });
  b.push({ t: "p", text: "You can also block or delete cookies in your browser settings. Blocking strictly necessary cookies may stop parts of the website from working." });
  b.push({ t: "h2", text: "Third parties" });
  const vendors = [...new Set([...i.cookies.filter((c) => c.category !== "NECESSARY").map((c) => c.provider), ...i.trackers.map((t) => t.vendor)].filter((v): v is string => !!v))].sort();
  b.push({ t: "p", text: vendors.length ? `Some cookies are set by other companies that provide services to us: ${vendors.join(", ")}. They have their own privacy policies.` : "We do not use cookies from other companies for advertising or analytics." });
  b.push({ t: "h2", text: "Changes to this policy" });
  b.push({ t: "p", text: "When our cookies change, we publish a new version of this policy and, where needed, ask for your choice again." });
  b.push({ t: "h2", text: "Contact us" });
  b.push({ t: "p", text: `For questions about cookies or your personal data, contact ${i.orgName} using the details in our privacy notice.` });

  const md = b.map((x) => {
    if (x.t === "h1") return `# ${x.text}`;
    if (x.t === "h2") return `## ${x.text}`;
    if (x.t === "p") return x.text!;
    return [`| ${x.head!.join(" | ")} |`, `| ${x.head!.map(() => "---").join(" | ")} |`, ...x.rows!.map((r) => `| ${r.join(" | ")} |`)].join("\n");
  }).join("\n\n") + "\n";
  const html = b.map((x) => {
    if (x.t === "h1") return `<h1>${esc(x.text)}</h1>`;
    if (x.t === "h2") return `<h2>${esc(x.text)}</h2>`;
    if (x.t === "p") return `<p>${esc(x.text)}</p>`;
    return `<table><thead><tr>${x.head!.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${x.rows!.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  }).join("\n") + "\n";
  return { markdown: md, html };
}

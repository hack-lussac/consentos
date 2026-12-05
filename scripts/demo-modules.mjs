#!/usr/bin/env node
// ConsentOS demo data for every other module - LOCAL / DEVELOPMENT ONLY.
// Adds consent, cookies, privacy operations, compliance, integrations and a DSR Approver role to the
// demo organization created by scripts/demo-data.mjs (credentials are read from demo-credentials-*.txt).
// Use another account with:  EMAIL=you@x.com PASSWORD=... ORG=<org uuid> node scripts/demo-modules.mjs
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";

const API = (process.env.API ?? "http://localhost:4000").replace(/\/+$/, "");
const days = (n) => new Date(Date.now() + n * 86_400_000).toISOString();
if (process.env.NODE_ENV === "production") { console.error("Refusing to run with NODE_ENV=production."); process.exit(1); }

async function call(method, path, { token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(`${API}/api/v1${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    const why = typeof data === "string" ? data
      : data?.errors ? `${data.detail ?? ""} ${JSON.stringify(data.errors)}`
      : data?.detail ?? JSON.stringify(data?.error ?? data);
    throw new Error(`${method} ${path.replace(/\/organizations\/[0-9a-f-]{36}/, "")} -> ${res.status} ${why}`);
  }
  return data;
}
const list = (d) => (Array.isArray(d) ? d : d?.data ?? d?.items ?? []);

function credentials() {
  if (process.env.EMAIL && process.env.PASSWORD) return { email: process.env.EMAIL, password: process.env.PASSWORD, org: process.env.ORG };
  const files = readdirSync(".").filter((f) => /^demo-credentials-.*\.txt$/.test(f)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  if (!files.length) throw new Error("No demo-credentials-*.txt here. Run scripts/demo-data.mjs first, or set EMAIL, PASSWORD and ORG.");
  const text = readFileSync(files[0], "utf8");
  const line = text.split("\n").find((l) => l.startsWith("Org admin (preparer)"));
  if (!line) throw new Error(`No preparer login in ${files[0]}`);
  const parts = line.trim().split(/\s+/);
  return { email: parts.at(-2), password: parts.at(-1), org: (text.match(/Organization ID: (\S+)/) ?? [])[1], file: files[0] };
}

const results = [];
async function module(name, fn) {
  try {
    const summary = await fn();
    results.push(["OK", name, summary]);
    console.log(`  OK   ${name.padEnd(22)} ${summary}`);
  } catch (err) {
    results.push(["SKIP", name, err.message]);
    console.log(`  SKIP ${name.padEnd(22)} ${err.message.slice(0, 400)}`);
  }
}

async function main() {
  const health = await fetch(`${API}/health/ready`).then((r) => r.json()).catch(() => null);
  if (health?.status !== "ok") throw new Error(`API not ready at ${API}/health/ready: ${JSON.stringify(health)}`);
  const c = credentials();
  const login = await call("POST", "/auth/login", { body: { email: c.email, password: c.password } });
  if (!login.accessToken) throw new Error("Login requires a second factor; use an account without MFA.");
  const token = login.accessToken;
  const me = login.user.id;
  const orgs = list(await call("GET", "/organizations", { token }));
  const org = orgs.find((o) => o.id === c.org) ?? orgs[0];
  if (!org) throw new Error("This account has no organization.");
  const B = `/organizations/${org.id}`;
  const get = (p) => call("GET", `${B}${p}`, { token });
  const post = (p, body = {}) => call("POST", `${B}${p}`, { token, body });
  const put = (p, body) => call("PUT", `${B}${p}`, { token, body });
  const patch = (p, body) => call("PATCH", `${B}${p}`, { token, body });
  console.log(`ConsentOS module demo data -> ${org.name} (${org.id}) as ${c.email}\n`);

  let website = null;
  await module("Websites", async () => {
    const suffix = randomBytes(2).toString("hex");
    website = await post("/websites", { name: `Acme Retail website ${suffix}`, origins: ["https://www.acmeretail.in", "https://shop.acmeretail.in"], collectIpHash: false });
    await post("/websites", { name: `Acme Help Centre ${suffix}`, origins: ["https://help.acmeretail.in"] });
    return "2 websites registered";
  });

  const PURPOSES = [
    ["essential_services", "Essential services", "Keep you signed in, run checkout and keep the site secure.", "contract", true],
    ["order_fulfilment", "Order fulfilment", "Deliver orders, send invoices and handle returns.", "dpdp_legitimate_use", true],
    ["analytics", "Analytics", "Understand how the site is used so we can improve it.", "consent", false],
    ["marketing_email", "Marketing emails", "Send offers and new-arrival emails.", "consent", false],
    ["whatsapp_updates", "WhatsApp updates", "Send order and offer updates on WhatsApp.", "consent", false],
    ["personalisation", "Personalised recommendations", "Recommend products based on your browsing and orders.", "consent", false],
  ];
  const purposeKeys = [];
  await module("Consent purposes", async () => {
    const existing = new Set(list(await get("/consent-purposes")).map((p) => p.key));
    for (const [key, name, description, legalBasis, isEssential] of PURPOSES) {
      if (!existing.has(key))
        await post("/consent-purposes", { key, name, description, legalBasis, isEssential, text: `${description} You can change this choice at any time from your privacy settings.`, expiresAfterDays: isEssential ? null : 365 });
      purposeKeys.push([key, isEssential]);
    }
    await post("/consent-purposes/marketing_email/versions", { text: "Send offers, new-arrival and festive-sale emails. You can unsubscribe in one click from any email or from your privacy settings." }).catch(() => null);
    return `${PURPOSES.length} purposes (marketing text has a v2)`;
  });

  await module("Consent records", async () => {
    if (!website) throw new Error("no website (see Websites)");
    const optional = purposeKeys.filter(([, e]) => !e).map(([k]) => k);
    let granted = 0, withdrawn = 0;
    for (let i = 1; i <= 40; i++) {
      const subjectRef = i <= 25 ? `customer-${1000 + i}` : `visitor-${randomBytes(4).toString("hex")}`;
      const decisions = optional.map((purpose) => ({ purpose, action: Math.random() < 0.62 ? "grant" : "deny" }));
      granted += decisions.filter((d) => d.action === "grant").length;
      await post("/consents", { websiteId: website.id, subjectRef, subjectKind: i <= 25 ? "user" : "visitor", decisions, jurisdiction: i % 5 === 0 ? "EU" : "IN" });
      if (i % 8 === 0) {
        await post("/consents/withdraw", { websiteId: website.id, subjectRef, subjectKind: i <= 25 ? "user" : "visitor", purposes: ["marketing_email"] });
        withdrawn++;
      }
    }
    return `40 people, ${granted} grants, ${withdrawn} withdrawals`;
  });

  await module("Cookie scan", async () => {
    if (!website) throw new Error("no website");
    try {
      await post(`/websites/${website.id}/cookie-scans`, { origin: "https://www.acmeretail.in" });
    } catch (e) {
      if (/restricted|unsupported network|unsafe/i.test(e.message))
        throw new Error("skipped by design: the demo domain is not a real public site (SSRF protection). Register your own site and scan it from the UI.");
      throw e;
    }
    return "scan queued";
  });

  await module("Privacy operations", async () => {
    const rows = [
      ["NOMINATION", "Ramesh Iyer", "I nominate my daughter to exercise my data rights in case of my death or incapacity."],
      ["OTHER", "Pooja Shah", "Please confirm which third parties you share my loyalty data with."],
      ["OTHER", "Farhan Qureshi", "How long do you keep CCTV footage from the Koramangala store?"],
    ];
    for (const [type, subjectName, description] of rows) {
      const r = await post("/privacy/requests", { type, subjectName, subjectEmail: `${subjectName.toLowerCase().replace(/\s+/g, ".")}.${randomBytes(2).toString("hex")}@example.com`, description, jurisdiction: "IN" });
      await post(`/privacy/requests/${r.id}/comments`, { body: "Acknowledged and assigned to the privacy desk.", visibility: "INTERNAL" });
      await patch(`/privacy/requests/${r.id}`, { status: "UNDER_REVIEW", assignedTo: me });
      await patch(`/privacy/requests/${r.id}`, { status: "IN_PROGRESS" });
      if (subjectName.startsWith("Farhan"))
        await patch(`/privacy/requests/${r.id}`, { status: "COMPLETED", resolutionNote: "CCTV is retained for 30 days, then overwritten." });
    }
    return "3 nomination/other requests (2 in progress, 1 completed)";
  });

  const activityIds = [];
  await module("Records of processing", async () => {
    const acts = [
      ["Online orders and delivery", "Process and deliver customer orders", "CONTRACT", ["Customers"], ["Name", "Address", "Phone", "Order history"], ["Courier partners", "Payment gateway"], "8 years (tax law)"],
      ["Loyalty programme", "Run the Acme Rewards loyalty programme", "CONSENT", ["Loyalty members"], ["Name", "Phone", "Purchase history", "Points balance"], ["CRM provider"], "Until membership ends + 1 year"],
      ["Marketing communications", "Send offers by email, SMS and WhatsApp", "CONSENT", ["Customers", "Newsletter subscribers"], ["Email", "Phone", "Preferences"], ["Email service provider", "WhatsApp Business API"], "Until consent is withdrawn"],
      ["Employee records", "Manage employment and payroll", "LEGAL_OBLIGATION", ["Employees"], ["Name", "PAN", "Bank account", "Salary"], ["Payroll provider"], "7 years after exit"],
      ["Store CCTV", "Store security and loss prevention", "LEGITIMATE_INTERESTS", ["Store visitors", "Staff"], ["Video images"], [], "30 days"],
    ];
    for (const [name, purpose, lawfulBasis, dataSubjects, personalData, recipients, retention] of acts) {
      const a = await post("/compliance/activities", { name, purpose, lawfulBasis, dataSubjects, personalData, recipients, retention, securityMeasures: ["Encryption at rest", "Role-based access", "Audit logging"], owner: me, status: "ACTIVE" });
      activityIds.push(a.id);
    }
    return `${acts.length} processing activities`;
  });

  await module("DPIAs", async () => {
    await post("/compliance/dpias", {
      title: "Personalised recommendations engine", activityId: activityIds[2] ?? null, status: "IN_REVIEW",
      description: "Profiling of browsing and purchase history to recommend products.",
      necessity: "Recommendations are optional and only run for customers who consent.",
      proportionality: "Only the last 12 months of activity are used; no special-category data.",
      risks: [
        { description: "Inferences about sensitive characteristics from purchases", likelihood: 2, impact: 4, mitigation: "Exclude health and pharmacy categories from the model." },
        { description: "Recommendations shown on shared devices", likelihood: 3, impact: 2, mitigation: "Hide recommendations when signed out." },
      ],
    });
    await post("/compliance/dpias", {
      title: "Store CCTV with analytics", activityId: activityIds[4] ?? null, status: "APPROVED",
      description: "CCTV in 12 stores; footage used only for security incidents.",
      necessity: "Required for loss prevention and staff safety.", proportionality: "No facial recognition; 30-day retention.",
      risks: [{ description: "Footage accessed without a security reason", likelihood: 2, impact: 3, mitigation: "Access logged and limited to store managers." }],
    });
    return "2 DPIAs (1 in review, 1 approved)";
  });

  await module("Risk register", async () => {
    const risks = [
      ["Vendor CRM stores data outside India", "CRM provider replicates backups to a Singapore region.", "CROSS_BORDER_TRANSFER", 3, 4, "MITIGATE", "Contractual clauses and a transfer assessment.", "IN_TREATMENT"],
      ["Over-collection at checkout", "Date of birth is collected but not needed for delivery.", "EXCESSIVE_COLLECTION", 4, 2, "AVOID", "Remove the field from checkout.", "OPEN"],
      ["Old order data kept beyond retention", "Orders older than 8 years are still in the warehouse database.", "RETENTION", 3, 3, "MITIGATE", "Quarterly purge job.", "OPEN"],
      ["Shared admin accounts in the POS system", "Store staff share one admin login.", "ACCESS_CONTROL", 3, 4, "MITIGATE", "Individual accounts with MFA.", "IN_TREATMENT"],
      ["Phishing leading to customer data exposure", "Customer-support mailbox targeted by phishing.", "DATA_BREACH", 2, 5, "MITIGATE", "Security awareness training and mailbox MFA.", "OPEN"],
      ["Courier partner security unknown", "No security assessment on file for the regional courier.", "THIRD_PARTY", 3, 3, "TRANSFER", "Add a security questionnaire to onboarding.", "ACCEPTED"],
    ];
    for (const [title, description, category, likelihood, impact, treatment, mitigation, status] of risks)
      await post("/compliance/risks", { title, description, category, likelihood, impact, treatment, mitigation, owner: me, status });
    return `${risks.length} risks`;
  });

  await module("Compliance assessments", async () => {
    const dpdp = await post("/compliance/assessments", { name: "DPDP Act readiness 2026", framework: "DPDP_INDIA", scope: "All customer-facing systems and stores in India", dueAt: days(45), status: "IN_PROGRESS" });
    await post("/compliance/assessments", { name: "GDPR review - EU web shop", framework: "GDPR", scope: "EU storefront and marketing", dueAt: days(90), status: "DRAFT" });
    const findings = [
      ["Notice not available in Hindi", "Privacy notice exists only in English.", "MEDIUM", "Publish Hindi and Tamil versions.", "OPEN"],
      ["No breach notification runbook", "There is no documented process to notify the Data Protection Board.", "HIGH", "Write and test a breach runbook.", "IN_PROGRESS"],
      ["Children's data not age-gated", "Sign-up does not check age.", "HIGH", "Add age gating and parental consent.", "OPEN"],
      ["Consent records are complete", "Consent events are hash-chained and verifiable.", "OBSERVATION", "None.", "REMEDIATED"],
    ];
    for (const [title, description, severity, recommendation, status] of findings)
      await post(`/compliance/assessments/${dpdp.id}/findings`, { title, description, severity, recommendation, owner: me, dueAt: days(30), status });
    let mapped = 0;
    try {
      const controls = list(await get("/compliance/framework-controls")).filter((x) => (x.framework ?? "DPDP_INDIA") === "DPDP_INDIA").slice(0, 8);
      const statuses = ["IMPLEMENTED", "IMPLEMENTED", "PARTIALLY_IMPLEMENTED", "NOT_IMPLEMENTED", "IMPLEMENTED", "PARTIALLY_IMPLEMENTED", "NOT_ASSESSED", "NOT_APPLICABLE"];
      for (const [i, ctl] of controls.entries()) {
        await put(`/compliance/assessments/${dpdp.id}/controls`, { controlCode: ctl.controlCode ?? ctl.code, status: statuses[i], notes: "Assessed in the 2026 readiness review.", owner: me });
        mapped++;
      }
    } catch { /* framework catalogue unavailable: findings still created */ }
    const evidence = [
      ["Privacy notice v3 (published)", "POLICY_REFERENCE", "https://www.acmeretail.in/privacy"],
      ["Consent banner configuration export", "SYSTEM_RECORD", "https://intranet.acmeretail.in/privacy/consent-banner-config"],
      ["DPO appointment letter", "DOCUMENT_REFERENCE", "https://intranet.acmeretail.in/legal/dpo-appointment-2026.pdf"],
      ["Interview: head of customer support", "INTERVIEW_NOTE", null],
    ];
    for (const [title, evidenceType, externalReference] of evidence)
      await post("/compliance/evidence", { title, evidenceType, externalReference, description: "Collected for the DPDP readiness assessment.", capturedAt: days(-3), entityType: "ASSESSMENT", entityId: dpdp.id }).catch(() =>
        post("/compliance/evidence", { title, evidenceType, externalReference, description: "Collected for the DPDP readiness assessment." }));
    return `2 assessments, ${findings.length} findings, ${mapped} controls mapped, ${evidence.length} evidence items`;
  });

  let apiKey = null;
  await module("API key", async () => {
    const k = await post("/integrations/api-keys", { name: "Mobile app backend (demo)", scopes: ["consent:read", "consent:write", "privacy:read"], expiresAt: days(180) });
    apiKey = k.key ?? k.token ?? k.apiKey ?? k.secret ?? k.rawKey ?? null;
    return `created (shown once${apiKey ? ", used below" : ""})`;
  });
  await module("Machine API consent", async () => {
    if (!apiKey || !website) throw new Error("needs the API key and website");
    const H = { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" };
    const res = await fetch(`${API}/api/v1/integrations/machine/consents`, { method: "POST", headers: H, body: JSON.stringify({ websiteId: website.id, subjectRef: "app-user-5001", subjectKind: "user", decisions: [{ purpose: "whatsapp_updates", action: "grant" }], jurisdiction: "IN" }) });
    if (!res.ok) throw new Error(`machine API -> ${res.status} ${await res.text()}`);
    return "consent recorded through the API key";
  });
  await module("Webhook", async () => {
    await post("/integrations/webhooks", { name: "CRM sync (demo)", url: "https://hooks.example.com/consentos", events: ["consent.created", "consent.withdrawn", "privacy_request.created"] });
    return "endpoint registered (deliveries fail: demo URL)";
  });

  await module("DSR Approver role", async () => {
    const roles = list(await get("/roles"));
    if (roles.some((r) => r.key === "custom:dsr-approver")) return "already exists";
    await post("/roles", { key: "custom:dsr-approver", name: "DSR Approver", description: "Independent approver for DSR responses, erasures and export releases.", permissions: ["dsr:read", "dsr:approve", "dsr:approve_erasure", "dsr:approve_export", "evidence:read", "audit:read"] });
    return "custom role created (assign it under Members)";
  });

  const ok = results.filter((r) => r[0] === "OK").length;
  console.log(`\nDone: ${ok}/${results.length} modules populated. Sign in as ${c.email} and open the organization "${org.name}".`);
  if (apiKey) console.log("A demo API key was created; it is not printed. Revoke it under Integrations when finished.");
}

main().catch((err) => { console.error(`\nModule demo data failed: ${err.message}`); process.exit(1); });

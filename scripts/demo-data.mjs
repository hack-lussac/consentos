#!/usr/bin/env node
// ConsentOS demo data - LOCAL / DEVELOPMENT ONLY. Creates a demo org, 4 users, SLA policies and
// 14 privacy requests across every DSR stage, entirely through the HTTP API.
// Needs the API running with EMAIL_TRANSPORT=console logging to logs/api.log (run.sh does this).
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { resolve } from "node:path";

const API = (process.env.API ?? "http://localhost:4000").replace(/\/+$/, "");
const LOG = resolve(process.env.LOG ?? "logs/api.log");
const RUN = randomBytes(3).toString("hex");
const DOMAIN = process.env.DEMO_DOMAIN ?? "demo-consentos.in";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pw = () => `Demo-${randomBytes(12).toString("base64url")}`;
const days = (n) => new Date(Date.now() + n * 86_400_000).toISOString();

if (process.env.NODE_ENV === "production") {
  console.error("Refusing to run with NODE_ENV=production.");
  process.exit(1);
}

let step = "";
async function call(method, path, { token, body, form, expect } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(`${API}/api/v1${path}`, {
    method, headers, body: form ?? (body !== undefined ? JSON.stringify(body) : undefined),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  const ok = expect ? [].concat(expect).includes(res.status) : res.ok;
  if (!ok) throw new Error(`${step}: ${method} ${path} -> ${res.status} ${typeof data === "string" ? data : JSON.stringify(data)}`);
  return data;
}

async function emailLink(to, template) {
  for (let i = 0; i < 50; i++) {
    if (existsSync(LOG)) {
      const line = readFileSync(LOG, "utf8").split("\n").filter((l) => l.includes(`] ${template} -> ${to}: `)).at(-1);
      if (line) return line.split(": ").at(-1).trim();
    }
    await sleep(200);
  }
  throw new Error(`No "${template}" email for ${to} in ${LOG}. Is the API running with EMAIL_TRANSPORT=console and logging to that file?`);
}
const tokenOf = (link) => new URL(link).hash.replace(/^#token=/, "");

async function createUser(first, last) {
  const email = `${first.toLowerCase()}.${last.toLowerCase()}.${RUN}@${DOMAIN}`;
  const password = pw();
  step = `register ${email}`;
  await call("POST", "/auth/register", { body: { email, password, displayName: `${first} ${last}` }, expect: 202 });
  await call("POST", "/auth/verify-email", { body: { token: tokenOf(await emailLink(email, "verify_email")) }, expect: 204 });
  const login = await call("POST", "/auth/login", { body: { email, password } });
  if (!login.accessToken) throw new Error(`${email}: login needs a second factor; demo users must not have MFA`);
  return { name: `${first} ${last}`, email, password, token: login.accessToken, id: login.user.id };
}

const SUBJECTS = [
  ["ACCESS", "Aarav Mehta", "IN", "intake"],
  ["OBJECTION", "Sneha Kapoor", "IN", "unverified"],
  ["ACCESS", "Rohan Gupta", "IN", "discovery"],
  ["RECTIFICATION", "Kavya Nair", "IN", "awaiting_info"],
  ["DATA_PORTABILITY", "Ishaan Reddy", "EU", "fulfillment"],
  ["RESTRICTION", "Meera Iyer", "IN", "pending_approval"],
  ["ACCESS", "Arjun Patel", "IN", "approved_export"],
  ["ACCESS", "Diya Joshi", "IN", "responded"],
  ["GRIEVANCE", "Kabir Malhotra", "IN", "responded_grievance"],
  ["ERASURE", "Ananya Rao", "EU", "erasure_done"],
  ["OBJECTION", "Vivaan Chopra", "IN", "rejected"],
  ["ACCESS", "Saanvi Kulkarni", "IN", "extension"],
  ["ERASURE", "Aditya Bose", "IN", "discovery"],
  ["RECTIFICATION", "Nisha Agarwal", "IN", "identity_rejected"],
];
const DESCRIPTIONS = {
  ACCESS: "Please send me a copy of all personal data you hold about me and how it is used.",
  RECTIFICATION: "My registered mobile number and postal address are wrong; please correct them.",
  ERASURE: "Please delete my account and all personal data you hold about me.",
  DATA_PORTABILITY: "Please export my order history and profile in a machine-readable format.",
  RESTRICTION: "Please stop using my data for marketing analytics while my complaint is reviewed.",
  OBJECTION: "I object to my data being used for personalised advertising.",
  GRIEVANCE: "I received marketing SMS after withdrawing consent last month. Please investigate.",
};
const pdf = (title) => new Blob([`%PDF-1.4\n% ${title}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n`], { type: "application/pdf" });
const csv = (rows) => new Blob([rows.map((r) => r.join(",")).join("\n") + "\n"], { type: "text/csv" });

async function main() {
  console.log(`ConsentOS demo data  ->  ${API}   (log: ${LOG}, run ${RUN})`);
  step = "health";
  const health = await fetch(`${API}/health/ready`).then((r) => r.json()).catch(() => null);
  if (health?.status !== "ok") throw new Error(`API not ready at ${API}/health/ready: ${JSON.stringify(health)}`);

  const owner = await createUser("Priya", "Sharma");
  const reviewer = await createUser("Rahul", "Verma");
  const approver = await createUser("Anita", "Desai");
  const analyst = await createUser("Vikram", "Singh");
  step = "organization";
  const org = await call("POST", "/organizations", { token: owner.token, body: { name: `Acme Retail India (Demo ${RUN})`, slug: `acme-demo-${RUN}`, dataRegion: "in" }, expect: 201 });
  for (const [u, role] of [[reviewer, "org_admin"], [approver, "org_admin"], [analyst, "viewer"]]) {
    step = `invite ${u.email}`;
    await call("POST", `/organizations/${org.id}/invitations`, { token: owner.token, body: { email: u.email, roleKey: role }, expect: 201 });
    await call("POST", "/invitations/accept", { token: u.token, body: { token: tokenOf(await emailLink(u.email, "organization_invitation")) } });
  }
  console.log(`  organization: ${org.name}`);

  const base = `/organizations/${org.id}`;
  const wf = `${base}/privacy-workflow`;
  const as = (u) => ({
    get: (p) => call("GET", `${wf}${p}`, { token: u.token }),
    post: (p, body = {}, expect) => call("POST", `${wf}${p}`, { token: u.token, body, expect }),
    put: (p, body) => call("PUT", `${wf}${p}`, { token: u.token, body }),
    patch: (p, body) => call("PATCH", `${wf}${p}`, { token: u.token, body }),
    upload: (p, form) => call("POST", `${wf}${p}`, { token: u.token, form, expect: 201 }),
  });
  const O = as(owner), R = as(reviewer), A = as(approver);

  step = "SLA policies";
  const policies = [
    ["ACCESS", "Access requests - 30 days"], ["DATA_PORTABILITY", "Portability - 30 days"],
    ["RECTIFICATION", "Correction - 30 days"], ["ERASURE", "Erasure - 30 days"],
    ["RESTRICTION", "Restriction - 30 days"], ["OBJECTION", "Objection - 30 days"],
  ];
  for (const [requestType, name] of policies)
    await O.put("/dsr-sla-policies", { requestType, name, responseDays: 30, dayType: "CALENDAR", maxExtensions: 1, maxExtensionDays: 60, reminderOffsetDays: [7, 3, 1] });
  await O.put("/dsr-sla-policies", { requestType: "GRIEVANCE", name: "Grievance redressal - 15 business days", responseDays: 15, dayType: "BUSINESS", maxExtensions: 0, maxExtensionDays: 0 });
  await O.put("/dsr-sla-policies", { requestType: "ACCESS", jurisdiction: "EU", name: "Access (EU) - 1 month", responseDays: 30, dayType: "CALENDAR", maxExtensions: 1, maxExtensionDays: 60 });
  console.log(`  SLA policies: ${policies.length + 2}`);

  const discovery = async (rid, systems) => {
    const tasks = [];
    for (const [systemName, result, count, assignee] of systems) {
      const t = await O.post(`/dsrs/${rid}/tasks`, { type: "DISCOVERY", title: `Search ${systemName}`, systemName, assigneeId: assignee.id, dueAt: days(5) }, 201);
      tasks.push([t, systemName, result, count, assignee]);
    }
    return tasks;
  };
  const completeDiscovery = async (rid, tasks) => {
    for (const [t, systemName, result, count, assignee] of tasks) {
      await as(assignee).post(`/dsrs/${rid}/discovery`, { taskId: t.id, systemName, searchCriteriaSummary: "verified email address and mobile number", result, recordCountEstimate: count }, 201);
      await as(assignee).patch(`/dsr-tasks/${t.id}`, { status: "COMPLETED" });
    }
  };
  const checklist = async (rid, keys) => { for (const k of keys) await O.patch(`/dsrs/${rid}/fulfillment/checklist/${k}`, { done: true }); };
  const KEYS = {
    ACCESS: ["scope_confirmed", "data_compiled", "third_party_redacted", "processing_info", "response_drafted"],
    DATA_PORTABILITY: ["scope_confirmed", "structured_export", "third_party_redacted", "response_drafted"],
    RECTIFICATION: ["correction_validated", "systems_updated", "recipients_informed", "response_drafted"],
    ERASURE: ["exceptions_assessed", "deletion_executed", "backups_addressed", "processors_notified", "response_drafted"],
    RESTRICTION: ["restriction_scope", "restriction_applied", "response_drafted"],
    OBJECTION: ["grounds_recorded", "balancing_assessed", "processing_stopped", "response_drafted"],
    GRIEVANCE: ["complaint_logged", "investigated", "remediation", "escalation_rights", "response_drafted"],
  };
  const systems = (extra = []) => [["CRM (Salesforce)", "DATA_FOUND", 48, reviewer], ["Order database", "DATA_FOUND", 132, owner], ["Email marketing", "NO_DATA_FOUND", 0, reviewer], ...extra];
  const deliverable = async (rid, type, name) => {
    const form = new FormData();
    if (type === "DATA_PORTABILITY") form.append("file", csv([["order_id", "date", "amount_inr"], ["A-1001", "2026-08-14", "2499"], ["A-1043", "2026-10-02", "899"]]), `${name}-export.csv`);
    else form.append("file", pdf(`Access package for ${name}`), `${name}-access-package.pdf`);
    form.append("category", "EXPORT"); form.append("isSubjectDeliverable", "true");
    form.append("description", "Compiled data package for the data subject");
    return O.upload(`/dsrs/${rid}/evidence`, form);
  };
  const toPendingApproval = async (rid, type, name, beforeSubmit) => {
    const tasks = await discovery(rid, systems());
    await O.post(`/dsrs/${rid}/workflow/transition`, { to: "DISCOVERY" });
    await completeDiscovery(rid, tasks);
    await O.post(`/dsrs/${rid}/workflow/transition`, { to: "FULFILLMENT" });
    await checklist(rid, KEYS[type]);
    let ev = null;
    if (type === "ACCESS" || type === "DATA_PORTABILITY") ev = await deliverable(rid, type, name.split(" ")[0].toLowerCase());
    if (beforeSubmit) await beforeSubmit();
    await O.post(`/dsrs/${rid}/fulfillment/submit`, { completionNotes: "All systems searched; response prepared for review." });
    await R.post(`/dsrs/${rid}/fulfillment/review`, { verified: true, note: "Checked package against discovery results." });
    const ap = await O.post(`/dsrs/${rid}/approvals`, { stage: "FINAL_RESPONSE", assignedApproverId: approver.id }, 201);
    return { ap, ev };
  };
  const approveAndRespond = async (rid, ap, ev, { release = false, respond = true } = {}) => {
    await A.post(`/dsr-approvals/${ap.id}/decision`, { decision: "APPROVE", note: "Response reviewed and approved." });
    if (release && ev) {
      const rel = await O.post(`/dsrs/${rid}/approvals`, { stage: "EXPORT_RELEASE", subjectEntityId: ev.id, assignedApproverId: approver.id }, 201);
      await A.post(`/dsr-approvals/${rel.id}/decision`, { decision: "APPROVE", note: "Package verified for release." });
      await O.post(`/dsr-evidence/${ev.id}/export-grants`, { ttlHours: 168, maxDownloads: 3, notifySubject: true }, 201);
      await O.post(`/dsrs/${rid}/portal-invitations`, {}, 201);
    }
    if (respond) await O.post(`/dsrs/${rid}/subject-messages`, { kind: "COMPLETION_NOTICE", body: "We have completed your request. Thank you for your patience." }, 201);
  };

  const created = [];
  for (const [type, name, jurisdiction, scenario] of SUBJECTS) {
    step = `${scenario}: ${name}`;
    const subjectEmail = `${name.toLowerCase().replace(/\s+/g, ".")}.${RUN}@example.com`;
    const pr = await call("POST", `${base}/privacy/requests`, { token: owner.token, expect: 201, body: { type, subjectName: name, subjectEmail, description: DESCRIPTIONS[type], jurisdiction, identityVerificationRequired: true } });
    const rid = pr.id;
    created.push([name, type, scenario]);
    if (scenario === "unverified") continue;
    const att = await call("POST", `${base}/privacy/requests/${rid}/verification`, { token: owner.token, expect: 201, body: { method: scenario === "identity_rejected" ? "DOCUMENT_REVIEW" : "EMAIL_CONFIRMATION" } });
    const decision = scenario === "identity_rejected" ? "REJECTED" : "VERIFIED";
    await call("POST", `${base}/privacy/requests/${rid}/verification/${att.id}/review`, { token: reviewer.token, expect: 201, body: { decision, reviewerNote: decision === "VERIFIED" ? "Confirmed via email link sent to the registered address." : "Document did not match account holder." } });
    if (scenario === "identity_rejected") continue;

    await O.post(`/dsrs/${rid}/workflow`, {}, 201);
    await O.post(`/dsrs/${rid}/notes`, { kind: "COMMENT", body: `Request logged from the ${jurisdiction === "EU" ? "EU web form" : "customer care team"}.` }, 201);

    switch (scenario) {
      case "intake":
        await O.post(`/dsrs/${rid}/subject-messages`, { kind: "STATUS_UPDATE", body: "We have received and verified your request and will respond within 30 days." }, 201);
        break;
      case "discovery": {
        const extra = type === "ERASURE" ? [["Loyalty programme", "PARTIAL", 9, owner]] : [];
        const tasks = await discovery(rid, systems(extra));
        await O.post(`/dsrs/${rid}/workflow/transition`, { to: "DISCOVERY" });
        await completeDiscovery(rid, tasks.slice(0, 1));
        await R.patch(`/dsr-tasks/${tasks[1][0].id}`, { status: "IN_PROGRESS" });
        break;
      }
      case "awaiting_info":
        await O.post(`/dsrs/${rid}/subject-messages`, { kind: "INFO_REQUEST", body: "Please confirm the correct postal address, including PIN code, so we can update our records.", pauseForInfo: true }, 201);
        break;
      case "fulfillment": {
        const tasks = await discovery(rid, systems());
        await O.post(`/dsrs/${rid}/workflow/transition`, { to: "DISCOVERY" });
        await completeDiscovery(rid, tasks);
        await O.post(`/dsrs/${rid}/workflow/transition`, { to: "FULFILLMENT" });
        await checklist(rid, KEYS[type].slice(0, 2));
        break;
      }
      case "pending_approval":
        await toPendingApproval(rid, type, name);
        break;
      case "approved_export": {
        const { ap, ev } = await toPendingApproval(rid, type, name);
        await approveAndRespond(rid, ap, ev, { release: true, respond: false });
        break;
      }
      case "responded":
      case "responded_grievance": {
        const { ap, ev } = await toPendingApproval(rid, type, name);
        await approveAndRespond(rid, ap, ev, { release: type === "ACCESS" });
        break;
      }
      case "extension": {
        const ext = await O.post(`/dsrs/${rid}/extensions`, { extensionDays: 30, justification: "Data held across several legacy systems that need manual extraction by the vendor.", assignedApproverId: approver.id }, 201);
        await A.post(`/dsr-approvals/${ext.approval.id}/decision`, { decision: "APPROVE", note: "Justified by legacy system extraction." });
        const tasks = await discovery(rid, systems([["Archive (tape backups)", "PARTIAL", 12, owner]]));
        await O.post(`/dsrs/${rid}/workflow/transition`, { to: "DISCOVERY" });
        await completeDiscovery(rid, tasks.slice(0, 2));
        break;
      }
      case "erasure_done": {
        const { ap } = await toPendingApproval(rid, type, name, async () => {
          const ex = await O.post(`/dsrs/${rid}/approvals`, { stage: "ERASURE_EXECUTION", assignedApproverId: approver.id }, 201);
          await A.post(`/dsr-approvals/${ex.id}/decision`, { decision: "APPROVE", note: "Deletion scope approved; no retention exceptions apply." });
          const form = new FormData();
          form.append("file", csv([["system", "records_deleted", "executed_at"], ["CRM (Salesforce)", "48", days(0)], ["Order database", "132", days(0)]]), "deletion-log.csv");
          form.append("category", "DELETION"); form.append("description", "Deletion job output from each system");
          const del = await O.upload(`/dsrs/${rid}/evidence`, form);
          await O.post(`/dsrs/${rid}/fulfillment/confirm-deletion`, { systems: ["CRM (Salesforce)", "Order database"], evidenceIds: [del.id], note: "Deletion verified in both systems; backups expire in 35 days." });
        });
        await A.post(`/dsr-approvals/${ap.id}/decision`, { decision: "APPROVE", note: "Erasure response approved." });
        await O.post(`/dsrs/${rid}/subject-messages`, { kind: "COMPLETION_NOTICE", body: "Your personal data has been deleted. Backup copies will expire within 35 days." }, 201);
        break;
      }
      case "rejected": {
        const ap = await O.post(`/dsrs/${rid}/approvals`, { stage: "REQUEST_REJECTION", assignedApproverId: approver.id, reason: "Processing is necessary to comply with a legal obligation (tax record retention)." }, 201);
        await A.post(`/dsr-approvals/${ap.id}/decision`, { decision: "APPROVE", note: "Legal obligation confirmed by counsel." });
        await O.post(`/dsrs/${rid}/subject-messages`, { kind: "REJECTION_NOTICE", body: "We cannot stop this processing because we are legally required to keep tax records. You may raise a grievance with our Grievance Officer or the Data Protection Board." }, 201);
        break;
      }
    }
    process.stdout.write(`  OK ${name.padEnd(16)} ${type.padEnd(16)} ${scenario}\n`);
  }

  step = "verify audit chain";
  const chain = await O.get("/dsr-audit/verify");
  const creds = [
    `ConsentOS demo data (run ${RUN}) - LOCAL DEVELOPMENT ONLY`,
    `Organization: ${org.name}`,
    `Organization ID: ${org.id}`,
    `Sign in at http://localhost:5173`,
    "",
    ...[[owner, "Org admin (preparer)"], [reviewer, "Org admin (reviewer)"], [approver, "Org admin (approver)"], [analyst, "Viewer (read-only)"]]
      .map(([u, r]) => `${r.padEnd(22)} ${u.email}   ${u.password}`),
    "",
  ].join("\n");
  const file = resolve(`demo-credentials-${RUN}.txt`);
  writeFileSync(file, creds, { mode: 0o600 });
  chmodSync(file, 0o600);
  console.log(`\n  requests: ${created.length}   audit chain: ${chain.valid ? "valid" : "BROKEN"} (${chain.eventsChecked} events)\n`);
  console.log(creds);
  console.log(`Saved to ${file}. Delete it when you no longer need it.`);
}

main().catch((err) => {
  console.error(`\nDemo data failed at step "${step}":\n  ${err.message}`);
  process.exit(1);
});

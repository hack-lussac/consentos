import { Redis } from "ioredis";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Express } from "express";
import { createApp } from "../../src/app.js";
import { loadConfig } from "../../src/config/env.js";
import { createLogger } from "../../src/common/logger.js";
import { createDb, withTenant, type Db } from "../../src/database/index.js";
import { buildApi } from "../../src/routes/api.js";
import { CapturingEmailSender, type EmailMessage } from "../../src/modules/notifications/index.js";
import { runSlaSweep } from "../../src/modules/privacy/index.js";
import { baseEnv, captureLogs } from "../helpers/app.js";
import { requireEnv } from "../helpers/env.js";
import { unique } from "../helpers/fixtures.js";

const PASSWORD = "tangerine-bicycle-77"; // gitleaks:allow -- test fixture, not a credential
const PDF = Buffer.from("%PDF-1.4\n% ConsentOS test access package\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
let db: Db;
let redis: Redis;
let app: Express;
let email: CapturingEmailSender;

beforeAll(() => {
  db = createDb(requireEnv("DATABASE_URL"), { maxConnections: 8 });
  redis = new Redis(requireEnv("REDIS_URL"));
  const config = loadConfig({
    ...baseEnv,
    DATABASE_URL: requireEnv("DATABASE_URL"),
    REDIS_URL: requireEnv("REDIS_URL"),
    RATE_LIMIT_PREFIX: `t:${unique("dsr").toLowerCase()}`,
  });
  const logger = createLogger({ level: process.env.DSR_TEST_LOG ? "error" : "silent", destination: process.env.DSR_TEST_LOG ? process.stdout : captureLogs().stream });
  email = new CapturingEmailSender();
  const api = buildApi({ config, logger, db, redis, email });
  app = createApp({ config, logger, healthChecks: [], apiRouter: api.router, publicRouter: api.publicRouter });
});
afterAll(async () => {
  await db.$disconnect();
  await redis.quit();
});

const settle = () => new Promise((r) => setTimeout(r, 30));
const H = (t: string) => ({ Authorization: `Bearer ${t}` });
interface U { address: string; token: string; userId: string }

async function user(name: string): Promise<U> {
  const address = `${unique("dsr")}@test.consentos.invalid`;
  await request(app).post("/api/v1/auth/register").send({ email: address, password: PASSWORD, displayName: name }).expect(202);
  await settle();
  const link = (email.lastTo(address, "verify_email")!.data as { link: string }).link;
  await request(app).post("/api/v1/auth/verify-email").send({ token: new URL(link).hash.slice(7) }).expect(204);
  const login = await request(app).post("/api/v1/auth/login").send({ email: address, password: PASSWORD }).expect(200);
  return { address, token: login.body.accessToken, userId: login.body.user.id };
}
async function org(owner: U, name: string): Promise<string> {
  const r = await request(app).post("/api/v1/organizations").set(H(owner.token))
    .send({ name, slug: unique("dsr").toLowerCase(), dataRegion: "in" }).expect(201);
  return r.body.id;
}
async function join(orgId: string, admin: U, role: string, name: string): Promise<U> {
  const m = await user(name);
  await request(app).post(`/api/v1/organizations/${orgId}/invitations`).set(H(admin.token)).send({ email: m.address, roleKey: role }).expect(201);
  await settle();
  const link = (email.lastTo(m.address, "organization_invitation")!.data as { link: string }).link;
  await request(app).post("/api/v1/invitations/accept").set(H(m.token)).send({ token: new URL(link).hash.slice(7) }).expect(200);
  return m;
}
const sentTo = (to: string, template: EmailMessage["template"]) => email.sent.filter((m) => m.to === to && m.template === template);

describe("DSR workflow end to end", () => {
  let orgId: string; let wf: string; let alice: U; let bob: U; let erin: U; let carol: U; let dave: U; let daveOrg: string;
  let requestId: string; let subjectEmail: string; let evidenceId: string; let exportToken: string;

  const call = (u: U, method: "get" | "post" | "put" | "patch" | "delete", path: string) =>
    request(app)[method](`${wf}${path}`).set(H(u.token));

  async function newVerifiedRequest(type = "ACCESS") {
    const subject = `${unique("subject")}@test.consentos.invalid`;
    const pr = await request(app).post(`/api/v1/organizations/${orgId}/privacy/requests`).set(H(alice.token))
      .send({ type, subjectName: "Test Subject", subjectEmail: subject, description: "Please provide all my data.", identityVerificationRequired: true })
      .expect(201);
    const id = pr.body.id as string;
    const att = await request(app).post(`/api/v1/organizations/${orgId}/privacy/requests/${id}/verification`).set(H(alice.token))
      .send({ method: "EMAIL_CONFIRMATION" }).expect(201);
    return { id, subject, attemptId: att.body.id as string };
  }

  beforeAll(async () => {
    alice = await user("Alice Admin");
    orgId = await org(alice, "DSR Org");
    wf = `/api/v1/organizations/${orgId}/privacy-workflow`;
    bob = await join(orgId, alice, "org_admin", "Bob Reviewer");
    erin = await join(orgId, alice, "org_admin", "Erin Approver");
    carol = await join(orgId, alice, "viewer", "Carol Viewer");
    dave = await user("Dave Outsider");
    daveOrg = await org(dave, "Other Org");
  });

  it("configures an SLA policy (dsr:sla_manage) and refuses viewers", async () => {
    const policy = { requestType: "ACCESS", name: "Access 30 days", responseDays: 30, dayType: "CALENDAR", allowClockPause: true, maxExtensions: 1, maxExtensionDays: 30 };
    await call(carol, "put", "/dsr-sla-policies").send(policy).expect(403);
    const res = await call(alice, "put", "/dsr-sla-policies").send(policy).expect(200);
    expect(res.body.responseDays).toBe(30);
  });

  it("will not start a workflow before identity verification, and starts it after an independent review", async () => {
    const r = await newVerifiedRequest();
    requestId = r.id; subjectEmail = r.subject;
    const blocked = await call(alice, "post", `/dsrs/${requestId}/workflow`).expect(409);
    expect(blocked.body.error.code).toBe("INVALID_TRANSITION");
    await request(app).post(`/api/v1/organizations/${orgId}/privacy/requests/${requestId}/verification/${r.attemptId}/review`)
      .set(H(bob.token)).send({ decision: "VERIFIED", reviewerNote: "Mailbox confirmed" }).expect(201);
    const started = await call(alice, "post", `/dsrs/${requestId}/workflow`).expect(201);
    expect(started.body.stage).toBe("INTAKE_VERIFIED");
    const again = await call(alice, "post", `/dsrs/${requestId}/workflow`).expect(201);
    expect(again.body.id).toBe(started.body.id); // idempotent
    const reg = await call(carol, "get", "/dsr-requests?limit=10").expect(200);
    expect(reg.body.data.find((x: { id: string }) => x.id === requestId).workflowStage).toBe("INTAKE_VERIFIED");
  });

  it("isolates tenants: outsiders get 404 through their own org and through ours", async () => {
    await request(app).get(`${wf}/dsrs/${requestId}/workflow`).set(H(dave.token)).expect(404);
    await request(app).get(`/api/v1/organizations/${daveOrg}/privacy-workflow/dsrs/${requestId}/workflow`).set(H(dave.token)).expect(404);
    await request(app).get(`/api/v1/organizations/${daveOrg}/privacy-workflow/dsr-requests`).set(H(dave.token)).expect(200)
      .then((r) => expect(r.body.data).toEqual([]));
  });

  it("runs discovery with an assigned task; assignment email is sent after commit; viewers cannot manage", async () => {
    await call(carol, "post", `/dsrs/${requestId}/tasks`).send({ type: "DISCOVERY", title: "Search CRM" }).expect(403);
    const task = await call(alice, "post", `/dsrs/${requestId}/tasks`).send({ type: "DISCOVERY", title: "Search CRM", systemName: "CRM", assigneeId: bob.userId }).expect(201);
    expect(sentTo(bob.address, "dsr_staff_alert").length).toBeGreaterThan(0);
    await call(alice, "post", `/dsrs/${requestId}/workflow/transition`).send({ to: "DISCOVERY" }).expect(200);
    await call(bob, "patch", `/dsr-tasks/${task.body.id}`).send({ status: "COMPLETED" }).expect(422); // needs a search record first
    await call(bob, "post", `/dsrs/${requestId}/discovery`)
      .send({ taskId: task.body.id, systemName: "CRM", searchCriteriaSummary: "verified email address", result: "DATA_FOUND", recordCountEstimate: 12 }).expect(201);
    await call(bob, "patch", `/dsr-tasks/${task.body.id}`).send({ status: "COMPLETED" }).expect(200);
    await call(alice, "post", `/dsrs/${requestId}/workflow/transition`).send({ to: "FULFILLMENT" }).expect(200);
  });

  it("accepts multipart evidence upload only on the evidence route, with content sniffing", async () => {
    await call(alice, "post", `/dsrs/${requestId}/tasks`).attach("file", PDF, "x.pdf").expect(415);
    await call(alice, "post", `/dsrs/${requestId}/evidence`).field("category", "EXPORT").field("description", "")
      .attach("file", Buffer.from("not a pdf"), { filename: "fake.pdf", contentType: "application/pdf" }).expect(422);
    const ev = await call(alice, "post", `/dsrs/${requestId}/evidence`)
      .field("category", "EXPORT").field("description", "").field("isSubjectDeliverable", "true")
      .attach("file", PDF, { filename: "access-package.pdf", contentType: "application/pdf" }).expect(201);
    evidenceId = ev.body.id;
    expect(ev.body.storageKey).toBeUndefined();
    const dl = await call(bob, "get", `/dsr-evidence/${evidenceId}/download`).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = []; res.on("data", (c: Buffer) => chunks.push(c)); res.on("end", () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    expect(Buffer.compare(dl.body as Buffer, PDF)).toBe(0);
    expect(dl.headers["content-security-policy"]).toContain("sandbox");
  });

  it("enforces reviewer independence and approval separation of duties", async () => {
    for (const key of ["scope_confirmed", "data_compiled", "third_party_redacted", "processing_info", "response_drafted"])
      await call(alice, "patch", `/dsrs/${requestId}/fulfillment/checklist/${key}`).send({ done: true }).expect(200);
    await call(alice, "post", `/dsrs/${requestId}/fulfillment/submit`).send({ completionNotes: "Package compiled from CRM." }).expect(200);
    const self = await call(alice, "post", `/dsrs/${requestId}/fulfillment/review`).send({ verified: true, note: "self check" }).expect(403);
    expect(self.body.error.code).toBe("SEPARATION_OF_DUTIES");
    await call(bob, "post", `/dsrs/${requestId}/fulfillment/review`).send({ verified: true, note: "Reviewed package" }).expect(200);

    const ap = await call(alice, "post", `/dsrs/${requestId}/approvals`).send({ stage: "FINAL_RESPONSE" }).expect(201);
    expect((await call(alice, "post", `/dsr-approvals/${ap.body.id}/decision`).send({ decision: "APPROVE" }).expect(403)).body.error.code).toBe("SEPARATION_OF_DUTIES");
    expect((await call(bob, "post", `/dsr-approvals/${ap.body.id}/decision`).send({ decision: "APPROVE" }).expect(403)).body.error.code).toBe("SEPARATION_OF_DUTIES");
    await call(carol, "post", `/dsr-approvals/${ap.body.id}/decision`).send({ decision: "APPROVE" }).expect(403);
    const decided = await call(erin, "post", `/dsr-approvals/${ap.body.id}/decision`).send({ decision: "APPROVE", note: "OK" }).expect(200);
    expect(decided.body.status).toBe("APPROVED");
    expect(sentTo(alice.address, "dsr_staff_alert").length).toBeGreaterThan(0); // requester told of the decision
    await call(erin, "post", `/dsr-approvals/${ap.body.id}/cancel`).expect(409);
  });

  it("releases the export only after EXPORT_RELEASE approval; notifies the subject without the token", async () => {
    await call(alice, "post", `/dsr-evidence/${evidenceId}/export-grants`).send({}).expect(403);
    const rel = await call(alice, "post", `/dsrs/${requestId}/approvals`).send({ stage: "EXPORT_RELEASE", subjectEntityId: evidenceId }).expect(201);
    await call(erin, "post", `/dsr-approvals/${rel.body.id}/decision`).send({ decision: "APPROVE" }).expect(200);
    const g = await call(alice, "post", `/dsr-evidence/${evidenceId}/export-grants`).send({ ttlHours: 24, maxDownloads: 3 }).expect(201);
    exportToken = g.body.token;
    const notice = sentTo(subjectEmail, "dsr_subject_notice").at(-1)!;
    expect(JSON.stringify(notice)).not.toContain(exportToken);
    const msgs = await call(alice, "get", `/dsrs/${requestId}/messages`).expect(200);
    expect(msgs.body.find((m: { kind: string; deliveryStatus: string }) => m.kind === "STATUS_UPDATE").deliveryStatus).toBe("SENT");
    const grants = await call(alice, "get", `/dsrs/${requestId}/export-grants`).expect(200);
    expect(grants.body[0].tokenHash).toBeUndefined();
  });

  it("authenticates the subject with invite + one-time code, counting failed attempts durably", async () => {
    await call(carol, "post", `/dsrs/${requestId}/portal-invitations`).expect(403);
    await call(alice, "post", `/dsrs/${requestId}/portal-invitations`).expect(201);
    const link = (sentTo(subjectEmail, "dsr_portal_invite").at(-1)!.data as { link: string }).link;
    const invite = new URL(link).hash.replace(/^#token=/, "");
    await request(app).post("/public/v1/dsr-portal/start").send({ invite: invite.slice(0, -2) + "xx" }).expect(404);
    const start = await request(app).post("/public/v1/dsr-portal/start").send({ invite }).expect(201);
    const code = (sentTo(subjectEmail, "dsr_portal_code").at(-1)!.data as { code: string }).code;
    const wrong = code === "000000" ? "111111" : "000000";
    const bad = await request(app).post("/public/v1/dsr-portal/verify").send({ challenge: start.body.challenge, code: wrong }).expect(401);
    expect(bad.body.error.details.attemptsRemaining).toBe(4);
    const ok = await request(app).post("/public/v1/dsr-portal/verify").send({ challenge: start.body.challenge, code }).expect(200);
    await request(app).post("/public/v1/dsr-portal/verify").send({ challenge: start.body.challenge, code }).expect(404); // single use
    const S = { Authorization: `Bearer ${ok.body.session}` };

    const me = await request(app).get("/public/v1/dsr-portal/me").set(S).expect(200);
    expect(me.body.identityVerification).toBe("VERIFIED");
    expect(me.body.downloads).toHaveLength(1);
    expect(JSON.stringify(me.body)).not.toMatch(/REVIEWER_NOTE|Proposed rejection|authorId/);
    const file = await request(app).get(`/public/v1/dsr-portal/downloads/${me.body.downloads[0].grantId}`).set(S)
      .buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on("data", (d: Buffer) => c.push(d)); res.on("end", () => cb(null, Buffer.concat(c))); }).expect(200);
    expect(Buffer.compare(file.body as Buffer, PDF)).toBe(0);
    await request(app).post("/public/v1/dsr-portal/messages").set(S).send({ body: "Thank you, received." }).expect(201);
    const staffView = await call(alice, "get", `/dsrs/${requestId}/messages`).expect(200);
    expect(staffView.body.some((m: { direction: string }) => m.direction === "INBOUND")).toBe(true);

    // A session cannot be re-pointed at another tenant by editing its organization prefix.
    const forged = `${daveOrg}.${(ok.body.session as string).split(".")[1]}`;
    await request(app).get("/public/v1/dsr-portal/me").set({ Authorization: `Bearer ${forged}` }).expect(401);
    // Revoking portal access ends live sessions immediately.
    await call(alice, "post", `/dsrs/${requestId}/portal-access/revoke`).expect(200);
    await request(app).get("/public/v1/dsr-portal/me").set(S).expect(401);
  });

  it("locks a code after five wrong attempts", async () => {
    await call(alice, "post", `/dsrs/${requestId}/portal-invitations`).expect(201);
    const invite = new URL((sentTo(subjectEmail, "dsr_portal_invite").at(-1)!.data as { link: string }).link).hash.replace(/^#token=/, "");
    const start = await request(app).post("/public/v1/dsr-portal/start").send({ invite }).expect(201);
    const code = (sentTo(subjectEmail, "dsr_portal_code").at(-1)!.data as { code: string }).code;
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) await request(app).post("/public/v1/dsr-portal/verify").send({ challenge: start.body.challenge, code: wrong }).expect(401);
    await request(app).post("/public/v1/dsr-portal/verify").send({ challenge: start.body.challenge, code }).expect(429);
  });

  it("completes the request, stops the SLA clock and keeps a verifiable audit chain", async () => {
    await call(alice, "post", `/dsrs/${requestId}/subject-messages`).send({ kind: "COMPLETION_NOTICE", body: "Your access request is complete." }).expect(201);
    const ws = await call(carol, "get", `/dsrs/${requestId}/workflow`).expect(200);
    expect(ws.body.workflow.stage).toBe("RESPONDED");
    expect(ws.body.sla.status).toBe("MET");
    const dl = await request(app).get(`/public/v1/dsr-exports/${exportToken}`).expect(200);
    expect(dl.headers["content-disposition"]).toContain("access-package.pdf");
    await request(app).get(`/public/v1/dsr-exports/${exportToken.slice(0, -3)}abc`).expect(404);
    const v = await call(alice, "get", "/dsr-audit/verify").expect(200);
    expect(v.body.valid).toBe(true);
    expect(v.body.eventsChecked).toBeGreaterThan(20);
    const audit = await call(alice, "get", `/dsrs/${requestId}/audit?limit=500`).expect(200);
    const actions = new Set(audit.body.items.map((a: { action: string }) => a.action));
    for (const a of ["dsr.workflow.initialized", "dsr.approval.decided", "dsr.export.downloaded", "dsr.portal.signed_in", "dsr.portal.code_rejected", "dsr.message.delivery_result"])
      expect(actions.has(a), a).toBe(true);
    expect(JSON.stringify(audit.body)).not.toContain(subjectEmail);
  });

  it("reports SLA compliance and exports a CSV without subject personal data", async () => {
    const rep = await call(carol, "get", "/dsr-workflow/reports/summary").expect(200);
    expect(rep.body.totals.completed).toBe(1);
    expect(rep.body.totals.slaComplianceRate).toBe(100);
    const csv = await call(carol, "get", "/dsr-workflow/reports/workflows.csv").expect(200);
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.text).toContain(requestId);
    expect(csv.text).not.toContain(subjectEmail);
    expect(csv.text).not.toContain("Test Subject");
    const members = await call(carol, "get", "/dsr-workflow/members").expect(200);
    expect(members.body.data.find((m: { userId: string }) => m.userId === erin.userId).approvalStages).toContain("ERASURE_EXECUTION");
  });

  it("escalates overdue work once, even when sweeps run concurrently, and emails stakeholders", async () => {
    const r = await newVerifiedRequest();
    await request(app).post(`/api/v1/organizations/${orgId}/privacy/requests/${r.id}/verification/${r.attemptId}/review`)
      .set(H(bob.token)).send({ decision: "VERIFIED", reviewerNote: "Mailbox confirmed" }).expect(201);
    await call(alice, "post", `/dsrs/${r.id}/workflow`).expect(201);
    const future = new Date(Date.now() + 60 * 86_400_000);
    const before = email.sent.length;
    const [a, b] = await Promise.all([runSlaSweep(future), runSlaSweep(future)]);
    expect(a.errors + b.errors).toBe(0);
    const escalations = await withTenant(db, { organizationId: orgId, userId: alice.userId }, (tx) =>
      tx.dsrEscalation.findMany({ where: { organizationId: orgId, requestId: r.id } }));
    expect(escalations).toHaveLength(1);
    expect(escalations[0]!.level).toBe(3);
    const third = await runSlaSweep(future);
    const after = await withTenant(db, { organizationId: orgId, userId: alice.userId }, (tx) =>
      tx.dsrEscalation.count({ where: { organizationId: orgId, requestId: r.id } }));
    expect(after).toBe(1);
    expect(third.errors).toBe(0);
    expect(email.sent.slice(before).some((m) => m.template === "dsr_staff_alert")).toBe(true);
    const ws = await call(alice, "get", `/dsrs/${r.id}/workflow`).expect(200);
    expect(ws.body.workflow.escalationLevel).toBe(3);
  });
});

import { expect, request as pwRequest, test, type APIRequestContext, type Page } from "@playwright/test";
import { emailLink, PASSWORD, signIn, uniqueEmail } from "./helpers";

/**
 * Full-stack DSR journey in a real browser against the production build (with its CSP), the compiled API,
 * PostgreSQL and Redis. Setup uses the HTTP API directly; the operator and data-subject journeys use the UI.
 */
const API = "http://localhost:4300/api/v1";

async function apiUser(api: APIRequestContext, name: string) {
  const email = uniqueEmail("dsr");
  expect((await api.post(`${API}/auth/register`, { data: { email, password: PASSWORD, displayName: name } })).status()).toBe(202);
  const link = new URL(await emailLink(email, "verify_email"));
  expect((await api.post(`${API}/auth/verify-email`, { data: { token: link.hash.slice(7) } })).status()).toBe(204);
  const login = await api.post(`${API}/auth/login`, { data: { email, password: PASSWORD } });
  const body = (await login.json()) as { accessToken: string; user: { id: string } };
  return { email, token: body.accessToken, id: body.user.id, H: { Authorization: `Bearer ${body.accessToken}` } };
}

function watchConsole(page: Page) {
  const problems: string[] = [];
  page.on("console", (m) => { if (m.type() === "error" && /Content Security Policy|Refused to/i.test(m.text())) problems.push(m.text()); });
  page.on("pageerror", (e) => problems.push(e.message));
  return problems;
}

test("operator runs a DSR and the data subject signs in to the portal", async ({ page, browser }) => {
  const api = await pwRequest.newContext();
  const alice = await apiUser(api, "Alice Operator");
  const bob = await apiUser(api, "Bob Reviewer");
  const org = (await (await api.post(`${API}/organizations`, { headers: alice.H, data: { name: "E2E DSR Org", slug: `e2e-dsr-${Date.now()}`, dataRegion: "in" } })).json()) as { id: string };
  await api.post(`${API}/organizations/${org.id}/invitations`, { headers: alice.H, data: { email: bob.email, roleKey: "org_admin" } });
  const inv = new URL(await emailLink(bob.email, "organization_invitation"));
  expect((await api.post(`${API}/invitations/accept`, { headers: bob.H, data: { token: inv.hash.slice(7) } })).status()).toBe(200);
  const wf = `${API}/organizations/${org.id}/privacy-workflow`;
  expect((await api.put(`${wf}/dsr-sla-policies`, { headers: alice.H, data: { requestType: "ACCESS", name: "Access 30 days", responseDays: 30, dayType: "CALENDAR" } })).status()).toBe(200);
  const subject = uniqueEmail("subject");
  const pr = (await (await api.post(`${API}/organizations/${org.id}/privacy/requests`, { headers: alice.H, data: { type: "ACCESS", subjectName: "Pat Subject", subjectEmail: subject, description: "Please send me my data.", identityVerificationRequired: true } })).json()) as { id: string };
  const att = (await (await api.post(`${API}/organizations/${org.id}/privacy/requests/${pr.id}/verification`, { headers: alice.H, data: { method: "EMAIL_CONFIRMATION" } })).json()) as { id: string };
  expect((await api.post(`${API}/organizations/${org.id}/privacy/requests/${pr.id}/verification/${att.id}/review`, { headers: bob.H, data: { decision: "VERIFIED", reviewerNote: "Mailbox confirmed" } })).status()).toBe(201);

  // ---- Operator UI
  const staffProblems = watchConsole(page);
  await signIn(page, alice.email);
  await page.goto(`/o/${org.id}/dsr`);
  await expect(page.getByRole("heading", { name: "DSR Management" })).toBeVisible();
  const row = page.getByRole("row", { name: /Pat Subject/ });
  await expect(row.getByText("Verified")).toBeVisible();
  await row.getByRole("button", { name: "Start workflow" }).click();
  await expect(page.getByRole("heading", { name: /Pat Subject · Access/ })).toBeVisible();
  await expect(page.getByText("Readiness")).toBeVisible();
  await expect(page.getByText(/days left/).first()).toBeVisible();

  await page.screenshot({ path: "test-results/dsr-workspace.png", fullPage: true });
  await page.getByRole("tab", { name: "Tasks & discovery" }).click();
  await page.getByLabel("Title").fill("Search CRM records");
  await page.getByLabel("System", { exact: true }).first().fill("CRM");
  await page.getByLabel("Assignee").selectOption(bob.id);
  await page.getByRole("button", { name: "Create task" }).click();
  await expect(page.getByRole("row", { name: /Search CRM records/ })).toBeVisible();

  await page.getByRole("tab", { name: "Communication" }).click();
  await page.getByRole("button", { name: "Invite subject" }).click();
  await expect(page.getByText("Portal invitation emailed to the subject.")).toBeVisible();

  // ---- Data-subject portal (separate browser context: no staff session or cookies)
  const subjectCtx = await browser.newContext();
  const portal = await subjectCtx.newPage();
  const portalProblems = watchConsole(portal);
  const link = new URL(await emailLink(subject, "dsr_portal_invite"));
  await portal.goto(link.pathname + link.hash);
  await expect.poll(() => new URL(portal.url()).hash).toBe(""); // invite removed from the address bar
  await portal.getByRole("button", { name: "Email me a code" }).click();
  await expect(portal.getByText(/We emailed a 6-digit code/)).toBeVisible();
  await portal.getByLabel("6-digit code").fill(await emailLink(subject, "dsr_portal_code"));
  await portal.getByRole("button", { name: "Sign in" }).click();
  await expect(portal.getByRole("heading", { name: "E2E DSR Org" })).toBeVisible();
  await expect(portal.getByText("Received and verified")).toBeVisible();
  await portal.getByLabel("Reply").fill("Thanks, I am waiting for the files.");
  await portal.getByRole("button", { name: "Send message" }).click();
  await expect(portal.getByText("Your message was sent.")).toBeVisible();
  await portal.screenshot({ path: "test-results/dsr-portal.png", fullPage: true });
  expect(await portal.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
  expect((await subjectCtx.cookies()).length).toBe(0);

  // ---- Operator sees the reply; reports and policies render
  await page.getByRole("tab", { name: "Overview & SLA" }).click();
  await page.getByRole("tab", { name: "Communication" }).click();
  await expect(page.getByText("Thanks, I am waiting for the files.")).toBeVisible();
  await page.getByRole("button", { name: "Close request" }).click();
  await page.getByRole("tab", { name: "Reports" }).click();
  await expect(page.getByText("Avg. days to respond")).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  expect((await download).suggestedFilename()).toMatch(/^dsr-workflows-.*\.csv$/);
  await page.getByRole("tab", { name: "SLA policies" }).click();
  await expect(page.getByRole("cell", { name: "Access 30 days" })).toBeVisible();

  expect(staffProblems, "staff console").toEqual([]);
  expect(portalProblems, "portal console").toEqual([]);
  await subjectCtx.close();
  await api.dispose();
});

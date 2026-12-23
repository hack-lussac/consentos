import { expect, test } from "@playwright/test";
import { registerAndVerify, signIn, uniqueEmail } from "./helpers";

/**
 * The first-run journey of a brand-new organization: setup steps tell the truth, and every page opens
 * without a failed request or an error message. These catch the kind of bug a unit test cannot, such as
 * a step that says "Done" when nothing has happened.
 */
test.describe.configure({ mode: "serial" });

const admin = { email: uniqueEmail("flow"), name: "Fiona Flow" };
let orgUrl = "";

const PAGES = [
  "", "/start", "/dashboard", "/onboarding", "/websites", "/cookies", "/cookie-audit", "/cookie-policy", "/cookie-vendors",
  "/dpdp", "/dpdp/notice", "/dpdp/retention", "/dpdp/guardians", "/dpdp/consent-managers", "/dpdp/scan",
  "/banner", "/banner-analytics", "/iab", "/consent", "/privacy", "/dsr", "/privacy-templates", "/person-report",
  "/vendors", "/vendor-risk", "/vendor-risk-report", "/breaches", "/breach-alerts", "/data-discovery", "/data-map-report",
  "/compliance", "/compliance/posture", "/compliance-tasks", "/compliance-report", "/training", "/audit-pack", "/automation",
  "/integrations", "/data-connections", "/developer", "/plan", "/members", "/roles", "/access", "/audit",
];

test("a new organization opens its setup guide", async ({ page }) => {
  await registerAndVerify(page, admin.email, admin.name);
  await signIn(page, admin.email);
  await page.getByLabel("Name", { exact: true }).fill(`Flow Shop ${Date.now()}`);
  await page.getByRole("button", { name: "Create organization" }).click();
  await expect(page).toHaveURL(/\/o\/[0-9a-f-]{36}\/onboarding$/);
  orgUrl = new URL(page.url()).pathname.replace(/\/onboarding$/, "");
});

test("setup steps that need a website are not marked Done before there is one", async ({ page }) => {
  await signIn(page, admin.email);
  await page.goto(`${orgUrl}/onboarding`);
  const steps = page.getByRole("navigation", { name: "Onboarding steps" });
  await expect(steps).toBeVisible();
  await expect(steps.getByRole("listitem").filter({ hasText: "Add the website" })).toContainText("(To do)");
  for (const title of ["Put the code on the site", "Check the cookies", "Go live"]) {
    const item = steps.getByRole("listitem").filter({ hasText: title });
    await expect(item, `${title} must not be Done without a website`).not.toContainText("(Done)");
  }
});

test("every page opens for a new organization with no failed requests and no error message", async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page, admin.email);
  const failed: string[] = [];
  const crashes: string[] = [];
  page.on("response", (r) => {
    const u = r.url();
    if (u.includes("/api/") && r.status() >= 400 && !/auth\/refresh/.test(u)) failed.push(`${r.status()} ${new URL(u).pathname}`);
  });
  page.on("pageerror", (e) => crashes.push(e.message));
  const problems: string[] = [];
  for (const path of PAGES) {
    failed.length = 0;
    crashes.length = 0;
    await page.goto(`${orgUrl}${path}`);
    await page.locator("main").waitFor();
    await page.waitForLoadState("networkidle");
    const heading = (await page.locator("main h1:visible").count()) > 0; // some pages also hold a print-only title
    const text = await page.locator("main").innerText();
    const shown = /unexpected error|something went wrong|could not be loaded/i.test(text);
    if (failed.length || crashes.length || shown || !heading) problems.push(`${path || "/"}: ${[...new Set(failed)].join(", ")} ${crashes.join("; ")} ${shown ? "error message shown" : ""} ${heading ? "" : "no heading"}`.trim());
  }
  expect(problems, "pages with a failed request, a script error or an error message").toEqual([]);
});

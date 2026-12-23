import { expect, test } from "@playwright/test";
import { emailLink, PASSWORD, registerAndVerify, signIn, totp, uniqueEmail } from "./helpers";

test.describe.configure({ mode: "serial" });

const admin = { email: uniqueEmail("admin"), name: "Asha Admin" };
const member = { email: uniqueEmail("member"), name: "Vikram Viewer" };
let orgUrl = "";

test("admin registers, verifies email, signs in and creates an organization", async ({ page }) => {
  if (process.env.SCREENSHOT_DIR) {
    await page.setViewportSize({ width: 390, height: 780 });
    await page.goto("/login");
    await page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/login-mobile.png` });
    await page.setViewportSize({ width: 1280, height: 720 });
  }
  await registerAndVerify(page, admin.email, admin.name);
  await signIn(page, admin.email);
  await expect(page.getByRole("heading", { name: "Your organizations" })).toBeVisible();
  await expect(page.getByText("You’re not in any organization yet")).toBeVisible();
  await page.getByLabel("Name", { exact: true }).fill(`Acme Privacy ${Date.now()}`);
  await page.getByLabel("Data region").selectOption("eu");
  await page.getByRole("button", { name: "Create organization" }).click();
  // A new organization opens its setup guide.
  await expect(page).toHaveURL(/\/o\/[0-9a-f-]{36}\/onboarding$/);
  await expect(page.getByRole("combobox", { name: "Switch organization" })).toBeVisible();
  orgUrl = new URL(page.url()).pathname.replace(/\/onboarding$/, "");
  expect(orgUrl).toMatch(/^\/o\/[0-9a-f-]{36}$/);
});

test("admin invites a colleague as Viewer; they register and join through the email link", async ({
  page,
  browser,
}) => {
  await signIn(page, admin.email);
  await page.goto(`${orgUrl}/members`);
  await page.getByLabel("Email").fill(member.email);
  await page.getByLabel("Role", { exact: true }).selectOption("viewer");
  await page.getByRole("button", { name: "Send invitation" }).click();
  await expect(page.getByText(`Invitation sent to ${member.email}.`)).toBeVisible();
  await expect(page.getByRole("table", { name: "Pending invitations" })).toContainText(member.email);

  const ctx = await browser.newContext();
  const p2 = await ctx.newPage();
  await registerAndVerify(p2, member.email, member.name);
  const invite = new URL(await emailLink(member.email, "organization_invitation"));
  await p2.goto(invite.pathname + invite.hash); // not signed in yet: redirected to sign in, link preserved
  await expect(p2.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await p2.getByLabel("Email").fill(member.email);
  await p2.getByLabel("Password").fill(PASSWORD);
  await p2.getByRole("button", { name: "Sign in" }).click();
  await expect(p2.getByRole("heading", { name: "Join an organization" })).toBeVisible();
  await p2.getByRole("button", { name: "Accept invitation" }).click();
  await expect(p2).toHaveURL(/\/o\/[0-9a-f-]{36}/);
  await expect(p2.getByRole("combobox", { name: "Switch organization" })).toBeVisible(); // joined; the next test checks what a Viewer can do
  await ctx.close();
});

test("a Viewer sees no admin controls AND the server refuses admin actions directly", async ({ page, request }) => {
  await signIn(page, member.email);
  await expect(page.getByRole("heading", { name: "Your organizations" })).toBeVisible();
  await page.goto(`${orgUrl}/members`);
  await expect(page.getByRole("table", { name: "Members" })).toContainText(admin.name);
  await expect(page.getByRole("button", { name: "Send invitation" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Audit log" })).toHaveCount(0);

  // Hiding a button is not access control: call the API directly with the viewer's own token.
  const login = await request.post("/api/v1/auth/login", { data: { email: member.email, password: PASSWORD } });
  const token = (await login.json()).accessToken as string;
  const orgId = orgUrl.split("/")[2];
  const res = await request.post(`/api/v1/organizations/${orgId}/invitations`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { email: uniqueEmail("x"), roleKey: "org_admin" },
  });
  expect(res.status()).toBe(403);
});

test("admin changes the member's role; it appears in the audit ledger and the chain verifies", async ({ page }) => {
  await signIn(page, admin.email);
  await page.goto(`${orgUrl}/members`);
  await page.getByLabel(`Role for ${member.name}`).selectOption("auditor");
  await page.goto(`${orgUrl}/audit`);
  const entries = page.getByRole("list", { name: "Audit entries" });
  await expect(entries).toContainText("Changed a member’s role");
  await expect(entries).toContainText("Accepted an invitation");
  await expect(entries).toContainText("Created the organization");
  await page.getByRole("button", { name: "Verify chain" }).click();
  await expect(page.getByTestId("chain-verdict")).toHaveText(/Chain intact: 4 entries verified/);
  if (process.env.SCREENSHOT_DIR) {
    await page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/audit.png`, fullPage: true });
    await page.goto(`${orgUrl}/members`);
    await expect(page.getByRole("table", { name: "Members" })).toBeVisible();
    await page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/members.png`, fullPage: true });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(`${orgUrl}/audit`);
    await expect(page.getByRole("list", { name: "Audit entries" })).toBeVisible();
    await page.screenshot({ path: `${process.env.SCREENSHOT_DIR}/audit-dark.png`, fullPage: true });
  }
});

test("session survives a reload (HttpOnly refresh cookie) and nothing is kept in web storage", async ({ page }) => {
  await signIn(page, admin.email);
  await expect(page.getByRole("heading", { name: "Your organizations" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Your organizations" })).toBeVisible();
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
  const cookies = await page.context().cookies();
  const rt = cookies.find((c) => c.name === "__Host-cos_rt");
  expect(rt?.httpOnly).toBe(true);
  expect(rt?.sameSite).toBe("Strict");
  expect(await page.evaluate(() => document.cookie)).not.toContain("cos_rt"); // invisible to page scripts
});

test("admin enables two-step sign-in, then signing in requires a code", async ({ page }) => {
  await signIn(page, admin.email);
  await page.goto("/settings/security");
  await page.getByLabel("Confirm your password").fill(PASSWORD);
  await page.getByRole("button", { name: "Set up two-step sign-in" }).click();
  await expect(page.getByRole("img", { name: "QR code for your authenticator app" })).toBeVisible();
  const secret = (await page.getByTestId("mfa-secret").textContent())!.trim();
  await page.getByLabel("Code from the app").fill(totp(secret));
  await page.getByRole("button", { name: "Turn on" }).click();
  await expect(page.getByRole("list", { name: "Recovery codes" }).getByRole("listitem")).toHaveCount(10);

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible(); // wait for sign-out to finish, as a person would
  // The server-side session must really be gone: a reload must not restore it from the refresh cookie.
  await expect
    .poll(async () =>
      (
        await page.request.post("/api/v1/auth/refresh", {
          headers: { "X-CSRF-Intent": "1", Origin: "http://localhost:5173" },
        })
      ).status(),
    )
    .toBe(401);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await signIn(page, admin.email);
  await expect(page.getByRole("heading", { name: "Confirm it’s you" })).toBeVisible();
  await page.getByLabel("Authentication code").fill(totp(secret, Date.now() + 30_000)); // next step: unused
  await page.getByRole("button", { name: "Verify" }).click();
  // Signed in: you go back to the page you were on (Security) or to your organizations.
  await expect(page.getByRole("heading", { name: /Your organizations|Security/ }).first()).toBeVisible();
});

test("the built app is served with a strict CSP and runs without a single violation", async ({ page }) => {
  const violations: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy|Refused to/i.test(m.text())) violations.push(m.text());
  });
  const res = await page.goto("/login");
  const csp = res!.headers()["content-security-policy"];
  expect(csp).toContain("script-src 'self'");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).not.toMatch(/unsafe-inline|unsafe-eval|\*/);
  expect(res!.headers()["x-frame-options"]).toBe("DENY");
  // Exercise fonts, styles, the API and the QR-code image under the policy.
  await signIn(page, member.email);
  await page.goto("/settings/security");
  await page.getByLabel("Confirm your password").fill(PASSWORD);
  await page.getByRole("button", { name: "Set up two-step sign-in" }).click();
  await expect(page.getByRole("img", { name: "QR code for your authenticator app" })).toBeVisible();
  expect(await page.evaluate(() => document.fonts.check('16px "Public Sans"'))).toBe(true);
  expect(violations).toEqual([]);
});

test("changing the password from the Security page signs out other sessions", async ({ page, browser }) => {
  const other = await browser.newContext();
  const p2 = await other.newPage();
  await signIn(p2, member.email);
  await signIn(page, member.email);
  await page.goto("/settings/security");
  await page.getByLabel("Current password").fill(PASSWORD);
  await page.getByLabel("New password").fill("marmalade-skyline-42"); // gitleaks:allow -- test fixture
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText("Password changed. Your other sessions were signed out.")).toBeVisible();
  await p2.reload();
  await expect(p2.getByRole("heading", { name: "Sign in" })).toBeVisible(); // the other browser lost its session
  await other.close();
});

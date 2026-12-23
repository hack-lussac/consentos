import { createPublicKey, randomBytes, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { registerAndVerify, signIn, uniqueEmail } from "./helpers";

test.describe.configure({ mode: "serial" });

const SHOP = "https://shop.example.test";
const admin = { email: uniqueEmail("consent-admin"), name: "Priya Privacy" };
const visitor = randomBytes(18).toString("base64url");
let orgUrl = "";
let publicKey = "";

test("admin sets up a website and purposes", async ({ page }) => {
  await registerAndVerify(page, admin.email, admin.name);
  await signIn(page, admin.email);
  await page.getByLabel("Name", { exact: true }).fill(`Demo Shop ${Date.now()}`);
  await page.getByRole("button", { name: "Create organization" }).click();
  // A new organization opens its setup guide.
  await expect(page).toHaveURL(/\/o\/[0-9a-f-]{36}\/onboarding$/);
  orgUrl = new URL(page.url()).pathname.replace(/\/onboarding$/, "");

  // One step: the website address. The purposes (analytics, advertising, preferences) are created automatically.
  await page.goto(`${orgUrl}/websites`);
  await page.getByLabel("Website address").fill(SHOP);
  await page.getByLabel("Name (optional)").fill("Demo shop");
  await page.getByRole("button", { name: "Add website" }).click();
  const key = page.getByText(/cos_pk_[\w-]+/).first();
  await expect(key).toBeVisible();
  publicKey = (await key.textContent())!.match(/cos_pk_[\w-]+/)![0];
});

test("the website records a visitor's choices; other origins are refused", async ({ request }) => {
  const body = {
    subjectRef: visitor,
    decisions: [
      { purpose: "analytics", action: "grant" },
    ],
    jurisdiction: "IN",
  };
  const ok = await request.post(`/public/v1/w/${publicKey}/consents`, { headers: { Origin: SHOP }, data: body });
  expect(ok.status()).toBe(201);
  const bad = await request.post(`/public/v1/w/${publicKey}/consents`, {
    headers: { Origin: "https://evil.example" },
    data: body,
  });
  expect(bad.status()).toBe(403);
});

test("admin finds the visitor, withdraws consent, and downloads a receipt that verifies offline", async ({
  page,
  request,
}) => {
  const violations: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy|Refused to/i.test(m.text())) violations.push(m.text());
  });
  await signIn(page, admin.email);
  await page.goto(`${orgUrl}/consent`);
  await page.getByLabel("Kind of ID").selectOption("visitor");
  await page.locator("input[name=consent-subject-ref]").fill(visitor);
  await page.getByRole("button", { name: "Search", exact: true }).click();
  const current = page.getByRole("table", { name: "This person’s current consent" });
  await expect(current.getByRole("row", { name: /Analytics/ })).toContainText("Agreed");

  page.once("dialog", (d) => void d.accept()); // "Withdraw this person’s consent for every purpose?"
  await page.getByRole("button", { name: "Withdraw all consent" }).click();
  await expect(page.getByText(/Consent withdrawn for every purpose/)).toBeVisible();
  await expect(current.getByRole("row", { name: /Analytics/ })).toContainText("Withdrew");

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download signed receipt" }).click();
  const jws = readFileSync(await (await download).path(), "utf8");
  const [h, p, s] = jws.split(".");
  const jwks = await (await request.get("/public/v1/receipt-keys")).json();
  const key = createPublicKey({ key: jwks.keys[0], format: "jwk" });
  expect(verify(null, Buffer.from(`${h}.${p}`), key, Buffer.from(s!, "base64url"))).toBe(true); // offline Ed25519 check
  const payload = JSON.parse(Buffer.from(p!, "base64url").toString());
  expect(
    Object.fromEntries(payload.consents.map((c: { purpose: string; status: string }) => [c.purpose, c.status])),
  ).toEqual({ analytics: "withdrawn" });

  await page.getByRole("button", { name: "Check", exact: true }).first().click();
  await expect(page.getByText(/Intact: \d+ records checked/)).toBeVisible();
  expect(violations).toEqual([]);
});

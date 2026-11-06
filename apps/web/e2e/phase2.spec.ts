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
  await expect(page.getByText(/Data stored in/)).toBeVisible();
  orgUrl = new URL(page.url()).pathname;

  await page.getByRole("link", { name: "Websites" }).click();
  await page.getByLabel("Website name").fill("Demo shop");
  await page.getByLabel("Website addresses").fill(SHOP);
  await page.getByRole("button", { name: "Add website" }).click();
  await expect(page.getByText("Website “Demo shop” added.")).toBeVisible();
  publicKey = (await page.getByTestId("public-key").textContent())!.trim();
  expect(publicKey).toMatch(/^cos_pk_/);

  await page.getByRole("link", { name: "Purposes" }).click();
  for (const [name, text, essential] of [
    ["Necessary", "Keeps your basket and sign-in working.", true],
    ["Analytics", "Counts visits so we can improve the shop.", false],
  ] as const) {
    await page.getByLabel("Name", { exact: true }).fill(name);
    await page.getByLabel("Short description").fill(`${name} cookies`);
    await page.getByLabel("Legal basis").selectOption(essential ? "contract" : "consent");
    await page.getByLabel("Text people will see").fill(text);
    if (essential) await page.getByLabel(/Strictly necessary/).check();
    await page.getByRole("button", { name: "Create purpose" }).click();
    await expect(page.getByText(`Purpose “${name}” created.`)).toBeVisible();
  }
});

test("the website records a visitor's choices; other origins are refused", async ({ request }) => {
  const body = {
    subjectRef: visitor,
    decisions: [
      { purpose: "necessary", action: "grant" },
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
  await page.goto(`${orgUrl}/consent/records`);
  await page.getByLabel("Person’s ID").fill(visitor);
  await page.getByLabel("ID type").selectOption("visitor");
  await page.getByRole("button", { name: "Look up" }).click();
  const current = page.getByRole("table", { name: "Current consent" });
  await expect(current.getByRole("row", { name: /Analytics/ })).toContainText("Given");
  await expect(page.getByRole("list", { name: "Consent history" }).getByRole("listitem")).toHaveCount(2);

  await page.getByRole("button", { name: "Withdraw Analytics" }).click();
  await expect(page.getByText("Consent withdrawn.")).toBeVisible();
  await expect(current.getByRole("row", { name: /Analytics/ })).toContainText("Withdrawn");
  await expect(current.getByRole("row", { name: /Necessary/ })).toContainText("Given");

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
  ).toEqual({ necessary: "granted", analytics: "withdrawn" });

  await page.goto(`${orgUrl}/consent`);
  await expect(page.getByTestId("current-granted")).toHaveText("1");
  await expect(page.getByTestId("current-withdrawn")).toHaveText("1");
  await expect(page.getByRole("img", { name: /Decisions per day/ })).toBeVisible();

  await page.goto(`${orgUrl}/consent/websites`);
  await page.getByRole("button", { name: "Verify records" }).click();
  await expect(page.getByTestId("website-chain")).toHaveText("Intact: 3 decisions verified.");
  expect(violations).toEqual([]);
});

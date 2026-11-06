import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";

const EMAIL_LOG = process.env.E2E_EMAIL_LOG ?? "/tmp/consentos-e2e-api.err";
export const PASSWORD = "tangerine-bicycle-77"; // gitleaks:allow -- test fixture, not a credential

/** Latest link of a given kind sent to `to` (console email transport writes them to the API's stderr). */
export async function emailLink(
  to: string,
  template: "verify_email" | "organization_invitation" | "password_reset" | "dsr_portal_invite" | "dsr_portal_code",
): Promise<string> {
  for (let i = 0; i < 40; i++) {
    const lines = readFileSync(EMAIL_LOG, "utf8")
      .split("\n")
      .filter((l) => l.includes(`] ${template} -> ${to}: `));
    if (lines.length) return lines.at(-1)!.split(": ").at(-1)!.trim();
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`no ${template} email for ${to}`);
}

export const uniqueEmail = (p: string) =>
  `${p}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@test.consentos.invalid`;

export async function registerAndVerify(page: Page, email: string, name: string) {
  await page.goto("/register");
  await page.getByLabel("Your name").fill(name);
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  const link = new URL(await emailLink(email, "verify_email"));
  await page.goto(link.pathname + link.hash);
  await expect(page.getByRole("heading", { name: "Email verified" })).toBeVisible();
  expect(new URL(page.url()).hash).toBe(""); // single-use token removed from the address bar
}

export async function signIn(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  // Wait for the outcome (signed in, or the MFA step) before the caller navigates; avoids racing the login request.
  await expect(
    page.getByRole("heading", { name: /Your organizations|Confirm it’s you|Join an organization/ }),
  ).toBeVisible();
}

/** RFC 6238 TOTP, as an authenticator app would compute it. */
export function totp(base32Secret: string, atMs = Date.now()): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0,
    value = 0;
  const bytes: number[] = [];
  for (const ch of base32Secret) {
    value = (value << 5) | alphabet.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(Math.floor(atMs / 30_000)));
  const mac = createHmac("sha1", Buffer.from(bytes)).update(msg).digest();
  const o = mac[19]! & 15;
  return String(
    (((mac[o]! & 127) << 24) | (mac[o + 1]! << 16) | (mac[o + 2]! << 8) | mac[o + 3]!) % 1_000_000,
  ).padStart(6, "0");
}

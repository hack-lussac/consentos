import { describe, expect, it } from "vitest";
import {
  createOrganizationSchema,
  emailSchema,
  loginSchema,
  mfaVerifySchema,
  paginationQuerySchema,
  passwordSchema,
  registerSchema,
  safeText,
  slugSchema,
  updateOrganizationSchema,
  createInvitationSchema,
} from "../src/index.js";

describe("emailSchema", () => {
  it("normalises case and whitespace", () =>
    expect(emailSchema.parse("  Alice@Example.COM ")).toBe("alice@example.com"));
  it("rejects invalid and over-long addresses", () => {
    expect(emailSchema.safeParse("not-an-email").success).toBe(false);
    expect(emailSchema.safeParse(`${"a".repeat(250)}@x.io`).success).toBe(false);
  });
});

describe("passwordSchema (NIST 800-63B)", () => {
  it("accepts long passphrases with spaces and unicode, no composition rules", () => {
    expect(passwordSchema.safeParse("correct horse battery staple").success).toBe(true);
    expect(passwordSchema.safeParse("पासवर्ड-सुरक्षित-है").success).toBe(true);
  });
  it("rejects too short, too long, whitespace-only, and repetitive", () => {
    expect(passwordSchema.safeParse("short1!").success).toBe(false);
    expect(passwordSchema.safeParse("a".repeat(129) + "bcd").success).toBe(false);
    expect(passwordSchema.safeParse(" ".repeat(20)).success).toBe(false);
    expect(passwordSchema.safeParse("abababababababab").success).toBe(false);
  });
});

describe("registerSchema", () => {
  const ok = { email: "priya@acme.in", password: "tangerine-bicycle-77", displayName: "Priya" }; // gitleaks:allow -- test fixture, not a credential
  it("accepts valid input", () => expect(registerSchema.safeParse(ok).success).toBe(true));
  it("rejects unknown fields (mass-assignment guard)", () =>
    expect(registerSchema.safeParse({ ...ok, platformRole: "super_admin" }).success).toBe(false));
  it("rejects password containing email local part", () =>
    expect(registerSchema.safeParse({ ...ok, password: "priya-is-the-best-1" }).success).toBe(false));
  it("rejects control characters in display name", () =>
    expect(registerSchema.safeParse({ ...ok, displayName: "Pri\u0000ya" }).success).toBe(false));
});

describe("loginSchema", () => {
  it("does not enforce the creation policy (legacy passwords) but bounds length", () => {
    expect(loginSchema.safeParse({ email: "a@b.co", password: "short" }).success).toBe(true);
    expect(loginSchema.safeParse({ email: "a@b.co", password: "x".repeat(129) }).success).toBe(false);
  });
});

describe("mfaVerifySchema", () => {
  it("requires exactly one of code or recoveryCode", () => {
    expect(mfaVerifySchema.safeParse({ code: "123456" }).success).toBe(true);
    expect(mfaVerifySchema.safeParse({ recoveryCode: "ABCDE-FGH23" }).success).toBe(true);
    expect(mfaVerifySchema.safeParse({}).success).toBe(false);
    expect(mfaVerifySchema.safeParse({ code: "123456", recoveryCode: "ABCDE-FGH23" }).success).toBe(false);
    expect(mfaVerifySchema.safeParse({ code: "12345a" }).success).toBe(false);
  });
});

describe("slugSchema", () => {
  it.each(["acme", "acme-india", "a1b"])("accepts %s", (s) => expect(slugSchema.safeParse(s).success).toBe(true));
  it.each(["ab", "-acme", "acme-", "ac--me", "admin", "Acme Corp", "a".repeat(49), "acme_in"])("rejects %s", (s) =>
    expect(slugSchema.safeParse(s).success).toBe(false),
  );
  it("lower-cases", () => expect(slugSchema.parse("ACME")).toBe("acme"));
});

describe("organizations", () => {
  it("requires a known data region", () => {
    expect(createOrganizationSchema.safeParse({ name: "Acme", slug: "acme", dataRegion: "in" }).success).toBe(true);
    expect(createOrganizationSchema.safeParse({ name: "Acme", slug: "acme", dataRegion: "cn" }).success).toBe(false);
  });
  it("does not allow changing data region after creation", () => {
    expect(updateOrganizationSchema.safeParse({ dataRegion: "eu" }).success).toBe(false);
    expect(updateOrganizationSchema.safeParse({}).success).toBe(false);
  });
  it("invitation role must be a system role or custom:slug", () => {
    expect(createInvitationSchema.safeParse({ email: "a@b.co", roleKey: "auditor" }).success).toBe(true);
    expect(createInvitationSchema.safeParse({ email: "a@b.co", roleKey: "custom:legal-team" }).success).toBe(true);
    expect(createInvitationSchema.safeParse({ email: "a@b.co", roleKey: "super_admin" }).success).toBe(false);
  });
});

describe("pagination & text", () => {
  it("coerces and bounds limit", () => {
    expect(paginationQuerySchema.parse({}).limit).toBe(25);
    expect(paginationQuerySchema.parse({ limit: "50" }).limit).toBe(50);
    expect(paginationQuerySchema.safeParse({ limit: "1000" }).success).toBe(false);
    expect(paginationQuerySchema.safeParse({ cursor: "abc'; DROP" }).success).toBe(false);
  });
  it("safeText multiline allows newlines but not NUL", () => {
    expect(safeText(50, { multiline: true }).safeParse("line1\nline2").success).toBe(true);
    expect(safeText(50).safeParse("line1\nline2").success).toBe(false);
    expect(safeText(50, { multiline: true }).safeParse("a\u0000b").success).toBe(false);
  });
});

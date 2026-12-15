import { describe, expect, it } from "vitest";
import { PERMISSIONS } from "@consentos/shared-types";
import { normalizeDomain, normalizeHost, PUBLIC_EMAIL_DOMAINS } from "../../src/modules/access/access.service.js";
import { bucketFor, PERIODS } from "../../src/modules/analytics/analytics.service.js";
import { level, screen, SCREENING } from "../../src/modules/records/records.catalog.js";
import { invitationAcceptBody, memberUpdateBody, roleCreateBody, roleUpdateBody } from "../../src/modules/organizations/schemas.js";

describe("access: domain handling", () => {
  it("normalises email domains and hosts", () => {
    expect(normalizeDomain("  @Acme.COM. ")).toBe("acme.com");
    expect(normalizeHost("HTTPS://Privacy.Acme.com:8443/path?x=1#y")).toBe("privacy.acme.com");
    expect(normalizeHost("privacy.acme.com.")).toBe("privacy.acme.com");
  });
  it("knows common public mail providers", () => {
    for (const d of ["gmail.com", "outlook.com", "yahoo.co.in", "proton.me"]) expect(PUBLIC_EMAIL_DOMAINS.has(d)).toBe(true);
    expect(PUBLIC_EMAIL_DOMAINS.has("acme.com")).toBe(false);
  });
});

describe("analytics: reporting periods", () => {
  it("offers 7, 30, 90 and 365 days", () => expect([...PERIODS]).toEqual([7, 30, 90, 365]));
  it("picks day, week or month buckets by length", () => {
    expect(bucketFor(7)).toBe("day");
    expect(bucketFor(30)).toBe("day");
    expect(bucketFor(90)).toBe("week");
    expect(bucketFor(365)).toBe("month");
  });
});

describe("records: DPIA screening and risk level", () => {
  const none = Object.fromEntries(SCREENING.map((q) => [q.key, false])) as Parameters<typeof screen>[0];
  it("needs nothing when no question is ticked", () => expect(screen(none, false).result).toBe("NOT_NEEDED"));
  it("recommends one when a single flag is ticked", () => expect(screen({ ...none, newTech: true }, false).result).toBe("RECOMMENDED"));
  it("requires one for two flags, children, or profiling with automatic decisions", () => {
    expect(screen({ ...none, sensitive: true, largeScale: true }, false).result).toBe("REQUIRED");
    expect(screen({ ...none, children: true }, false).result).toBe("REQUIRED");
    expect(screen({ ...none, decisions: true, profiling: true }, false).result).toBe("REQUIRED");
  });
  it("always requires one for a Significant Data Fiduciary and says why", () => {
    const r = screen(none, true);
    expect(r.result).toBe("REQUIRED");
    expect(r.reasons[0]).toMatch(/Significant Data Fiduciary/);
  });
  it("scores risk levels at the documented thresholds", () => {
    expect(level(7)).toBe("LOW");
    expect(level(8)).toBe("MEDIUM");
    expect(level(14)).toBe("MEDIUM");
    expect(level(15)).toBe("HIGH");
  });
});

describe("organizations: request validation", () => {
  const good = { key: "custom:auditors", name: "Auditors", permissions: [PERMISSIONS[0]] };
  it("accepts a well-formed custom role", () => expect(roleCreateBody.safeParse(good).success).toBe(true));
  it("rejects built-in style keys, empty permissions and unknown fields", () => {
    expect(roleCreateBody.safeParse({ ...good, key: "owner" }).success).toBe(false);
    expect(roleCreateBody.safeParse({ ...good, permissions: [] }).success).toBe(false);
    expect(roleCreateBody.safeParse({ ...good, isAdmin: true }).success).toBe(false);
    expect(roleCreateBody.safeParse({ ...good, permissions: ["not:a:permission"] }).success).toBe(false);
  });
  it("refuses empty updates", () => {
    expect(roleUpdateBody.safeParse({}).success).toBe(false);
    expect(memberUpdateBody.safeParse({}).success).toBe(false);
    expect(memberUpdateBody.safeParse({ status: "suspended" }).success).toBe(true);
    expect(memberUpdateBody.safeParse({ status: "deleted" }).success).toBe(false);
  });
  it("checks the invitation token shape", () => {
    expect(invitationAcceptBody.safeParse({ token: "nope" }).success).toBe(false);
    const ok = `01a24c18-bb44-75e9-a33b-d75e7f824f59.${"A".repeat(43)}`;
    expect(invitationAcceptBody.safeParse({ token: ok }).success).toBe(true);
  });
});

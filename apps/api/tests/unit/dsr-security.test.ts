import { describe, expect, it } from "vitest";
import { safePath } from "../../src/common/logger.js";
import { isMultipartAllowed } from "../../src/middleware/require-json.js";
import { validateEvidenceFile } from "../../src/modules/privacy/dsr-workflow/domain/evidencePolicy.js";
import { sanitizeMetadata, toSubjectView } from "../../src/modules/privacy/dsr-workflow/domain/visibility.js";
import { _test as portal } from "../../src/modules/privacy/dsr-workflow/services/portal.service.js";

const ORG = "0190f0a0-0000-7000-8000-000000000001";
const SECRET = "A".repeat(43);

describe("log redaction", () => {
  it("never logs DSR export/portal tokens that appear in a URL path", () => {
    expect(safePath(`/public/v1/dsr-exports/${ORG}.${SECRET}`)).toBe("/public/v1/dsr-exports/[redacted-token]");
    expect(safePath(`/x/${ORG}.${SECRET}?a=1`)).toBe("/x/[redacted-token]");
    // Plain UUID route params stay readable for operations.
    expect(safePath(`/api/v1/organizations/${ORG}/privacy-workflow/dsrs/${ORG}/workflow`)).toContain(ORG);
  });
});

describe("portal tokens", () => {
  it("accepts only <uuid>.<43-char base64url> and normalises the org id", () => {
    expect(portal.parseToken(`${ORG.toUpperCase()}.${SECRET}`)).toEqual({ organizationId: ORG, secret: SECRET });
    for (const bad of [null, 42, "", `${ORG}.short`, `${ORG}.${SECRET}x`, `not-a-uuid.${SECRET}`, `${ORG}.${"A".repeat(42)}!`])
      expect(portal.parseToken(bad)).toBeNull();
  });
  it("binds the one-time code hash to the challenge secret", () => {
    expect(portal.codeHashFor("s1", "123456")).not.toBe(portal.codeHashFor("s2", "123456"));
    expect(portal.codeHashFor("s1", "123456")).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("multipart allow-list", () => {
  it("allows multipart only on the authenticated evidence upload route", () => {
    expect(isMultipartAllowed("POST", `/api/v1/organizations/${ORG}/privacy-workflow/dsrs/${ORG}/evidence`)).toBe(true);
    expect(isMultipartAllowed("PUT", `/api/v1/organizations/${ORG}/privacy-workflow/dsrs/${ORG}/evidence`)).toBe(false);
    expect(isMultipartAllowed("POST", `/api/v1/organizations/${ORG}/privacy-workflow/dsrs/${ORG}/tasks`)).toBe(false);
    expect(isMultipartAllowed("POST", `/api/v1/organizations/${ORG}/privacy-workflow/dsrs/${ORG}/evidence/x`)).toBe(false);
    expect(isMultipartAllowed("POST", `/public/v1/dsr-portal/messages`)).toBe(false);
  });
});

describe("evidence validation", () => {
  const pdf = Buffer.from("%PDF-1.4 test");
  it("rejects disguised content, mismatched extensions, unknown types and path tricks", () => {
    expect(() => validateEvidenceFile({ fileName: "a.pdf", mimeType: "application/pdf", data: Buffer.from("MZ\x90\x00") })).toThrow(/content/);
    expect(() => validateEvidenceFile({ fileName: "a.exe", mimeType: "application/pdf", data: pdf })).toThrow(/extension/);
    expect(() => validateEvidenceFile({ fileName: "a.html", mimeType: "text/html", data: Buffer.from("<script>") })).toThrow(/not allowed/);
    expect(validateEvidenceFile({ fileName: "../../etc/passwd.pdf", mimeType: "application/pdf", data: pdf }).fileName).toBe("passwd.pdf");
  });
});

describe("subject-facing data minimisation", () => {
  it("audit metadata never carries emails or free text", () => {
    const m = sanitizeMetadata({ note: "call me", subjectEmail: "a@b.co", systemName: "CRM", count: 2, free: "x a@b.co y" }) as Record<string, unknown>;
    expect(m).toEqual({ note: "[redacted:7 chars]", subjectEmail: "[redacted:6 chars]", systemName: "CRM", count: 2, free: "x [redacted-email] y" });
  });
  it("the portal view drops internal and reviewer notes and staff identities", () => {
    const now = new Date();
    const view = toSubjectView([
      { id: "1", visibility: "INTERNAL", direction: "INTERNAL", kind: "COMMENT", body: "internal", authorId: "u", authorType: "USER", createdAt: now },
      { id: "2", visibility: "SUBJECT_VISIBLE", direction: "INTERNAL", kind: "REVIEWER_NOTE", body: "reviewer", authorId: "u", authorType: "USER", createdAt: now },
      { id: "3", visibility: "SUBJECT_VISIBLE", direction: "OUTBOUND", kind: "STATUS_UPDATE", body: "hello", authorId: "u", authorType: "USER", createdAt: now },
    ]);
    expect(view).toEqual([{ id: "3", from: "ORGANIZATION", kind: "STATUS_UPDATE", body: "hello", sentAt: now.toISOString() }]);
  });
});

import { afterEach, describe, expect, it } from "vitest";
import { auditPageLimit, lowMemoryMode, scannerInternals } from "../../src/modules/cookies/browser-scanner.js";

const saved = { low: process.env.COOKIE_SCANNER_LOW_MEMORY, pages: process.env.COOKIE_AUDIT_MAX_PAGES };
afterEach(() => {
  if (saved.low === undefined) delete process.env.COOKIE_SCANNER_LOW_MEMORY; else process.env.COOKIE_SCANNER_LOW_MEMORY = saved.low;
  if (saved.pages === undefined) delete process.env.COOKIE_AUDIT_MAX_PAGES; else process.env.COOKIE_AUDIT_MAX_PAGES = saved.pages;
});

describe("browser scanner on small servers", () => {
  it("limits audits to 5 pages in low-memory mode and 50 otherwise, unless set", () => {
    process.env.COOKIE_SCANNER_LOW_MEMORY = "1";
    expect(lowMemoryMode()).toBe(true);
    expect(auditPageLimit()).toBe(5);
    process.env.COOKIE_SCANNER_LOW_MEMORY = "0";
    expect(auditPageLimit()).toBe(50);
    process.env.COOKIE_AUDIT_MAX_PAGES = "3";
    expect(auditPageLimit()).toBe(3);
    process.env.COOKIE_AUDIT_MAX_PAGES = "500";
    expect(auditPageLimit()).toBe(50);
  });

  it("gives Chrome one --disable-features flag (Chrome ignores all but the last) and memory limits when small", () => {
    process.env.COOKIE_SCANNER_LOW_MEMORY = "1";
    const low = scannerInternals.chromiumArgs();
    expect(low.filter((a) => a.startsWith("--disable-features=")).length).toBe(1);
    expect(low).toContain("--renderer-process-limit=1");
    expect(low).toContain("--disable-dev-shm-usage");
    expect(low.find((a) => a.startsWith("--disable-features="))).toContain("DnsOverHttps");
    process.env.COOKIE_SCANNER_LOW_MEMORY = "0";
    const big = scannerInternals.chromiumArgs();
    expect(big).not.toContain("--renderer-process-limit=1");
    expect(big).toContain("--disable-dev-shm-usage");
  });
});

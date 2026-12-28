import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONSENT_MODE_TABLE, analyzeConsentMode, googleIds } from "../../src/modules/dpdp/consent-mode-check.js";

const KEY = "pk_abc123";
const LOADER = `<script src="https://api.example.in/public/v1/c/${KEY}.js"></script>`;
const GA = `<script async src="https://www.googletagmanager.com/gtag/js?id=G-ABC123XYZ"></script><script>gtag('config','G-ABC123XYZ')</script>`;
const run = (head: string, url = "https://shop.example.in/") => analyzeConsentMode(`<html><head>${head}</head><body></body></html>`, url, KEY, ["shop.example.in"]);
const get = (r: ReturnType<typeof run>, code: string) => r.checks.find((c) => c.code === code)!;

describe("analyzeConsentMode", () => {
  it("passes when the snippet is first and plain", () => {
    const r = run(LOADER + GA);
    expect(r.verdict).toBe("READY");
    expect(get(r, "ORDER").status).toBe("PASS"); expect(r.googleIds).toEqual(["G-ABC123XYZ"]);
  });
  it("fails when a Google tag comes first", () => {
    const r = run(GA + LOADER);
    expect(get(r, "ORDER").status).toBe("FAIL"); expect(r.verdict).toBe("PROBLEMS");
  });
  it("fails when the snippet is async, defer or a module", () => {
    for (const attr of ["async", "defer", 'type="module"']) {
      const r = run(`<script ${attr} src="https://api.example.in/public/v1/c/${KEY}.js"></script>` + GA);
      expect(get(r, "SYNC").status).toBe("FAIL");
    }
  });
  it("fails when the snippet is missing, and says the rest cannot be checked", () => {
    const r = run(GA);
    expect(get(r, "LOADER").status).toBe("FAIL"); expect(get(r, "ORDER").status).toBe("INFO"); expect(r.verdict).toBe("PROBLEMS");
  });
  it("does not accept another website's snippet", () => {
    expect(get(run(`<script src="https://api.example.in/public/v1/c/pk_other.js"></script>`), "LOADER").status).toBe("FAIL");
  });
  it("warns about a second set of consent defaults", () => {
    const r = run(LOADER + `<script>gtag('consent', 'default', {ad_storage:'granted'})</script>` + GA);
    expect(get(r, "DEFAULTS").status).toBe("WARN"); expect(r.verdict).toBe("CHECK");
    expect(get(run(LOADER + `<script>window.dataLayer.push(['consent','default',{}])</script>`), "DEFAULTS").status).toBe("WARN");
  });
  it("detects an inline Tag Manager snippet as a Google tag", () => {
    const gtm = `<script>(function(w,d,s,l,i){j.src='https://www.googletagmanager.com/gtm.js?id='+i})(window,document,'script','dataLayer','GTM-ABCD12');</script>`;
    expect(get(run(gtm + LOADER), "ORDER").status).toBe("FAIL");
    expect(get(run(LOADER + gtm), "ORDER").status).toBe("PASS");
  });
  it("warns when the page address is not registered", () => {
    expect(get(run(LOADER, "https://other.example.in/"), "ORIGIN").status).toBe("WARN");
    expect(get(run(LOADER), "ORIGIN").status).toBe("PASS");
  });
  it("is calm about pages with no Google tag", () => {
    const r = run(LOADER); expect(get(r, "GOOGLE").status).toBe("INFO"); expect(r.verdict).toBe("READY");
  });
  it("lists each Google id once", () => { expect(googleIds("G-ABCDEF1 G-ABCDEF1 AW-1234567 GTM-AB12CD")).toEqual(["G-ABCDEF1", "AW-1234567", "GTM-AB12CD"]); });
});

const SDK_DIST = new URL("../../../sdk/dist/consent-mode.js", import.meta.url);
describe("signal table", () => {
  it.skipIf(!existsSync(SDK_DIST))("matches what the SDK really sends", async () => {
    const sdk = (await import(/* @vite-ignore */ SDK_DIST.href)) as { consentModeUpdate: (c: Record<string, boolean>) => Record<string, string> };
    const on = sdk.consentModeUpdate({ FUNCTIONAL: false, ANALYTICS: false, ADVERTISING: true });
    const off = sdk.consentModeUpdate({ FUNCTIONAL: false, ANALYTICS: false, ADVERTISING: false });
    const adv = Object.keys(on).filter((k) => on[k] !== off[k]).sort();
    expect(CONSENT_MODE_TABLE.filter((r) => r.from === "Advertising").map((r) => r.signal).sort()).toEqual(adv);
    expect(CONSENT_MODE_TABLE.map((r) => r.signal).sort()).toEqual(Object.keys(on).sort());
    expect(on.security_storage).toBe("granted");
  });
});

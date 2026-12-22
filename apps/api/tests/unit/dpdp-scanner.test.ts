import { describe, expect, it } from "vitest";
import { band, nextActions, weightedScore } from "../../src/modules/dpdp/dpdp.priority.js";
import { analyzeSite, findPrivacyLink, type Fetched } from "../../src/modules/dpdp/site-scanner.js";

const page = (url: string, html: string, setCookies: string[] = []): Fetched => ({ url, status: 200, html, setCookies });
const status = (r: ReturnType<typeof analyzeSite>, code: string) => r.checks.find((c) => c.code === code)?.status;

describe("risk-weighted DPDP score", () => {
  it("gives full credit for a pass, half for a warning, none for a failure, and skips what doesn't apply", () => {
    expect(weightedScore([{ code: "NOTICE", status: "PASS" }, { code: "CONTACT", status: "FAIL" }])).toBe(60); // 3 of 5
    expect(weightedScore([{ code: "NOTICE", status: "WARN" }])).toBe(50);
    expect(weightedScore([{ code: "NOTICE", status: "NOT_APPLICABLE" }])).toBeNull();
  });
  it("ranks failures of heavy duties first and says how much each fix is worth", () => {
    const a = nextActions([
      { code: "NOTICE_LANGUAGES", status: "WARN", title: "", area: "", ref: "", summary: "" },
      { code: "BREACHES", status: "FAIL", title: "", area: "", ref: "", summary: "late" },
      { code: "CONTACT", status: "FAIL", title: "", area: "", ref: "", summary: "" },
      { code: "NOTICE", status: "PASS", title: "", area: "", ref: "", summary: "" },
    ]);
    expect(a.map((x) => x.code)).toEqual(["BREACHES", "CONTACT", "NOTICE_LANGUAGES"]);
    expect(a[0]).toMatchObject({ priority: "High", status: "FAIL", why: "late" });
    expect(a[0]!.gain).toBeGreaterThan(a[2]!.gain);
  });
  it("names the band", () => {
    expect(band(90).label).toBe("Largely ready");
    expect(band(70).label).toBe("Partly ready");
    expect(band(20).label).toBe("Not ready");
  });
});

describe("website DPDP scan", () => {
  const bad = page("http://shop.example/", `<html><body>
    <script async src="https://www.googletagmanager.com/gtag/js?id=G-ABC"></script>
    <script>gtag('config','G-ABC');</script>
    <script>!function(f){}(window);fbq('init','123');</script>
    <img src="https://www.facebook.com/tr?id=123&ev=PageView" height="1">
    <a href="/terms">Terms</a></body></html>`, ["_ga=GA1.1.1; Path=/", "session=abc; HttpOnly"]);

  it("fails a site with tags and cookies before consent, no banner and no notice", () => {
    const r = analyzeSite(bad, null);
    expect(status(r, "SITE_HTTPS")).toBe("FAIL");
    expect(status(r, "SITE_BANNER")).toBe("FAIL");
    expect(status(r, "SITE_TRACKERS")).toBe("FAIL");
    expect(r.checks.find((c) => c.code === "SITE_TRACKERS")!.details.join(" ")).toMatch(/Meta Pixel/);
    expect(status(r, "SITE_COOKIES")).toBe("FAIL");
    expect(status(r, "SITE_NOTICE_LINK")).toBe("FAIL");
    expect(r.score!).toBeLessThan(30);
    expect(r.actions[0]!.priority).toBe("High");
    expect(r.verdict.label).toBe("Not ready");
  });

  const good = page("https://tea.example/", `<html lang="en"><head><link rel="alternate" hreflang="hi" href="/hi/"></head><body>
    <script src="https://cdn.example/consentos-loader.js" data-consentos></script>
    <script>gtag('consent','default',{ad_storage:'denied',analytics_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'});</script>
    <script type="text/plain" data-consentos-category="analytics" src="https://www.googletagmanager.com/gtag/js?id=G-ABC"></script>
    <a href="/privacy-notice">Privacy notice</a></body></html>`, ["session=abc; HttpOnly; Secure"]);
  const notice = page("https://tea.example/privacy-notice", `<main><h1>Privacy notice</h1>
    <p>This notice is given under the Digital Personal Data Protection Act, 2023.</p>
    <p>You can withdraw your consent at any time from the privacy settings link.</p>
    <p>You may ask for a summary of your personal data, its correction or erasure, nominate a person, and raise a grievance.</p>
    <p>Grievance Officer: Asha Rao, privacy@tea.example. Use our privacy request form.</p>
    <p>You may complain to the Data Protection Board of India.</p>
    <p>We do not knowingly process data of children under 18 without verifiable consent of a parent.</p></main>`);

  it("passes a site with a banner, held tags, Consent Mode v2 and a full DPDP notice", () => {
    const r = analyzeSite(good, notice);
    expect(r.findings.cmp).toBe("ANTIMORA");
    expect(r.findings.consentMode).toBe("v2");
    // The original basics all pass. The deeper checks (headers, forms, notice wording) are covered in dpdp-deep-checks.test.ts.
    const core = r.checks.filter((c) => ["SITE_HTTPS", "SITE_BANNER", "SITE_TRACKERS", "SITE_COOKIES", "SITE_CONSENT_MODE", "SITE_NOTICE_LINK", "SITE_NOTICE_DPDP", "SITE_WITHDRAW", "SITE_RIGHTS", "SITE_BOARD", "SITE_CONTACT", "SITE_LANGUAGES", "SITE_REQUESTS", "SITE_CHILDREN"].includes(c.code));
    expect(core).toHaveLength(14);
    for (const c of core) expect(c.status, `${c.code}: ${c.summary}`).toBe("PASS");
    expect(weightedScore(core)).toBe(100);
  });

  it("finds the privacy link and resolves it", () => {
    expect(findPrivacyLink(good.html, good.url)).toBe("https://tea.example/privacy-notice");
    expect(findPrivacyLink(`<a href="/legal/privacy-policy">Legal</a><a href="/about">About</a>`, "https://x.in/")).toBe("https://x.in/legal/privacy-policy");
    expect(findPrivacyLink(`<a href="mailto:privacy@x.in">privacy</a>`, "https://x.in/")).toBeNull();
  });

  it("warns, not fails, when a consent tool is present but tags aren't held in the page", () => {
    const r = analyzeSite(page("https://a.example/", `<script src="https://consent.cookiebot.com/uc.js"></script><script src="https://connect.facebook.net/en_US/fbevents.js"></script>`), null);
    expect(status(r, "SITE_BANNER")).toBe("PASS");
    expect(status(r, "SITE_TRACKERS")).toBe("WARN");
  });
});

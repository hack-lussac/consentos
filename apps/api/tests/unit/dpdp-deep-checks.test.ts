import { describe, expect, it } from "vitest";
import { analyzeSite, type Fetched } from "../../src/modules/dpdp/site-scanner.js";

const page = (url: string, html: string, setCookies: string[] = [], headers: Fetched["headers"] = {}): Fetched => ({ url, status: 200, html, setCookies, headers });
const st = (r: ReturnType<typeof analyzeSite>, code: string) => r.checks.find((c) => c.code === code)?.status;

const NOTICE_GOOD = `<h1>Privacy Notice</h1><p>Last updated: 4 November 2026. This notice is written under the Digital Personal Data Protection Act, 2023.</p>
<p>The personal data we collect: your name, email and phone. The purpose of use: to deliver orders. We share data with service providers and payment processors.
We retain data for 3 years after your last order. Some tools transfer data outside India. You may withdraw consent at any time by writing to us. You have the right to access a summary, correct, erase,
nominate someone, and raise a grievance. Our Grievance Officer: grievance@shop.in. You may complain to the Data Protection Board of India. Parents or guardians give consent for children under 18.</p>`;

const goodHeaders = { "strict-transport-security": "max-age=31536000; includeSubDomains", "content-security-policy": "default-src 'self'; frame-ancestors 'none'", "x-content-type-options": "nosniff", "referrer-policy": "strict-origin" };

describe("deeper DPDP website checks", () => {
  it("fails an ordinary badly built shop on security, forms and notice content", () => {
    const home = page("https://shop.in/", `<a href="/privacy">Privacy Policy</a>
      <script src="http://cdn.old.example/app.js"></script>
      <form action="http://shop.in/signup" method="post"><input type="email" name="email"><input name="aadhaar_number"><input name="dob">
      <input type="checkbox" name="marketing_optin" checked> Send me offers<button>Join</button></form>`,
      ["sessionid=abc; Path=/", "pref=1; Path=/; Secure"]);
    const notice = page("https://shop.in/privacy", "<p>We care about your privacy.</p>");
    const r = analyzeSite(home, notice, null, { httpRedirect: "none", securityTxt: false });
    expect(st(r, "SITE_HSTS")).toBe("FAIL");
    expect(st(r, "SITE_HTTP_REDIRECT")).toBe("FAIL");
    expect(st(r, "SITE_HEADERS")).toBe("FAIL");
    expect(st(r, "SITE_COOKIE_FLAGS")).toBe("FAIL");
    expect(st(r, "SITE_MIXED")).toBe("FAIL");
    expect(st(r, "SITE_PRECHECKED")).toBe("FAIL");
    expect(st(r, "SITE_FORM_SECURITY")).toBe("FAIL");
    expect(st(r, "SITE_MINIMISATION")).toBe("WARN");
    expect(st(r, "SITE_RETENTION")).toBe("WARN");
    expect(st(r, "SITE_PURPOSE")).toBe("WARN");
    expect(st(r, "SITE_SECURITY_TXT")).toBe("WARN");
    expect(r.score).toBeLessThan(50);
  });

  it("passes a well-built site on every new check it can see", () => {
    const home = page("https://shop.in/", `<a href="/privacy">Privacy Policy</a>
      <form action="/signup" method="post"><input type="email" name="email"><label><input type="checkbox" name="agree_terms"> I agree to the <a href="/privacy">privacy notice</a></label><button>Join</button></form>`,
      ["sid=abc; Path=/; Secure; HttpOnly; SameSite=Lax"], goodHeaders);
    const r = analyzeSite(home, page("https://shop.in/privacy", NOTICE_GOOD), null, { httpRedirect: "https", securityTxt: true });
    for (const c of ["SITE_HSTS", "SITE_HTTP_REDIRECT", "SITE_HEADERS", "SITE_COOKIE_FLAGS", "SITE_MIXED", "SITE_SECURITY_TXT", "SITE_FORMS", "SITE_PRECHECKED", "SITE_FORM_SECURITY", "SITE_MINIMISATION", "SITE_PURPOSE", "SITE_CATEGORIES", "SITE_RETENTION", "SITE_SHARING", "SITE_UPDATED"])
      expect([c, st(r, c)]).toEqual([c, "PASS"]);
    expect(r.score).toBeGreaterThan(70);
  });

  it("does not invent findings: no forms, no cookies, or no test result means not applicable", () => {
    const r = analyzeSite(page("https://shop.in/", "<p>Hello</p>"), null, null, {});
    for (const c of ["SITE_FORMS", "SITE_PRECHECKED", "SITE_FORM_SECURITY", "SITE_MINIMISATION", "SITE_COOKIE_FLAGS", "SITE_HTTP_REDIRECT", "SITE_SECURITY_TXT", "SITE_REJECT", "SITE_TRANSFER", "SITE_AGE_GATE"])
      expect([c, st(r, c)]).toEqual([c, "NOT_APPLICABLE"]);
    expect(st(analyzeSite(page("http://shop.in/", "<p>x</p>"), null), "SITE_HSTS")).toBe("NOT_APPLICABLE");
  });

  it("ignores search boxes and login forms, and flags overseas tools missing from the notice", () => {
    const home = page("https://shop.in/", `<form action="/s"><input type="search" name="q"></form><form action="/login"><input name="user"><input type="password" name="p"></form>
      <script src="https://www.googletagmanager.com/gtag/js?id=G-ABC123"></script>`);
    const r = analyzeSite(home, page("https://shop.in/privacy", "<p>Privacy. We collect information about you for the purpose of service.</p>"), null, {});
    expect(st(r, "SITE_FORMS")).toBe("NOT_APPLICABLE");
    expect(st(r, "SITE_TRANSFER")).toBe("WARN");
    expect(st(r, "SITE_SHARING")).toBe("FAIL");
  });

  it("asks for parental consent wording where a form asks for date of birth", () => {
    const f = `<form action="/join"><input name="email" type="email"><input name="dob" type="date"></form>`;
    expect(st(analyzeSite(page("https://s.in/", f), page("https://s.in/p", "<p>Privacy</p>")), "SITE_AGE_GATE")).toBe("WARN");
    expect(st(analyzeSite(page("https://s.in/", f), page("https://s.in/p", "<p>Parents or guardians give consent.</p>")), "SITE_AGE_GATE")).toBe("PASS");
  });
});

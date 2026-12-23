import { describe, expect, it } from "vitest";
import { alertText, errorDetail, ErrorWatch, routeLabel } from "../../src/common/error-watch.js";
import { healthOf } from "../../src/modules/automation/automation.service.js";

const t0 = new Date("2026-12-23T10:00:00Z");
const at = (m: number) => new Date(t0.getTime() + m * 60_000);

describe("routeLabel", () => {
  it("removes ids so one route counts as one", () => {
    expect(routeLabel("get", "/api/v1/organizations/123e4567-e89b-12d3-a456-426614174000/requests/42?x=1")).toBe("GET /api/v1/organizations/:id/requests/:id");
    expect(routeLabel("POST", "/public/v1/x/[redacted-token]")).toBe("POST /public/v1/x/:id");
  });
});

describe("ErrorWatch", () => {
  it("alerts after 5 errors in 10 minutes, then at most once an hour", () => {
    const w = new ErrorWatch();
    for (let i = 0; i < 4; i++) w.record("GET /a", at(i));
    expect(w.shouldAlert(at(4))).toBe(false);
    w.record("GET /a", at(4));
    expect(w.shouldAlert(at(4))).toBe(true);
    w.record("GET /a", at(5));
    expect(w.shouldAlert(at(6))).toBe(false);
    for (let i = 0; i < 6; i++) w.record("GET /a", at(70 + i));
    expect(w.shouldAlert(at(76))).toBe(true);
  });
  it("forgets errors older than 10 minutes", () => {
    const w = new ErrorWatch();
    for (let i = 0; i < 5; i++) w.record("GET /a", at(0));
    expect(w.summary(at(11)).count).toBe(0);
    expect(w.shouldAlert(at(11))).toBe(false);
  });
  it("names the busiest routes", () => {
    const w = new ErrorWatch();
    w.record("GET /a", at(0)); w.record("GET /b", at(0)); w.record("GET /b", at(1));
    const s = w.summary(at(2));
    expect(s.top).toBe("GET /b");
    expect(errorDetail(s)).toBe("3 server errors in the last 10 minutes. Most on GET /b.");
    expect(alertText(s, "https://x.example").body).toContain("GET /b: 2");
  });
});

describe("health page errors line", () => {
  const base = { now: at(0), dbOk: true, workerAt: at(-1), emailTransport: "resend", publicWebUrl: "https://w.example", publicApiUrl: "https://a.example", scan: { stuck: 0, failing: 0 } };
  const lvl = (e: Parameters<typeof healthOf>[0]["errors"]) => healthOf({ ...base, errors: e }).find((c) => c.key === "errors")?.level;
  it("is absent when nothing was ever recorded", () => expect(lvl(null)).toBeUndefined());
  it("warns for a few recent errors, a problem for many, fine once quiet", () => {
    expect(lvl({ lastAt: at(-5), ok: true, detail: "2 server errors" })).toBe("WARN");
    expect(lvl({ lastAt: at(-5), ok: false, detail: "9 server errors" })).toBe("PROBLEM");
    expect(lvl({ lastAt: at(-45), ok: false, detail: "9 server errors" })).toBe("OK");
  });
});

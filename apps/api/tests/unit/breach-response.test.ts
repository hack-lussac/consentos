import { describe, expect, it } from "vitest";
import { Pdf } from "../../src/common/pdf.js";
import { breachPdf } from "../../src/modules/breaches/response.pdf.js";
import { ACTION_KINDS, ACTION_STATUSES, VENDOR_ROLES } from "../../src/modules/breaches/response.service.js";

const report = {
  generatedAt: "2026-12-22T10:00:00.000Z", organization: "Acme",
  breach: { reference: "BR-2026-0001", title: "Leaked key", description: "A key was exposed.", stage: "REMEDIATING", severity: "HIGH", owner: "Priya", beganAt: null, awareAt: "2026-12-20T10:00:00.000Z", containedAt: null, hoursToContain: null, systems: ["API"], dataCategories: ["Email"], sensitive: false, children: false, peopleEstimate: 120 },
  decision: { reportable: true, reasons: "Personal data of customers was exposed." },
  deadlines: [{ kind: "Board initial", dueAt: "2026-12-21T10:00:00.000Z", originalDueAt: null, extendedBecause: null, metAt: null, waived: false, outcome: "overdue" }],
  notices: [], people: { recorded: 0, told: 0, failed: 0, waiting: 0 }, evidence: [], after: { rootCause: "", mitigation: "", lessons: "" },
  timeline: [{ at: "2026-12-20T10:00:00.000Z", what: "created", by: "Priya" }],
  response: { actions: [{ title: "Rotate the key", kind: "CONTAIN", owner: null, dueAt: null, status: "OPEN", overdue: false }], vendors: [{ name: "Cloud Co", role: "CAUSE", note: "Exposed server" }] },
  gaps: ["1 response action is still open."],
};

describe("breach response", () => {
  it("lists the allowed values", () => {
    expect(ACTION_KINDS).toContain("CONTAIN");
    expect(ACTION_STATUSES).toEqual(["OPEN", "DONE", "WAIVED"]);
    expect(VENDOR_ROLES).toContain("CAUSE");
  });
  it("builds a readable PDF report from a breach report", () => {
    const buf = breachPdf(report as never);
    expect(buf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(buf.toString("latin1")).toContain("%%EOF");
  });
  it("shares the PDF writer with the vendor reports", async () => {
    const vendors = await import("../../src/modules/vendors/pdf.js");
    expect(vendors.Pdf).toBe(Pdf);
  });
});

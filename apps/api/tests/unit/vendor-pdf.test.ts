import { describe, expect, it } from "vitest";
import { Pdf } from "../../src/modules/vendors/pdf.js";
import { norm } from "../../src/modules/vendors/controls.service.js";

describe("vendor PDF writer", () => {
  it("writes a valid multi-page PDF", () => {
    const p = new Pdf("Report", "Prepared today");
    p.h1("Summary");
    p.kpis([{ label: "Vendors", value: "4" }, { label: "Critical", value: "1" }]);
    p.bars([{ label: "High", n: 3 }, { label: "Low", n: 1 }]);
    const rows = Array.from({ length: 120 }, (_, i) => [`Vendor ${i}`, "Low", "Signed"]);
    p.table(["Name", "Risk", "Agreement"], rows, [0.5, 0.25, 0.25]);
    const buf = p.build();
    const s = buf.toString("latin1");
    expect(s.startsWith("%PDF-1.")).toBe(true);
    expect(s.trimEnd().endsWith("%%EOF")).toBe(true);
    expect((s.match(/\/Type \/Page\b/g) ?? []).length).toBeGreaterThan(1);
  });
  it("does not crash on text outside Latin-1 or on empty tables", () => {
    const p = new Pdf("नमस्ते", "日本語");
    p.p("Hello — “quoted” नमस्ते");
    p.table(["A"], [], [1]);
    expect(p.build().length).toBeGreaterThan(200);
  });
});

describe("vendor name matching", () => {
  it("ignores company suffixes and punctuation", () => {
    expect(norm("Acme Pvt. Ltd.")).toBe(norm("ACME"));
    expect(norm("Mail-Chimp, Inc")).toBe("mail chimp");
  });
  it("keeps different companies apart", () => {
    expect(norm("Amazon Web Services")).not.toBe(norm("Amazon Pay"));
  });
});

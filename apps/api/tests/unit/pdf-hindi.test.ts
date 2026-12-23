import { describe, expect, it } from "vitest";
import { Pdf } from "../../src/common/pdf.js";

describe("PDF reports", () => {
  it("embeds a Devanagari font when the text has Hindi, and builds many pages", () => {
    const p = new Pdf("डेटा उल्लंघन रिपोर्ट", "Acme");
    p.h1("उल्लंघन रिपोर्ट");
    p.table(["a", "b"], Array.from({ length: 80 }, (_, i) => [`कार्रवाई ${i} ₹500`, "Alice"]), [3, 1]);
    const buf = p.build();
    const text = buf.toString("latin1");
    expect(text.startsWith("%PDF-")).toBe(true);
    expect(text).toContain("NotoSansDevanagari");
    expect((text.match(/\/Type \/Page\b/g) ?? []).length).toBeGreaterThan(1);
  });
  it("still builds plain English reports and survives characters no font has", () => {
    const p = new Pdf("Report", "Acme");
    p.p("Plain text café 日本 😀");
    expect(p.build().length).toBeGreaterThan(1000);
  });
});

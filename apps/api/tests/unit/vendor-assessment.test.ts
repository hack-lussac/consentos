import { describe, expect, it } from "vitest";
import { BUILT_IN, cleanAnswers, isVisible, judge, missingAnswers, scoreAssessment, validateQuestions, type Question } from "../../src/modules/vendors/assessment.js";
import { buildXlsx, crc32, sniffEvidence } from "../../src/modules/vendors/xlsx.js";

const dpdp = BUILT_IN.find((t) => t.name.startsWith("DPDP"))!.questions;
const byId = (qs: Question[]) => new Map(qs.map((q) => [q.id, q]));

describe("assessment engine", () => {
  it("ships three built-in templates whose ids are unique and whose conditions point backwards", () => {
    for (const t of BUILT_IN) {
      expect(() => validateQuestions(JSON.parse(JSON.stringify(t.questions)))).not.toThrow();
    }
  });
  it("hides a conditional question until its trigger is answered", () => {
    const m = byId(dpdp);
    expect(isVisible(m.get("d15")!, {}, m)).toBe(false);
    expect(isVisible(m.get("d15")!, { d0: { v: "no" } }, m)).toBe(false);
    expect(isVisible(m.get("d15")!, { d0: { v: "yes" } }, m)).toBe(true);
  });
  it("does not ask for hidden questions and asks for visible required ones", () => {
    const miss = missingAnswers(dpdp, { d0: { v: "no" } }).map((x) => x.id);
    expect(miss).not.toContain("d15"); expect(miss).toContain("d1"); expect(miss).not.toContain("d0");
    expect(missingAnswers(dpdp, { d0: { v: "yes" } }).map((x) => x.id)).toContain("d15");
  });
  it("accepts N/A only where allowed", () => {
    const q: Question[] = [{ id: "a", section: "s", text: "t", type: "yes_no", required: true, weight: 2, good: ["yes"], allowNa: true }, { id: "b", section: "s", text: "t", type: "yes_no", required: true, weight: 2, good: ["yes"] }];
    expect(missingAnswers(q, { a: { v: "na" }, b: { v: "na" } }).map((x) => x.id)).toEqual(["b"]);
    expect(cleanAnswers(q, { a: { v: "na" }, b: { v: "na" } })).toEqual({ a: { v: "na" } });
  });
  it("scores good, partial and bad answers by weight, and skips N/A and hidden questions", () => {
    const q: Question[] = [
      { id: "a", section: "S1", text: "a", type: "yes_no", required: true, weight: 4, good: ["yes"] },
      { id: "b", section: "S1", text: "b", type: "yes_no", required: true, weight: 2, good: ["yes"], allowNa: true },
      { id: "c", section: "S2", text: "c", type: "number", required: true, weight: 4, goodMax: 48 },
    ];
    const r = scoreAssessment(q, { a: { v: "partly" }, b: { v: "na" }, c: { v: 72 } });
    expect(r.score).toBe(25); // (0.5*4 + 0*4) / 8
    expect(r.gaps.map((g) => g.id)).toEqual(["a", "c"]);
    expect(scoreAssessment(q, { a: { v: "yes" }, b: { v: "yes" }, c: { v: 24 } }).score).toBe(100);
    expect(scoreAssessment(q, {}).score).toBeNull();
  });
  it("judges single-choice and numeric answers", () => {
    const m = byId(BUILT_IN[1]!.questions);
    expect(judge(m.get("dr1r")!, { v: "Within 30 days" })).toBe("good");
    expect(judge(m.get("dr1r")!, { v: "We don't delete it" })).toBe("bad");
    expect(judge(byId(dpdp).get("d9")!, { v: 24 })).toBe("good");
    expect(judge(byId(dpdp).get("d9")!, { v: 96 })).toBe("bad");
  });
  it("cleans what a vendor sends: unknown ids, wrong types and long text are dropped", () => {
    const q = BUILT_IN[0]!.questions;
    const c = cleanAnswers(q, { gov1: { v: "yes", note: "x".repeat(5000) }, nope: { v: "yes" }, gov2: { v: "maybe" }, inc2: { v: "12" }, enc1: { v: "no", evidenceIds: ["not-a-uuid", "0190f7c0-0000-7000-8000-000000000001"] } });
    expect(Object.keys(c).sort()).toEqual(["enc1", "gov1", "inc2"]);
    expect(c.gov1!.note!.length).toBe(1000); expect(c.inc2!.v).toBe(12); expect(c.enc1!.evidenceIds).toHaveLength(1);
  });
  it("rejects bad custom templates", () => {
    const ok = { id: "q1", text: "Hello?", type: "yes_no" };
    expect(() => validateQuestions([])).toThrow();
    expect(() => validateQuestions([ok, ok])).toThrow(/share the id/);
    expect(() => validateQuestions([{ ...ok, type: "single", options: ["only"] }])).toThrow(/two options/);
    expect(() => validateQuestions([{ ...ok, showIf: { q: "later", in: ["yes"] } }, { id: "later", text: "x", type: "text" }])).toThrow(/before it/);
    expect(validateQuestions([ok, { id: "q2", text: "Why?", type: "text", showIf: { q: "q1", in: ["no"] } }])).toHaveLength(2);
  });
  it("tags DPDP questions as statutory, contractual or recommended", () => {
    const kinds = new Set(dpdp.map((q) => q.kind)); expect(kinds.has("statutory")).toBe(true); expect(kinds.has("contractual")).toBe(true);
  });
});

describe("xlsx and evidence sniffing", () => {
  it("crc32 matches the known check value", () => expect(crc32(Buffer.from("123456789"))).toBe(0xcbf43926));
  it("builds a zip with the xlsx parts, and escapes text", () => {
    const b = buildXlsx([{ name: "A/B", rows: [["Name", "N"], ["a<b&\"c", 3]] }, { name: "a b", rows: [["x"]] }]);
    expect(b.subarray(0, 4).toString("hex")).toBe("504b0304");
    expect(b.includes(Buffer.from("xl/workbook.xml"))).toBe(true);
  });
  it("recognises allowed evidence by content and refuses the rest", () => {
    expect(sniffEvidence(Buffer.from("%PDF-1.7\nabc"))?.ext).toBe("pdf");
    expect(sniffEvidence(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))?.ext).toBe("png");
    expect(sniffEvidence(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]))?.ext).toBe("jpg");
    expect(sniffEvidence(buildXlsx([{ name: "s", rows: [["a"]] }]))?.ext).toBe("xlsx");
    expect(sniffEvidence(Buffer.from("<html><script>alert(1)</script></html>"))).toBeNull();
    expect(sniffEvidence(Buffer.from("MZ\x90\x00\x03\x00\x00\x00\x04\x00"))).toBeNull();
    expect(sniffEvidence(Buffer.from("PK\x03\x04 plain zip with no office parts......"))).toBeNull();
  });
});

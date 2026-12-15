import { describe, expect, it } from "vitest";
import { checkBanner, contrast } from "../../src/modules/banner/banner-check.js";

describe("banner check", () => {
  it("computes WCAG contrast", () => {
    expect(contrast("#000000", "#ffffff")).toBe(21);
    expect(contrast("#ffffff", "#ffffff")).toBe(1);
  });
  it("accepts the built-in look", () => {
    const f = checkBanner({});
    expect(f.some((x) => x.level === "problem")).toBe(false);
  });
  it("flags unreadable text and button colours", () => {
    const f = checkBanner({ design: { background: "#ffffff", text: "#dddddd", accent: "#eeeeee", accentText: "#ffffff" } });
    expect(f.filter((x) => x.level === "problem").length).toBe(2);
  });
  it("flags a hidden reject button where consent is required", () => {
    const f = checkBanner({ rules: { IN: { showReject: false } } });
    expect(f.some((x) => x.level === "problem" && x.text.includes("India"))).toBe(true);
  });
  it("flags consent-by-browsing wording", () => {
    const f = checkBanner({ texts: { en: { body: "By continuing to use this site you accept cookies." } } });
    expect(f.some((x) => x.level === "problem")).toBe(true);
  });
  it("warns about translations with no wording", () => {
    const f = checkBanner({ languages: ["en", "hi"] });
    expect(f.some((x) => x.level === "warning" && x.text.includes("Hindi"))).toBe(true);
  });
});

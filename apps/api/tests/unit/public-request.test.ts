import { describe, expect, it } from "vitest";
import { LANGS, MAIL, fill, isLang } from "../../src/modules/privacy/public-request-i18n.js";

describe("public privacy request emails", () => {
  it("has every message in every language, with the placeholders each one needs", () => {
    for (const l of LANGS) {
      const m = MAIL[l];
      expect(m.confirmSubject, l).toContain("{org}");
      expect(m.confirmBody, l).toContain("{link}");
      expect(m.confirmBody, l).toContain("{name}");
      expect(m.doneSubject, l).toContain("{ref}");
      expect(m.doneBody, l).toContain("{ref}");
    }
  });
  it("fills placeholders and recognises languages", () => {
    expect(fill("Hi {name} from {org}", { name: "Meera", org: "Acme" })).toBe("Hi Meera from Acme");
    expect(isLang("hi")).toBe(true);
    expect(isLang("xx")).toBe(false);
  });
});

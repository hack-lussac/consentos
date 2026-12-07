import { describe, expect, it } from "vitest";
import { LABELS, NOTICE_LANGUAGES, localise, type PublishedNotice } from "../../src/modules/dpdp/dpdp.rules.js";
import { STD_ITEMS, STD_PURPOSES, TEMPLATE_LANGS, noticeTemplates } from "../../src/modules/dpdp/dpdp.templates.js";

describe("DPDP notice templates", () => {
  const t = noticeTemplates("Kettle & Leaf");

  it("covers English and eight Eighth Schedule languages", () => {
    expect(TEMPLATE_LANGS).toHaveLength(9);
    for (const l of TEMPLATE_LANGS) expect(NOTICE_LANGUAGES[l], l).toBeTruthy();
  });

  it("has every paragraph, item and purpose in every language, with the organization's name put in", () => {
    for (const l of TEMPLATE_LANGS) {
      const x = t.texts[l]!;
      for (const k of ["intro", "withdraw", "rights"] as const) expect(x[k].length, `${l}.${k}`).toBeGreaterThan(60);
      expect(x.intro).toContain("Kettle & Leaf");
      expect(JSON.stringify(x)).not.toContain("{org}");
      for (const it of t.items) expect(it.labels[l], `${l}.${it.id}`).toBeTruthy();
      for (const p of t.purposes) {
        expect(p.text[l]!.name, `${l}.${p.id}`).toBeTruthy();
        expect(p.text[l]!.description.length, `${l}.${p.id}`).toBeGreaterThan(10);
      }
    }
  });

  it("links purposes only to library items", () => {
    for (const p of STD_PURPOSES) for (const id of p.dataItemIds) expect(STD_ITEMS).toContain(id);
  });

  it("has built-in headings for every template language, each with the {days} placeholder", () => {
    for (const l of TEMPLATE_LANGS) {
      const L = LABELS[l]!;
      expect(Object.keys(L).sort(), l).toEqual(Object.keys(LABELS.en).sort());
      expect(L.grievance, l).toContain("{days}");
    }
  });

  it("uses the built-in headings when a notice is shown in that language", () => {
    const n: PublishedNotice = {
      title: "", intro: "Intro", dataItems: [], purposes: [], withdraw: "", withdrawUrl: "", rights: "", rightsUrl: "", complaintUrl: "",
      translations: { ta: { intro: "அறிமுகம்" } }, websiteName: "Shop",
      contact: { fiduciary: "Kettle & Leaf", name: "", role: "CONTACT", email: "", phone: "", address: "", grievanceUrl: "", grievanceDays: 30 },
    };
    const v = localise(n, "ta");
    expect(v.labels.rights).toBe(LABELS.ta!.rights);
    expect(v.title).toBe(LABELS.ta!.title);
    expect(v.intro).toBe("அறிமுகம்");
  });
});

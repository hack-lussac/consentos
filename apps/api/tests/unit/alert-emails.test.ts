import { describe, expect, it } from "vitest";
import { cleanAlertEmails, withAlertEmails } from "../../src/modules/automation/alert-emails.js";

describe("alert emails", () => {
  it("trims, lower-cases and drops blanks and repeats", () => {
    expect(cleanAlertEmails([" Ops@Example.com ", "", "ops@example.com", "dpo@example.org"])).toEqual(["ops@example.com", "dpo@example.org"]);
  });
  it("refuses anything that is not a plain address", () => {
    for (const bad of ["nope", "a@b", "a b@c.com", "a@b.com, c@d.com", "<x@y.com>", "x@y.com\r\nBcc: z@z.com"]) expect(() => cleanAlertEmails([bad])).toThrow();
  });
  it("allows five and refuses six", () => {
    const five = ["a", "b", "c", "d", "e"].map((x) => `${x}@example.com`);
    expect(cleanAlertEmails(five)).toHaveLength(5);
    expect(() => cleanAlertEmails([...five, "f@example.com"])).toThrow(/up to 5/);
  });
  it("adds the extra addresses after the people without repeating anyone", () => {
    const r = withAlertEmails([{ email: "Boss@Example.com", name: "Boss" }], ["boss@example.com", "ops@example.com"]);
    expect(r.map((x) => x.email)).toEqual(["Boss@Example.com", "ops@example.com"]);
  });
});

import { describe, expect, it } from "vitest";
import { expiryState } from "../../src/modules/records/documents.service.js";

describe("document expiry state", () => {
  it("has no state without an expiry date", () => expect(expiryState(null, 30)).toBe("none"));
  it("is expired the day after the date", () => expect(expiryState(-1, 30)).toBe("expired"));
  it("is expiring on the day itself and inside the window", () => { expect(expiryState(0, 30)).toBe("expiring"); expect(expiryState(30, 30)).toBe("expiring"); });
  it("is valid outside the window", () => expect(expiryState(31, 30)).toBe("valid"));
});

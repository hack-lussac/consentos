import { describe, expect, it } from "vitest";
import { firstPublicOrigin } from "../../src/modules/automation/automation.service.js";

describe("which website address autopilot scans", () => {
  it("takes the first address a server can reach", () => {
    expect(firstPublicOrigin(["http://localhost:3000", "https://shop.example.org", "https://other.example.org"])).toBe("https://shop.example.org");
  });
  it("skips the owner's own computer, private networks and test names", () => {
    for (const o of ["http://localhost:5173", "http://127.0.0.1:8080", "http://192.168.1.20", "http://10.0.0.5", "https://app.local", "https://site.test", "https://x.localhost"]) {
      expect(firstPublicOrigin([o]), o).toBeNull();
    }
  });
  it("ignores text that is not an address", () => {
    expect(firstPublicOrigin(["not a url", ""])).toBeNull();
  });
});

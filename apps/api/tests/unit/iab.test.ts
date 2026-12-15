import { afterEach, describe, expect, it, vi } from "vitest";
import { iabAssets, latestGvl } from "../../src/modules/iab/iab.service.js";

afterEach(() => vi.unstubAllGlobals());

describe("IAB scripts shipped to websites", () => {
  it("loads the CMP bundle and the TCF and GPP stubs", () => {
    const a = iabAssets();
    expect(a.bundle.length).toBeGreaterThan(1000);
    expect(a.stubs).toContain("__tcfapi");
    expect(a.stubs).toContain("__gpp");
    expect(a.version).toMatch(/^[0-9a-f]{10}$/);
  });
  it("gives the same version every time (it is the browser cache key)", () => {
    expect(iabAssets().version).toBe(iabAssets().version);
  });
});

describe("Global Vendor List", () => {
  it("falls back to the bundled list when the database and IAB are both unreachable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    const db = { $transaction: () => { throw new Error("database down"); } } as never;
    const r = await latestGvl(db);
    expect(r.source).toBe("bundled");
    expect(r.gvl.vendorListVersion).toBeGreaterThan(0);
    expect(r.gvl.tcfPolicyVersion).toBeGreaterThanOrEqual(2);
    expect(Object.keys(r.gvl.vendors).length).toBeGreaterThan(100);
  });
});

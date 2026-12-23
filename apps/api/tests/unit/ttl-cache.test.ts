import { describe, expect, it } from "vitest";
import { TtlCache } from "../../src/common/ttl-cache.js";

describe("TtlCache", () => {
  it("loads once, then serves the kept value until it expires", async () => {
    let t = 0, loads = 0;
    const c = new TtlCache<number>(1000, 10, () => t);
    const load = async () => ++loads;
    expect(await c.get("a", load)).toBe(1);
    expect(await c.get("a", load)).toBe(1);
    t = 999; expect(await c.get("a", load)).toBe(1);
    t = 1001; expect(await c.get("a", load)).toBe(2);
  });
  it("lets only one caller load a missing value at once", async () => {
    let loads = 0;
    const c = new TtlCache<number>(1000);
    const slow = async () => { loads++; await new Promise((r) => setTimeout(r, 20)); return 7; };
    const all = await Promise.all([c.get("k", slow), c.get("k", slow), c.get("k", slow)]);
    expect(all).toEqual([7, 7, 7]); expect(loads).toBe(1);
  });
  it("does not keep a value it was told to skip, or a failed load", async () => {
    const c = new TtlCache<number | null>(1000);
    let n = 0;
    expect(await c.get("x", async () => (++n, null), (v) => v === null)).toBeNull();
    expect(await c.get("x", async () => (++n, null), (v) => v === null)).toBeNull();
    expect(n).toBe(2);
    await expect(c.get("y", async () => { throw new Error("db down"); })).rejects.toThrow("db down");
    expect(await c.get("y", async () => 5)).toBe(5);
  });
  it("never grows past its limit", async () => {
    const c = new TtlCache<number>(1000, 3);
    for (let i = 0; i < 10; i++) await c.get(`k${i}`, async () => i);
    expect(c.size).toBe(3);
  });
});

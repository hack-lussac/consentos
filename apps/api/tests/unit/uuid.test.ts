import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createUuidv7Generator, uuidv7, uuidv7Timestamp } from "../../src/utils/uuid.js";

describe("uuidv7", () => {
  it("is a valid RFC 9562 v7 UUID (version 7, variant 10)", () => {
    const id = uuidv7();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(z.string().uuid().safeParse(id).success).toBe(true);
  });

  it("embeds the clock's timestamp", () => {
    const t = Date.UTC(2026, 10, 3, 9, 0, 10);
    expect(uuidv7Timestamp(createUuidv7Generator(() => t)())).toBe(t);
  });

  it("is strictly increasing within one millisecond", () => {
    const gen = createUuidv7Generator(() => 1_800_000_000_000);
    const ids = Array.from({ length: 3000 }, gen);
    expect([...ids].sort()).toEqual(ids);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("stays increasing if the clock steps backwards", () => {
    let t = 1_800_000_000_000;
    const gen = createUuidv7Generator(() => t);
    const a = gen();
    t -= 5_000; // NTP correction
    const b = gen();
    expect(b > a).toBe(true);
  });

  it("borrows the next millisecond when the 12-bit counter is exhausted", () => {
    const t = 1_800_000_000_000;
    const gen = createUuidv7Generator(() => t);
    const ids = Array.from({ length: 5000 }, gen); // > 4096 per ms
    expect([...ids].sort()).toEqual(ids);
    expect(uuidv7Timestamp(ids.at(-1)!)).toBeGreaterThan(t);
  });

  it("separate generators do not share state", () => {
    const g1 = createUuidv7Generator(() => 2_000_000_000_000);
    g1();
    const early = 1_000_000_000_000;
    expect(uuidv7Timestamp(createUuidv7Generator(() => early)())).toBe(early);
  });
});

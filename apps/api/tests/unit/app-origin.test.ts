import { describe, expect, it } from "vitest";
import { originSchema } from "../../src/modules/consent/schemas.js";

describe("website origins for mobile apps", () => {
  it("accepts an Android package name or iOS bundle id as app://", () => {
    expect(originSchema.safeParse("app://com.acme.shop").success).toBe(true);
    expect(originSchema.safeParse("app://in.co.acme.Shop-App").success).toBe(true);
  });
  it("still accepts website origins and refuses malformed values", () => {
    expect(originSchema.safeParse("https://www.acme.com").success).toBe(true);
    expect(originSchema.safeParse("app://nodots").success).toBe(false);
    expect(originSchema.safeParse("app://com.acme.shop/path").success).toBe(false);
    expect(originSchema.safeParse("ftp://acme.com").success).toBe(false);
  });
});

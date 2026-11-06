import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { base32Decode, base32Encode, hotp, otpauthUri, totp, verifyTotp } from "../../src/modules/auth/totp.js";
import { SecretBox } from "../../src/modules/auth/secret-box.js";
import { generateRecoveryCode, hashRecoveryCode } from "../../src/modules/auth/recovery-codes.js";
import { recoveryCodeSchema } from "@consentos/validation";

// RFC 6238 Appendix B: seeds are ASCII "1234567890" repeated to the hash's key length.
const seed = (len: number) => Buffer.from("1234567890".repeat(7).slice(0, len));
const RFC6238: [number, string, string, string][] = [
  // time (s), SHA1, SHA256, SHA512 (8 digits)
  [59, "94287082", "46119246", "90693936"],
  [1111111109, "07081804", "68084774", "25091201"],
  [1111111111, "14050471", "67062674", "99943326"],
  [1234567890, "89005924", "91819424", "93441116"],
  [2000000000, "69279037", "90698825", "38618901"],
  [20000000000, "65353130", "77737706", "47863826"],
];

describe("TOTP - RFC 6238 Appendix B test vectors", () => {
  it.each(RFC6238)("t=%i", (t, sha1, sha256, sha512) => {
    expect(totp(seed(20), t * 1000, 8, "sha1")).toBe(sha1);
    expect(totp(seed(32), t * 1000, 8, "sha256")).toBe(sha256);
    expect(totp(seed(64), t * 1000, 8, "sha512")).toBe(sha512);
  });
});

describe("HOTP - RFC 4226 Appendix D test vectors", () => {
  const expected = ["755224", "287082", "359152", "969429", "338314", "254676", "287922", "162583", "399871", "520489"];
  it.each(expected.map((c, i) => [i, c]))("counter %i", (i, code) => expect(hotp(seed(20), i as number)).toBe(code));
});

describe("verifyTotp", () => {
  const secret = randomBytes(20);
  const now = 1_800_000_015_000;
  it("accepts current and +/-1 step (drift), returning the matched step for replay checks", () => {
    expect(verifyTotp(secret, totp(secret, now), now)).toBe(Math.floor(now / 30000));
    expect(verifyTotp(secret, totp(secret, now - 30_000), now)).toBe(Math.floor(now / 30000) - 1);
    expect(verifyTotp(secret, totp(secret, now + 30_000), now)).toBe(Math.floor(now / 30000) + 1);
  });
  it("rejects codes outside the window, malformed codes, and codes for another secret", () => {
    expect(verifyTotp(secret, totp(secret, now - 90_000), now)).toBeNull();
    expect(verifyTotp(secret, "12345", now)).toBeNull();
    expect(verifyTotp(secret, "12345a", now)).toBeNull();
    expect(verifyTotp(randomBytes(20), totp(secret, now), now)).toBeNull();
  });
});

describe("base32 (RFC 4648 §10, unpadded)", () => {
  it.each([
    ["", ""],
    ["f", "MY"],
    ["fo", "MZXQ"],
    ["foo", "MZXW6"],
    ["foob", "MZXW6YQ"],
    ["fooba", "MZXW6YTB"],
    ["foobar", "MZXW6YTBOI"],
  ])("%j -> %s and back", (raw, enc) => {
    expect(base32Encode(Buffer.from(raw))).toBe(enc);
    expect(base32Decode(enc).toString()).toBe(raw);
  });
  it("rejects invalid characters", () => expect(() => base32Decode("MZ1W")).toThrow());
});

describe("otpauth URI", () => {
  it("encodes issuer and account safely", () => {
    const uri = otpauthUri({
      issuer: "ConsentOS",
      account: "priya+test@acme.in",
      secret: Buffer.from("12345678901234567890"),
    });
    expect(uri).toBe(
      "otpauth://totp/ConsentOS:priya%2Btest%40acme.in?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=ConsentOS&algorithm=SHA1&digits=6&period=30",
    );
  });
});

describe("SecretBox (AES-256-GCM)", () => {
  const box = new SecretBox(randomBytes(32));
  const secret = randomBytes(20);
  it("round-trips and never contains the plaintext", () => {
    const sealed = box.seal(secret, "user-1");
    expect(box.open(sealed, "user-1")).toEqual(secret);
    expect(sealed.includes(secret)).toBe(false);
    expect(box.seal(secret, "user-1").equals(sealed)).toBe(false); // random IV
  });
  it("detects tampering, wrong owner (AAD) and wrong key", () => {
    const sealed = box.seal(secret, "user-1");
    const flipped = Buffer.from(sealed);
    flipped[flipped.length - 1]! ^= 1;
    expect(() => box.open(flipped, "user-1")).toThrow();
    expect(() => box.open(sealed, "user-2")).toThrow();
    expect(() => new SecretBox(randomBytes(32)).open(sealed, "user-1")).toThrow();
  });
  it("requires a 32-byte key", () => expect(() => new SecretBox(randomBytes(16))).toThrow());
});

describe("recovery codes", () => {
  it("match the shared validation schema and are unique", () => {
    const codes = Array.from({ length: 500 }, generateRecoveryCode);
    expect(new Set(codes).size).toBe(500);
    for (const c of codes.slice(0, 20)) expect(recoveryCodeSchema.safeParse(c).success).toBe(true);
  });
  it("hash depends on the pepper and is case-insensitive", () => {
    const c = generateRecoveryCode();
    const p1 = randomBytes(32);
    expect(hashRecoveryCode(c, p1)).toBe(hashRecoveryCode(c.toLowerCase(), p1));
    expect(hashRecoveryCode(c, p1)).not.toBe(hashRecoveryCode(c, randomBytes(32)));
  });
});

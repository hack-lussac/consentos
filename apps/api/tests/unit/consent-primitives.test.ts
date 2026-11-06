import { generateKeyPairSync, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  computeConsentHash,
  makePublicKey,
  parsePublicKey,
  ReceiptSigner,
  subjectHmac,
  verifyConsentChain,
  verifyReceipt,
  type ConsentHashInput,
  type ReceiptPayload,
} from "../../src/modules/consent/primitives.js";

const ORG = "0190f5b4-0000-7000-8000-00000000000a";
const ORG2 = "0190f5b4-0000-7000-8000-00000000000b";
const WEB = "0190f5b4-0000-7000-8000-0000000000c1";

describe("pseudonymous subject ids", () => {
  const key = randomBytes(32);
  it("are deterministic per (org, kind, ref) and never contain the ref", () => {
    const a = subjectHmac(key, ORG, "user", "customer-42");
    expect(subjectHmac(key, ORG, "user", "customer-42").equals(a)).toBe(true);
    expect(subjectHmac(key, ORG, "user", "  customer-42 ").equals(a)).toBe(true); // trimmed
    expect(a.toString("latin1")).not.toContain("customer-42");
  });
  it("differ across organizations, so orgs cannot correlate people", () => {
    expect(subjectHmac(key, ORG, "user", "x").equals(subjectHmac(key, ORG2, "user", "x"))).toBe(false);
  });
  it("separate namespaces: a browser 'visitor' id can never collide with a server 'user' id", () => {
    expect(subjectHmac(key, ORG, "visitor", "customer-42").equals(subjectHmac(key, ORG, "user", "customer-42"))).toBe(
      false,
    );
  });
  it("depend on the server secret", () => {
    expect(subjectHmac(key, ORG, "user", "x").equals(subjectHmac(randomBytes(32), ORG, "user", "x"))).toBe(false);
  });
});

describe("public website keys", () => {
  it("round-trip the org and website ids and rotate the random part", () => {
    const k = makePublicKey(ORG, WEB);
    expect(k).toMatch(/^cos_pk_[0-9a-f]{32}_[0-9a-f]{32}_[A-Za-z0-9_-]{16}$/);
    expect(parsePublicKey(k)).toEqual({ organizationId: ORG, websiteId: WEB });
    expect(makePublicKey(ORG, WEB)).not.toBe(k);
  });
  it.each(["", "cos_pk_x", `cos_pk_${"0".repeat(32)}_${"0".repeat(32)}_short`, "cos_sk_" + "0".repeat(70)])(
    "rejects %j",
    (k) => expect(parsePublicKey(k)).toBeNull(),
  );
});

function chain(n: number) {
  const rows: (ConsentHashInput & { prevHash: Buffer | null; hash: Buffer })[] = [];
  let prev: Buffer | null = null;
  for (let i = 1; i <= n; i++) {
    const e: ConsentHashInput = {
      organizationId: ORG,
      websiteId: WEB,
      seq: BigInt(i),
      dataSubjectId: `s${i}`,
      purposeId: "p",
      consentVersionId: "v",
      action: i % 2 ? "grant" : "withdraw",
      method: "banner",
      jurisdiction: "IN",
      sdkVersion: "1.0.0",
      ipHash: null,
      actorUserId: null,
      occurredAt: new Date(1_800_000_000_000 + i),
    };
    const hash = computeConsentHash(prev, e);
    rows.push({ ...e, prevHash: prev, hash });
    prev = hash;
  }
  return rows;
}

describe("consent event chain", () => {
  it("verifies an intact chain", () =>
    expect(verifyConsentChain(chain(8))).toEqual({ valid: true, checked: 8, headSeq: "8" }));
  it("detects a flipped decision (withdraw rewritten as grant)", () => {
    const rows = chain(6);
    rows[3] = { ...rows[3]!, action: "grant" };
    expect(verifyConsentChain(rows)).toMatchObject({ valid: false, brokenAtSeq: "4", reason: "hash_mismatch" });
  });
  it("detects a back-dated decision", () => {
    const rows = chain(4);
    rows[1] = { ...rows[1]!, occurredAt: new Date(1_700_000_000_000) };
    expect(verifyConsentChain(rows).valid).toBe(false);
  });
  it("detects a deleted event", () => {
    const rows = chain(5);
    rows.splice(2, 1);
    expect(verifyConsentChain(rows)).toMatchObject({ valid: false, reason: "sequence_gap" });
  });
});

describe("signed consent receipts", () => {
  const signer = new ReceiptSigner(generateKeyPairSync("ed25519").privateKey, "k1");
  const payload: ReceiptPayload = {
    v: 1,
    iss: "consentos",
    iat: 1_800_000_000,
    organization: ORG,
    subject: "0190f5b4-0000-7000-8000-0000000000d1",
    consents: [
      {
        purpose: "analytics",
        purposeName: "Analytics",
        legalBasis: "consent",
        status: "granted",
        version: 2,
        textHash: "ab",
        eventId: "e1",
        eventSeq: "7",
        eventHash: "cd",
        website: WEB,
        at: "2026-11-03T00:00:00.000Z",
      },
    ],
  };

  it("verify offline with the published JWKS", async () => {
    const r = await signer.sign(payload);
    expect(await verifyReceipt(r, await signer.jwks())).toEqual(payload);
    const jwks = await signer.jwks();
    expect(jwks.keys[0]).toMatchObject({ kty: "OKP", crv: "Ed25519", kid: "k1", alg: "EdDSA" });
    expect(jwks.keys[0]).not.toHaveProperty("d"); // never publishes the private part
  });

  it("detect any tampering with the payload", async () => {
    const r = await signer.sign(payload);
    const [h, , sig] = r.split(".");
    const forged = Buffer.from(
      JSON.stringify({ ...payload, consents: [{ ...payload.consents[0], status: "withdrawn" }] }),
    ).toString("base64url");
    await expect(verifyReceipt(`${h}.${forged}.${sig}`, await signer.jwks())).rejects.toThrow();
  });

  it("are rejected under another key", async () => {
    const r = await signer.sign(payload);
    const other = new ReceiptSigner(generateKeyPairSync("ed25519").privateKey, "k1");
    await expect(verifyReceipt(r, await other.jwks())).rejects.toThrow();
  });

  it("refuse non-Ed25519 keys", () => {
    expect(() => new ReceiptSigner(generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey, "k")).toThrow(
      /Ed25519/,
    );
  });
});

import { createHash, createHmac, createPublicKey, randomBytes, type KeyObject } from "node:crypto";
import { CompactSign, compactVerify, exportJWK, importJWK, type JWK } from "jose";
import { canonicalJson } from "../audit/index.js";

// ------------------------------------------------------------------ pseudonymous subjects

/**
 * Namespaces keep identities from different trust levels apart:
 *  - "visitor": random IDs created by the website SDK in the browser (anyone can send one)
 *  - "user":    the customer's own account IDs, sent only by their authenticated server/admin
 * Because the namespace is part of the HMAC input, a browser can never write consent for a "user" ID.
 */
export type SubjectKind = "visitor" | "user";

/** Per-organization key derived from the server secret: no per-org key storage, and orgs never share hashes. */
export function subjectHmac(serverKey: Buffer, organizationId: string, kind: SubjectKind, subjectRef: string): Buffer {
  const orgKey = createHmac("sha256", serverKey).update(`consentos:subject-key:v1:${organizationId}`).digest();
  return createHmac("sha256", orgKey).update(`${kind}\u0000${subjectRef.trim()}`).digest();
}

/** Keyed hash of an already-truncated IP: lets abuse patterns be spotted without storing addresses. */
export function ipHash(serverKey: Buffer, organizationId: string, truncatedIp: string): Buffer {
  return createHmac("sha256", serverKey).update(`consentos:ip:v1:${organizationId}\u0000${truncatedIp}`).digest();
}

export const textHash = (text: string): Buffer => createHash("sha256").update(text, "utf8").digest();

// ------------------------------------------------------------------ public keys

/** cos_pk_<org hex>_<website hex>_<random>: the org id selects the tenant (like invitations); not a secret. */
export function makePublicKey(organizationId: string, websiteId: string): string {
  return `cos_pk_${organizationId.replace(/-/g, "")}_${websiteId.replace(/-/g, "")}_${randomBytes(12).toString("base64url")}`;
}

const KEY_RE = /^cos_pk_([0-9a-f]{32})_([0-9a-f]{32})_([A-Za-z0-9_-]{16})$/;
const dashed = (h: string) => `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;

export function parsePublicKey(key: string): { organizationId: string; websiteId: string } | null {
  const m = KEY_RE.exec(key);
  return m ? { organizationId: dashed(m[1]!), websiteId: dashed(m[2]!) } : null;
}

// ------------------------------------------------------------------ hash chain

export interface ConsentHashInput {
  organizationId: string;
  websiteId: string;
  seq: bigint;
  dataSubjectId: string;
  purposeId: string;
  consentVersionId: string;
  action: string;
  method: string;
  jurisdiction: string | null;
  sdkVersion: string | null;
  ipHash: Buffer | null;
  actorUserId: string | null;
  occurredAt: Date;
}

export function computeConsentHash(prev: Buffer | null, e: ConsentHashInput): Buffer {
  const body = canonicalJson({
    v: 1,
    organizationId: e.organizationId,
    websiteId: e.websiteId,
    seq: e.seq.toString(),
    dataSubjectId: e.dataSubjectId,
    purposeId: e.purposeId,
    consentVersionId: e.consentVersionId,
    action: e.action,
    method: e.method,
    jurisdiction: e.jurisdiction,
    sdkVersion: e.sdkVersion,
    ipHash: e.ipHash ? e.ipHash.toString("hex") : null,
    actorUserId: e.actorUserId,
    occurredAt: e.occurredAt.toISOString(),
  });
  return createHash("sha256")
    .update(prev ?? Buffer.alloc(0))
    .update("\n")
    .update(body, "utf8")
    .digest();
}

export type ChainVerdict =
  | { valid: true; checked: number; headSeq: string | null }
  | {
      valid: false;
      checked: number;
      brokenAtSeq: string;
      reason: "sequence_gap" | "prev_hash_mismatch" | "hash_mismatch";
    };

export function verifyConsentChain(
  rows: readonly (ConsentHashInput & { prevHash: Buffer | null; hash: Buffer })[],
): ChainVerdict {
  let prev: Buffer | null = null;
  let expected = 1n;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    const at = r.seq.toString();
    if (r.seq !== expected) return { valid: false, checked: i, brokenAtSeq: at, reason: "sequence_gap" };
    const storedPrev = r.prevHash && r.prevHash.length ? r.prevHash : null;
    if ((storedPrev === null) !== (prev === null) || (storedPrev && prev && !storedPrev.equals(prev))) {
      return { valid: false, checked: i, brokenAtSeq: at, reason: "prev_hash_mismatch" };
    }
    if (!computeConsentHash(prev, r).equals(r.hash))
      return { valid: false, checked: i, brokenAtSeq: at, reason: "hash_mismatch" };
    prev = r.hash;
    expected += 1n;
  }
  return { valid: true, checked: rows.length, headSeq: rows.length ? rows.at(-1)!.seq.toString() : null };
}

// ------------------------------------------------------------------ signed receipts

export const RECEIPT_TYPE = "consent-receipt+jws";

export interface ReceiptConsent {
  purpose: string;
  purposeName: string;
  legalBasis: string;
  status: string;
  version: number;
  textHash: string;
  eventId: string;
  eventSeq: string;
  eventHash: string;
  website: string;
  at: string;
}
export interface ReceiptPayload {
  v: 1;
  iss: "consentos";
  iat: number;
  organization: string;
  subject: string;
  consents: ReceiptConsent[];
}

/**
 * Consent receipts: JWS (EdDSA) over the canonical JSON payload. Anyone holding the published JWKS can
 * verify a receipt offline; the event hashes inside tie it to the tamper-evident chain.
 * typ "consent-receipt+jws" ensures a receipt can never be mistaken for an access token (which requires "at+jwt").
 */
export class ReceiptSigner {
  constructor(
    private readonly privateKey: KeyObject,
    private readonly kid: string,
  ) {
    if (privateKey.asymmetricKeyType !== "ed25519") throw new Error("receipt signing key must be Ed25519");
  }
  async sign(payload: ReceiptPayload): Promise<string> {
    return new CompactSign(new TextEncoder().encode(canonicalJson(payload)))
      .setProtectedHeader({ alg: "EdDSA", typ: RECEIPT_TYPE, kid: this.kid })
      .sign(this.privateKey);
  }
  async jwks(): Promise<{ keys: JWK[] }> {
    const jwk = await exportJWK(createPublicKey(this.privateKey));
    return { keys: [{ ...jwk, kid: this.kid, alg: "EdDSA", use: "sig" }] };
  }
}

/** Offline verification, as a regulator or the data subject would do it. */
export async function verifyReceipt(receipt: string, jwks: { keys: JWK[] }): Promise<ReceiptPayload> {
  const header = JSON.parse(Buffer.from(receipt.split(".")[0] ?? "", "base64url").toString()) as {
    kid?: string;
    typ?: string;
    alg?: string;
  };
  if (header.typ !== RECEIPT_TYPE || header.alg !== "EdDSA") throw new Error("not an ANTIMORA receipt");
  const jwk = jwks.keys.find((k) => k.kid === header.kid);
  if (!jwk) throw new Error("unknown receipt key");
  const { payload } = await compactVerify(receipt, await importJWK(jwk, "EdDSA"), { algorithms: ["EdDSA"] });
  return JSON.parse(new TextDecoder().decode(payload)) as ReceiptPayload;
}

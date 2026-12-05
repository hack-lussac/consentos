import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes } from "node:crypto";

/**
 * Protection for identifiers and contact details the DPDP module keeps:
 *  - fingerprint: HMAC-SHA256 with the consent subject-reference key, separated by organization and use,
 *    so the same person is found again without storing a plain identifier;
 *  - seal / open: AES-256-GCM with a key derived (HKDF, "dpdp-v1") from the DSR evidence key, for values
 *    that must be given back (your user id in a webhook, an email address for the 48-hour notice, documents).
 */
export class DpdpProtector {
  private readonly key: Buffer;
  constructor(private readonly subjectKey: Buffer, evidenceKeyBase64: string) {
    const ikm = Buffer.from(evidenceKeyBase64, "base64");
    if (ikm.length !== 32) throw new Error("DSR_EVIDENCE_KEY must decode to 32 bytes.");
    if (subjectKey.length < 16) throw new Error("SUBJECT_REF_KEY is too short.");
    this.key = Buffer.from(hkdfSync("sha256", ikm, Buffer.from("consentos"), Buffer.from("dpdp-v1"), 32));
  }

  fingerprint(orgId: string, use: string, value: string): string {
    return createHmac("sha256", this.subjectKey).update(`dpdp:${use}:${orgId}:${value.trim()}`).digest("hex");
  }

  seal(plain: string): string {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", this.key, iv);
    const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
    return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), ct.toString("base64url")].join(".");
  }

  open(sealed: string | null | undefined): string | null {
    if (!sealed) return null;
    const [v, iv, tag, ct] = sealed.split(".");
    if (v !== "v1" || !iv || !tag || ct === undefined) return null;
    try {
      const d = createDecipheriv("aes-256-gcm", this.key, Buffer.from(iv, "base64url"));
      d.setAuthTag(Buffer.from(tag, "base64url"));
      return Buffer.concat([d.update(Buffer.from(ct, "base64url")), d.final()]).toString("utf8");
    } catch {
      return null;
    }
  }

  /** Files: 12-byte IV, 16-byte tag, ciphertext. */
  sealBytes(plain: Buffer): Buffer {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", this.key, iv);
    const ct = Buffer.concat([c.update(plain), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), ct]);
  }

  openBytes(sealed: Buffer): Buffer | null {
    if (sealed.length < 29) return null;
    try {
      const d = createDecipheriv("aes-256-gcm", this.key, sealed.subarray(0, 12));
      d.setAuthTag(sealed.subarray(12, 28));
      return Buffer.concat([d.update(sealed.subarray(28)), d.final()]);
    } catch {
      return null;
    }
  }
}

export const sha256 = (v: string | Buffer) => createHash("sha256").update(v).digest("hex");
export const newToken = () => randomBytes(32).toString("base64url");
export function maskEmail(email: string | null): string | null {
  if (!email) return null;
  const [user = "", domain = ""] = email.split("@");
  return `${user.slice(0, 1)}***@${domain}`;
}

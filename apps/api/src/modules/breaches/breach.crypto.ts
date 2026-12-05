import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from "node:crypto";

/**
 * Protection for affected people's contact details.
 *  - fingerprint: HMAC-SHA256 of the normalised email with the consent subject-reference key, separated by
 *    organization, so the same person is stored once per incident without keeping a plain identifier.
 *  - seal/open: AES-256-GCM with a key derived (HKDF) from the DSR evidence key, so names and email
 *    addresses are encrypted at rest. Format: "v1.<iv>.<tag>.<ciphertext>" (base64url).
 */
export class ContactProtector {
  private readonly key: Buffer;
  constructor(private readonly subjectKey: Buffer, evidenceKeyBase64: string) {
    const ikm = Buffer.from(evidenceKeyBase64, "base64");
    if (ikm.length !== 32) throw new Error("DSR_EVIDENCE_KEY must decode to 32 bytes.");
    if (subjectKey.length < 16) throw new Error("SUBJECT_REF_KEY is too short.");
    this.key = Buffer.from(hkdfSync("sha256", ikm, Buffer.from("consentos"), Buffer.from("breach-contact-v1"), 32));
  }

  fingerprint(orgId: string, email: string): string {
    return createHmac("sha256", this.subjectKey).update(`breach-person:${orgId}:${email.trim().toLowerCase()}`).digest("hex");
  }

  seal(plain: string): string {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", this.key, iv);
    const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
    return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), ct.toString("base64url")].join(".");
  }

  open(sealed: string | null): string | null {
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
}

/** "p***@example.com": enough for staff to recognise an address without showing it in full. */
export function maskEmail(email: string | null): string | null {
  if (!email) return null;
  const [user = "", domain = ""] = email.split("@");
  return `${user.slice(0, 1)}***@${domain}`;
}

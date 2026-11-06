import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * AES-256-GCM envelope for secrets at rest (TOTP seeds). Format: v1 | iv(12) | tag(16) | ciphertext.
 * Associated data binds each ciphertext to its owner (e.g. the user id): a ciphertext copied into
 * another user's row fails authentication instead of silently working.
 * In AWS the key is a KMS data key (Phase 8); locally it comes from MFA_ENCRYPTION_KEY.
 */
const VERSION = 1;

export class SecretBox {
  constructor(private readonly key: Buffer) {
    if (key.length !== 32) throw new Error("SecretBox key must be 32 bytes");
  }

  seal(plaintext: Buffer, associatedData: string): Buffer {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    cipher.setAAD(Buffer.from(associatedData, "utf8"));
    const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return Buffer.concat([Buffer.from([VERSION]), iv, cipher.getAuthTag(), ct]);
  }

  /** Throws on any tampering, wrong key, or wrong associated data. */
  open(sealed: Buffer, associatedData: string): Buffer {
    if (sealed.length < 1 + 12 + 16 || sealed[0] !== VERSION) throw new Error("unsupported secret format");
    const iv = sealed.subarray(1, 13);
    const tag = sealed.subarray(13, 29);
    const decipher = createDecipheriv("aes-256-gcm", this.key, iv);
    decipher.setAAD(Buffer.from(associatedData, "utf8"));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(sealed.subarray(29)), decipher.final()]);
  }
}

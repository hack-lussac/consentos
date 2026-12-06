import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/** AES-256-GCM with the same key as webhook secrets (CONSENTOS_INTEGRATION_ENCRYPTION_KEY). Format: iv.tag.ciphertext */
function key(): Buffer {
  const encoded = process.env.CONSENTOS_INTEGRATION_ENCRYPTION_KEY;
  if (!encoded) throw new Error("CONSENTOS_INTEGRATION_ENCRYPTION_KEY is required to store connection credentials.");
  const k = Buffer.from(encoded, "base64");
  if (k.length !== 32) throw new Error("CONSENTOS_INTEGRATION_ENCRYPTION_KEY must decode to exactly 32 bytes.");
  return k;
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const out = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), out].map((p) => p.toString("base64url")).join(".");
}

export function decryptSecret(value: string): string {
  const [iv, tag, data] = value.split(".");
  if (!iv || !tag || !data) throw new Error("Invalid encrypted credentials.");
  const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
}

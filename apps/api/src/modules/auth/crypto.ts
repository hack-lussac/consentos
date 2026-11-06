import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import argon2 from "argon2";

/** 256-bit opaque token, base64url (43 chars). Matches opaqueTokenSchema in @consentos/validation. */
export function generateOpaqueToken(): string {
  return randomBytes(32).toString("base64url");
}

/** Tokens are high-entropy, so a fast hash is appropriate; only the hash is stored. */
export function hashToken(token: string): Buffer {
  return createHash("sha256").update(token, "utf8").digest();
}

export function safeEqual(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

/** OWASP Password Storage Cheat Sheet minimum for Argon2id. Tune upward on production hardware. */
export const ARGON2_OPTIONS = { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export class PasswordHasher {
  private dummyHash: Promise<string>;
  constructor(private readonly pepper: Buffer) {
    // Verified against when the account does not exist, so unknown-email logins cost the same time.
    this.dummyHash = this.hash(generateOpaqueToken());
  }
  hash(password: string): Promise<string> {
    return argon2.hash(password, { ...ARGON2_OPTIONS, secret: this.pepper });
  }
  async verify(hash: string, password: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, password, { secret: this.pepper });
    } catch {
      return false; // malformed hash: treat as mismatch, never throw details to callers
    }
  }
  /** Burns the same CPU/memory as a real verification. */
  async verifyDummy(password: string): Promise<void> {
    await this.verify(await this.dummyHash, password);
  }
  needsRehash(hash: string): boolean {
    return argon2.needsRehash(hash, ARGON2_OPTIONS);
  }
}

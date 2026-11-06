import { createHmac, randomInt } from "node:crypto";

/** Crockford-like alphabet without 0/O/1/I to avoid transcription errors. Matches recoveryCodeSchema. */
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const RECOVERY_CODE_COUNT = 10;

/** 10 characters from a 32-symbol alphabet = 50 bits of entropy per code. */
export function generateRecoveryCode(): string {
  let s = "";
  for (let i = 0; i < 10; i++) s += ALPHABET[randomInt(ALPHABET.length)];
  return `${s.slice(0, 5)}-${s.slice(5)}`;
}

/**
 * HMAC with the server pepper rather than a plain hash: 50 bits is brute-forceable offline with
 * SHA-256 alone if the database leaked, but not without the pepper (which lives outside the DB).
 */
export function hashRecoveryCode(code: string, pepper: Buffer): string {
  return createHmac("sha256", pepper).update(code.toUpperCase()).digest("base64url");
}

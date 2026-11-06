import { randomBytes } from "node:crypto";

/**
 * UUIDv7 (RFC 9562 §5.7): 48-bit Unix ms timestamp + version + 12-bit counter + variant + 62 random bits.
 * Time-ordered for B-tree locality. Each generator keeps IDs strictly increasing, even within one
 * millisecond or if the clock steps backwards (RFC 9562 §6.2, method 1: fixed-length counter).
 */
export function createUuidv7Generator(clock: () => number = Date.now): () => string {
  let lastMs = -1;
  let seq = 0;
  return () => {
    let now = clock();
    if (now <= lastMs) {
      now = lastMs;
      seq = (seq + 1) & 0xfff;
      if (seq === 0) now = lastMs = lastMs + 1; // counter exhausted: borrow the next millisecond
    } else {
      lastMs = now;
      seq = randomBytes(2).readUInt16BE(0) & 0x7ff; // random start with headroom for increments
    }
    const b = randomBytes(16);
    b.writeUIntBE(now, 0, 6);
    b[6] = 0x70 | ((seq >> 8) & 0x0f);
    b[7] = seq & 0xff;
    b[8] = 0x80 | (b[8]! & 0x3f);
    const h = b.toString("hex");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  };
}

/** Process-wide default generator. */
export const uuidv7 = createUuidv7Generator();

export function uuidv7Timestamp(id: string): number {
  return parseInt(id.replace(/-/g, "").slice(0, 12), 16);
}

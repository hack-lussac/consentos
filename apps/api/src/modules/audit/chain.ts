import { createHash } from "node:crypto";

/**
 * Tamper-evident audit chain (ADR-0002/0004 family). Each record's hash covers the previous hash and a
 * canonical serialisation of the record, so editing, deleting or reordering any past row breaks every
 * hash after it. Pure functions: shared by the writer and the verifier.
 */
export const AUDIT_HASH_VERSION = 1;

export interface AuditHashInput {
  organizationId: string;
  seq: bigint;
  actorUserId: string | null;
  actorType: string;
  action: string;
  resourceType: string;
  resourceId: string | null;
  result: string;
  requestId: string | null;
  sourceIp: string | null;
  metadata: unknown;
  createdAt: Date;
}

/** Deterministic JSON: object keys sorted recursively; no whitespace. (RFC 8785-style for our value domain.) */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    if (typeof value === "number" && !Number.isFinite(value)) throw new Error("non-finite number in audit record");
    if (typeof value === "bigint") return JSON.stringify(value.toString());
    return JSON.stringify(value ?? null);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export function computeAuditHash(prevHash: Buffer | null, r: AuditHashInput): Buffer {
  const body = canonicalJson({
    v: AUDIT_HASH_VERSION,
    organizationId: r.organizationId,
    seq: r.seq.toString(),
    actorUserId: r.actorUserId,
    actorType: r.actorType,
    action: r.action,
    resourceType: r.resourceType,
    resourceId: r.resourceId,
    result: r.result,
    requestId: r.requestId,
    sourceIp: r.sourceIp,
    metadata: r.metadata,
    createdAt: r.createdAt.toISOString(),
  });
  return createHash("sha256")
    .update(prevHash ?? Buffer.alloc(0))
    .update("\n")
    .update(body, "utf8")
    .digest();
}

export interface StoredAuditRow extends AuditHashInput {
  prevHash: Buffer | null;
  hash: Buffer;
}

export type ChainVerdict =
  | { valid: true; checked: number; headSeq: string | null }
  | {
      valid: false;
      checked: number;
      brokenAtSeq: string;
      reason: "sequence_gap" | "prev_hash_mismatch" | "hash_mismatch";
    };

/** Rows must be ordered by seq ascending. Detects edits, deletions (gaps), insertions and reordering. */
export function verifyChain(rows: readonly StoredAuditRow[]): ChainVerdict {
  let prev: Buffer | null = null;
  let expectedSeq = 1n;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    const at = r.seq.toString();
    if (r.seq !== expectedSeq) return { valid: false, checked: i, brokenAtSeq: at, reason: "sequence_gap" };
    const storedPrev = r.prevHash && r.prevHash.length ? r.prevHash : null;
    if ((storedPrev === null) !== (prev === null) || (storedPrev && prev && !storedPrev.equals(prev))) {
      return { valid: false, checked: i, brokenAtSeq: at, reason: "prev_hash_mismatch" };
    }
    const ip = storedIp(r.sourceIp);
    const legacy = legacyTruncatedIpv6(ip);
    const matches =
      computeAuditHash(prev, { ...r, sourceIp: ip }).equals(r.hash) ||
      (legacy !== null && computeAuditHash(prev, { ...r, sourceIp: legacy }).equals(r.hash));
    if (!matches) return { valid: false, checked: i, brokenAtSeq: at, reason: "hash_mismatch" };
    prev = r.hash;
    expectedSeq += 1n;
  }
  return { valid: true, checked: rows.length, headSeq: rows.length ? rows[rows.length - 1]!.seq.toString() : null };
}

/** The address as text without a full-length mask ("::/128" -> "::"), matching what the writer hashes. */
function storedIp(ip: string | null): string | null {
  if (!ip) return ip;
  return ip.replace(/\/(32|128)$/, "");
}

/**
 * Rows written before the inet fix hashed a truncated IPv6 address the way truncateIp() spelled it
 * (first three groups + "::", e.g. "0:0:0::"), while Postgres stores it compressed ("::"). Rebuild that
 * spelling from the stored value so those rows still verify. Any other edit still breaks the chain.
 */
function legacyTruncatedIpv6(ip: string | null): string | null {
  if (!ip || !ip.includes(":") || ip.includes(".")) return null;
  const [head, tail] = ip.split("::") as [string, string | undefined];
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const groups = tail === undefined ? h : [...h, ...Array(8 - h.length - t.length).fill("0"), ...t];
  if (groups.length !== 8) return null;
  return `${groups.slice(0, 3).map((g) => parseInt(g || "0", 16).toString(16)).join(":")}::`;
}

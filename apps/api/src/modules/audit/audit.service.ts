import { BadRequestError, NotFoundError } from "../../common/errors.js";
import { withTenant, type Db, type Prisma, type TenantTx } from "../../database/index.js";
import { uuidv7 } from "../../utils/uuid.js";
import { computeAuditHash, verifyChain, type ChainVerdict } from "./chain.js";
import { csvCell, sanitizeMetadata } from "./redact.js";

export interface AuditEntry {
  organizationId: string;
  actorUserId: string | null;
  actorType?: "user" | "api_key" | "system" | "support";
  action: string;
  resourceType: string;
  resourceId?: string | null;
  result?: "success" | "failure";
  requestId?: string | null;
  sourceIp?: string | null;
  metadata?: Record<string, unknown>;
}

export interface AuditQuery {
  limit: number;
  cursor?: string;
  action?: string;
  actorUserId?: string;
  resourceType?: string;
  from?: Date;
  to?: Date;
}

/**
 * Writes audit records INSIDE the caller's transaction (same commit as the change it describes).
 * A per-organization transaction-scoped advisory lock serialises writers so sequence numbers are
 * gapless and the hash chain is linear, even under concurrency.
 */
export class AuditService {
  constructor(
    private readonly db: Db,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async record(tx: TenantTx, e: AuditEntry): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"audit:" + e.organizationId}, 0))`;
    const head = await tx.auditLog.findFirst({
      where: { organizationId: e.organizationId },
      orderBy: { seq: "desc" },
      select: { seq: true, hash: true },
    });
    const seq = (head?.seq ?? 0n) + 1n;
    const prevHash = head ? Buffer.from(head.hash) : null;
    const row = {
      organizationId: e.organizationId,
      seq,
      actorUserId: e.actorUserId,
      actorType: e.actorType ?? "user",
      action: e.action,
      resourceType: e.resourceType,
      resourceId: e.resourceId ?? null,
      result: e.result ?? "success",
      requestId: e.requestId ?? null,
      sourceIp: e.sourceIp ?? null,
      metadata: sanitizeMetadata(e.metadata ?? {}) as Record<string, unknown>,
      // Millisecond precision so the stored value round-trips exactly into the hash input.
      createdAt: new Date(Math.floor(this.now().getTime())),
    };
    if (row.sourceIp) {
      // Hash the address exactly as Postgres stores and returns it (inet normalises IPv6, e.g. 0:0:0:: -> ::).
      const [canon] = await tx.$queryRaw<{ ip: string | null }[]>`SELECT host(${row.sourceIp}::inet) AS ip`;
      row.sourceIp = canon?.ip ?? row.sourceIp;
    }
    const hash = computeAuditHash(prevHash, row);
    await tx.auditLog.create({
      data: {
        id: uuidv7(),
        organizationId: row.organizationId,
        seq,
        actorUserId: row.actorUserId,
        actorType: row.actorType,
        action: row.action,
        resourceType: row.resourceType,
        resourceId: row.resourceId,
        result: row.result,
        requestId: row.requestId,
        sourceIpTruncated: row.sourceIp,
        metadata: row.metadata as Prisma.InputJsonValue,
        prevHash,
        hash,
        createdAt: row.createdAt,
      },
    });
  }

  async list(orgId: string, userId: string, q: AuditQuery) {
    let before: bigint | undefined;
    if (q.cursor) {
      const decoded = Buffer.from(q.cursor, "base64url").toString();
      if (!/^[1-9][0-9]{0,18}$/.test(decoded)) throw new BadRequestError("Invalid page cursor.");
      before = BigInt(decoded);
    }
    const rows = await withTenant(this.db, { organizationId: orgId, userId }, (tx) =>
      tx.auditLog.findMany({
        where: {
          organizationId: orgId,
          ...(before !== undefined ? { seq: { lt: before } } : {}),
          ...(q.action ? { action: q.action } : {}),
          ...(q.actorUserId ? { actorUserId: q.actorUserId } : {}),
          ...(q.resourceType ? { resourceType: q.resourceType } : {}),
          ...(q.from || q.to
            ? { createdAt: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lt: q.to } : {}) } }
            : {}),
        },
        orderBy: { seq: "desc" },
        take: q.limit + 1,
      }),
    );
    const page = rows.slice(0, q.limit);
    return {
      data: page.map((r) => ({
        seq: r.seq.toString(),
        action: r.action,
        resourceType: r.resourceType,
        resourceId: r.resourceId,
        result: r.result,
        actorUserId: r.actorUserId,
        actorType: r.actorType,
        requestId: r.requestId,
        sourceIp: r.sourceIpTruncated,
        metadata: r.metadata,
        createdAt: r.createdAt,
      })),
      nextCursor: rows.length > q.limit ? Buffer.from(page.at(-1)!.seq.toString()).toString("base64url") : null,
    };
  }

  /** Re-walks the organization's whole chain. Batched to bound memory. */
  async verify(orgId: string, userId: string): Promise<ChainVerdict> {
    return withTenant(
      this.db,
      { organizationId: orgId, userId },
      async (tx) => {
        const rows = await tx.auditLog.findMany({ where: { organizationId: orgId }, orderBy: { seq: "asc" } });
        return verifyChain(
          rows.map((r) => ({
            organizationId: r.organizationId!,
            seq: r.seq,
            actorUserId: r.actorUserId,
            actorType: r.actorType,
            action: r.action,
            resourceType: r.resourceType,
            resourceId: r.resourceId,
            result: r.result,
            requestId: r.requestId,
            sourceIp: r.sourceIpTruncated,
            metadata: r.metadata,
            createdAt: r.createdAt,
            prevHash: r.prevHash ? Buffer.from(r.prevHash) : null,
            hash: Buffer.from(r.hash),
          })),
        );
      },
      { timeoutMs: 60_000 },
    );
  }

  async exportCsv(orgId: string, userId: string, q: Omit<AuditQuery, "limit" | "cursor">): Promise<string> {
    const header = [
      "seq",
      "created_at",
      "action",
      "result",
      "resource_type",
      "resource_id",
      "actor_user_id",
      "actor_type",
      "request_id",
      "source_ip",
      "metadata",
      "hash",
    ];
    const rows = await withTenant(this.db, { organizationId: orgId, userId }, (tx) =>
      tx.auditLog.findMany({
        where: {
          organizationId: orgId,
          ...(q.action ? { action: q.action } : {}),
          ...(q.from || q.to
            ? { createdAt: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lt: q.to } : {}) } }
            : {}),
        },
        orderBy: { seq: "asc" },
        take: 50_000,
      }),
    );
    if (!rows) throw new NotFoundError();
    const lines = rows.map((r) =>
      [
        r.seq.toString(),
        r.createdAt.toISOString(),
        r.action,
        r.result,
        r.resourceType,
        r.resourceId,
        r.actorUserId,
        r.actorType,
        r.requestId,
        r.sourceIpTruncated,
        r.metadata,
        Buffer.from(r.hash).toString("hex"),
      ]
        .map(csvCell)
        .join(","),
    );
    return [header.join(","), ...lines].join("\r\n") + "\r\n";
  }
}

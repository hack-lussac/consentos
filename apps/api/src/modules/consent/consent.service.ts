import { AppError, BadRequestError, ConflictError, NotFoundError } from "../../common/errors.js";
import { Prisma, withTenant, type Db, type TenantTx } from "../../database/index.js";
import { TtlCache } from "../../common/ttl-cache.js";
import { uuidv7 } from "../../utils/uuid.js";
import type { AuditService } from "../audit/index.js";
import {
  computeConsentHash,
  ipHash as hashIp,
  makePublicKey,
  parsePublicKey,
  subjectHmac,
  textHash,
  verifyConsentChain,
  type ChainVerdict,
  type ReceiptConsent,
  type ReceiptSigner,
  type SubjectKind,
} from "./primitives.js";

export interface Actor {
  userId: string | null;
  requestId?: string | null;
  ip?: string | null;
}

export interface Decision {
  purpose: string;
  action: "grant" | "deny" | "withdraw";
}

export interface RecordInput {
  websiteId: string;
  subjectRef: string;
  subjectKind: SubjectKind;
  decisions: Decision[];
  method: "banner" | "preference_center" | "api" | "import" | "consent_manager" | "qr";
  jurisdiction?: string | null;
  sdkVersion?: string | null;
  /** Truncated IP from the request; only hashed and stored if the website opts in. */
  clientIp?: string | null;
}

const STATUS_FOR: Record<Decision["action"], "granted" | "denied" | "withdrawn"> = {
  grant: "granted",
  deny: "denied",
  withdraw: "withdrawn",
};
const DAY = 86_400_000;

export class WebsiteUnavailableError extends AppError {
  constructor() {
    super(404, "website_unavailable", "Unknown or disabled website key.");
  }
}

function isUnique(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

export class ConsentService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly signer: ReceiptSigner,
    private readonly subjectKey: Buffer,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private tx<T>(orgId: string, actor: Actor, fn: (tx: TenantTx) => Promise<T>, timeoutMs?: number) {
    return withTenant(this.db, { organizationId: orgId, userId: actor.userId }, fn, timeoutMs ? { timeoutMs } : {});
  }
  private log(
    tx: TenantTx,
    orgId: string,
    actor: Actor,
    action: string,
    resourceType: string,
    resourceId: string,
    metadata?: Record<string, unknown>,
  ) {
    return this.audit.record(tx, {
      organizationId: orgId,
      actorUserId: actor.userId,
      actorType: actor.userId ? "user" : "system",
      action,
      resourceType,
      resourceId,
      requestId: actor.requestId ?? null,
      sourceIp: actor.ip ?? null,
      ...(metadata ? { metadata } : {}),
    });
  }

  // ================================================================== websites

  async listWebsites(orgId: string, actor: Actor) {
    const rows = await this.tx(orgId, actor, (tx) =>
      tx.website.findMany({
        where: { organizationId: orgId },
        include: { origins: { select: { origin: true } } },
        orderBy: { createdAt: "asc" },
      }),
    );
    return rows.map((w) => ({
      id: w.id,
      name: w.name,
      publicKey: w.publicKey,
      status: w.status,
      collectIpHash: w.collectIpHash,
      origins: w.origins.map((o) => o.origin).sort(),
      createdAt: w.createdAt,
    }));
  }

  async createWebsite(
    orgId: string,
    actor: Actor,
    input: { name: string; origins: string[]; collectIpHash?: boolean },
  ) {
    const id = uuidv7();
    return this.tx(orgId, actor, async (tx) => {
      const w = await tx.website.create({
        data: {
          id,
          organizationId: orgId,
          name: input.name,
          publicKey: makePublicKey(orgId, id),
          collectIpHash: input.collectIpHash ?? false,
        },
      });
      await tx.websiteOrigin.createMany({
        data: [...new Set(input.origins)].map((origin) => ({
          id: uuidv7(),
          organizationId: orgId,
          websiteId: id,
          origin,
        })),
      });
      await this.log(tx, orgId, actor, "website.created", "website", id, {
        name: input.name,
        origins: [...new Set(input.origins)].sort(),
      });
      return {
        id: w.id,
        name: w.name,
        publicKey: w.publicKey,
        status: w.status,
        collectIpHash: w.collectIpHash,
        origins: [...new Set(input.origins)].sort(),
      };
    });
  }

  async updateWebsite(
    orgId: string,
    actor: Actor,
    websiteId: string,
    input: { name?: string; status?: "active" | "disabled"; origins?: string[]; collectIpHash?: boolean },
  ) {
    await this.tx(orgId, actor, async (tx) => {
      const w = await tx.website.findFirst({
        where: { organizationId: orgId, id: websiteId },
        include: { origins: true },
      });
      if (!w) throw new NotFoundError();
      await tx.website.update({
        where: { id: w.id },
        data: {
          ...(input.name ? { name: input.name } : {}),
          ...(input.status ? { status: input.status } : {}),
          ...(input.collectIpHash !== undefined ? { collectIpHash: input.collectIpHash } : {}),
        },
      });
      if (input.origins) {
        await tx.websiteOrigin.deleteMany({ where: { organizationId: orgId, websiteId } });
        await tx.websiteOrigin.createMany({
          data: [...new Set(input.origins)].map((origin) => ({
            id: uuidv7(),
            organizationId: orgId,
            websiteId,
            origin,
          })),
        });
      }
      await this.log(tx, orgId, actor, "website.updated", "website", websiteId, {
        ...(input.name ? { name: input.name } : {}),
        ...(input.status ? { status: input.status } : {}),
        ...(input.collectIpHash !== undefined ? { collectIpHash: input.collectIpHash } : {}),
        ...(input.origins
          ? { origins: { from: w.origins.map((o) => o.origin).sort(), to: [...new Set(input.origins)].sort() } }
          : {}),
      });
    });
  }

  async rotateKey(orgId: string, actor: Actor, websiteId: string) {
    return this.tx(orgId, actor, async (tx) => {
      const r = await tx.website.updateMany({
        where: { organizationId: orgId, id: websiteId },
        data: { publicKey: makePublicKey(orgId, websiteId) },
      });
      if (r.count !== 1) throw new NotFoundError();
      await this.log(tx, orgId, actor, "website.key_rotated", "website", websiteId);
      const w = await tx.website.findUniqueOrThrow({ where: { id: websiteId }, select: { publicKey: true } });
      return { publicKey: w.publicKey };
    });
  }

  // ================================================================== purposes & versions

  async listPurposes(orgId: string, actor: Actor) {
    const rows = await this.tx(orgId, actor, (tx) =>
      tx.consentPurpose.findMany({
        where: { organizationId: orgId },
        include: {
          versions: {
            orderBy: { version: "desc" },
            take: 1,
            select: { version: true, text: true, noticeUrl: true, createdAt: true },
          },
        },
        orderBy: { createdAt: "asc" },
      }),
    );
    return rows.map((p) => ({
      key: p.key,
      name: p.name,
      description: p.description,
      legalBasis: p.legalBasis,
      isEssential: p.isEssential,
      expiresAfterDays: p.expiresAfterDays,
      status: p.status,
      currentVersion: p.versions[0] ?? null,
    }));
  }

  async createPurpose(
    orgId: string,
    actor: Actor,
    input: {
      key: string;
      name: string;
      description: string;
      legalBasis: string;
      isEssential?: boolean;
      expiresAfterDays?: number | null;
      text: string;
      noticeUrl?: string | null;
    },
  ) {
    try {
      return await this.tx(orgId, actor, async (tx) => {
        const p = await tx.consentPurpose.create({
          data: {
            id: uuidv7(),
            organizationId: orgId,
            key: input.key,
            name: input.name,
            description: input.description,
            legalBasis: input.legalBasis as never,
            isEssential: input.isEssential ?? false,
            expiresAfterDays: input.expiresAfterDays ?? null,
          },
        });
        await tx.consentVersion.create({
          data: {
            id: uuidv7(),
            organizationId: orgId,
            purposeId: p.id,
            version: 1,
            text: input.text,
            textHash: textHash(input.text),
            noticeUrl: input.noticeUrl ?? null,
            createdBy: actor.userId,
          },
        });
        await this.log(tx, orgId, actor, "consent_purpose.created", "consent_purpose", p.key, {
          legalBasis: p.legalBasis,
          isEssential: p.isEssential,
          version: 1,
        });
        return { key: p.key, name: p.name, version: 1 };
      });
    } catch (err) {
      if (isUnique(err)) throw new ConflictError("A purpose with this key already exists.");
      throw err;
    }
  }

  async updatePurpose(
    orgId: string,
    actor: Actor,
    key: string,
    input: { name?: string; description?: string; status?: "active" | "archived"; expiresAfterDays?: number | null },
  ) {
    await this.tx(orgId, actor, async (tx) => {
      const r = await tx.consentPurpose.updateMany({
        where: { organizationId: orgId, key },
        data: {
          ...(input.name ? { name: input.name } : {}),
          ...(input.description ? { description: input.description } : {}),
          ...(input.status ? { status: input.status } : {}),
          ...(input.expiresAfterDays !== undefined ? { expiresAfterDays: input.expiresAfterDays } : {}),
        },
      });
      if (r.count !== 1) throw new NotFoundError();
      await this.log(
        tx,
        orgId,
        actor,
        "consent_purpose.updated",
        "consent_purpose",
        key,
        input as Record<string, unknown>,
      );
    });
  }

  /** New wording is a new immutable version; earlier consents stay tied to the text people actually saw. */
  async publishVersion(orgId: string, actor: Actor, key: string, input: { text: string; noticeUrl?: string | null }) {
    return this.tx(orgId, actor, async (tx) => {
      const p = await tx.consentPurpose.findFirst({
        where: { organizationId: orgId, key },
        include: { versions: { orderBy: { version: "desc" }, take: 1 } },
      });
      if (!p) throw new NotFoundError();
      const latest = p.versions[0];
      if (
        latest &&
        latest.textHash.length &&
        Buffer.from(latest.textHash).equals(textHash(input.text)) &&
        (latest.noticeUrl ?? null) === (input.noticeUrl ?? null)
      ) {
        throw new ConflictError("This text is identical to the current version.");
      }
      const version = (latest?.version ?? 0) + 1;
      await tx.consentVersion.create({
        data: {
          id: uuidv7(),
          organizationId: orgId,
          purposeId: p.id,
          version,
          text: input.text,
          textHash: textHash(input.text),
          noticeUrl: input.noticeUrl ?? null,
          createdBy: actor.userId,
        },
      });
      await this.log(tx, orgId, actor, "consent_purpose.version_published", "consent_purpose", key, { version });
      return { key, version };
    });
  }

  async listVersions(orgId: string, actor: Actor, key: string) {
    return this.tx(orgId, actor, async (tx) => {
      const p = await tx.consentPurpose.findFirst({ where: { organizationId: orgId, key }, select: { id: true } });
      if (!p) throw new NotFoundError();
      const v = await tx.consentVersion.findMany({
        where: { organizationId: orgId, purposeId: p.id },
        orderBy: { version: "desc" },
      });
      return v.map((x) => ({
        version: x.version,
        text: x.text,
        textHash: Buffer.from(x.textHash).toString("hex"),
        noticeUrl: x.noticeUrl,
        createdAt: x.createdAt,
      }));
    });
  }

  // ================================================================== public configuration (SDK)

  /** Resolves a public key to its website + allowed origins. The org id inside the key selects the tenant. */
  /**
   * What every website visitor asks for (which website a key belongs to, its banner settings and its cookie list) is kept for a few seconds,
   * so a busy site does not hit the database on every page view. A change to a website, its allowed addresses or its settings reaches
   * visitors within that time. A key that is unknown is never kept.
   */
  private readonly publicCache = new TtlCache<unknown>(10_000, 2000);

  async resolvePublicKey(publicKey: string) {
    return (await this.publicCache.get(`k:${publicKey}`, () => this.loadPublicKey(publicKey), (v) => v === null)) as Awaited<ReturnType<ConsentService["loadPublicKey"]>>;
  }

  private async loadPublicKey(publicKey: string) {
    const ids = parsePublicKey(publicKey);
    if (!ids) return null;
    return withTenant(this.db, { organizationId: ids.organizationId, userId: null }, async (tx) => {
      const w = await tx.website.findFirst({
        where: { organizationId: ids.organizationId, publicKey },
        include: { origins: { select: { origin: true } } },
      });
      return w && w.status === "active"
        ? {
            organizationId: w.organizationId,
            websiteId: w.id,
            name: w.name,
            origins: new Set(w.origins.map((o) => o.origin)),
          }
        : null;
    });
  }

  async publicConfig(orgId: string, websiteId: string) {
    return (await this.publicCache.get(`c:${orgId}:${websiteId}`, () => this.loadPublicConfig(orgId, websiteId))) as Awaited<ReturnType<ConsentService["loadPublicConfig"]>>;
  }

  private async loadPublicConfig(orgId: string, websiteId: string) {
    const [site, purposes] = await withTenant(
      this.db,
      { organizationId: orgId, userId: null },
      async (tx) =>
        [
          await tx.website.findFirstOrThrow({
            where: { organizationId: orgId, id: websiteId },
            select: { name: true },
          }),
          await tx.consentPurpose.findMany({
            where: { organizationId: orgId, status: "active" },
            include: { versions: { orderBy: { version: "desc" }, take: 1 } },
            orderBy: [{ isEssential: "desc" }, { createdAt: "asc" }],
          }),
        ] as const,
    );
    return {
      website: { name: site.name },
      purposes: purposes
        .filter((p) => p.versions[0])
        .map((p) => ({
          key: p.key,
          name: p.name,
          description: p.description,
          legalBasis: p.legalBasis,
          isEssential: p.isEssential,
          version: p.versions[0]!.version,
          text: p.versions[0]!.text,
          noticeUrl: p.versions[0]!.noticeUrl,
        })),
    };
  }

  /**
   * Public cookie declaration of a website: what the cookie scanner found, with its classification.
   * Contains no visitor or organization data; the same information a cookie policy publishes.
   */
  async publicCookies(orgId: string, websiteId: string) {
    return (await this.publicCache.get(`p:${orgId}:${websiteId}`, () => this.loadPublicCookies(orgId, websiteId))) as Awaited<ReturnType<ConsentService["loadPublicCookies"]>>;
  }

  private async loadPublicCookies(orgId: string, websiteId: string) {
    return withTenant(this.db, { organizationId: orgId, userId: null }, (tx) =>
      tx.$queryRaw<
        { name: string; domain: string; path: string; category: string; provider: string | null; purpose: string; duration: string | null }[]
      >`
        SELECT cookie_name AS name, domain, cookie_path AS path, category::text AS category, provider, purpose, duration
        FROM cookie_inventory
        WHERE organization_id = ${orgId}::uuid AND website_id = ${websiteId}::uuid AND archived_at IS NULL
        ORDER BY category, cookie_name
        LIMIT 500`,
    );
  }

  // ================================================================== recording decisions

  /**
   * Records decisions atomically: subject, chained events, current-state projection, withdrawal
   * outbox messages and the receipt all come from ONE transaction. A per-website advisory lock keeps
   * the chain linear and gapless under concurrency.
   */
  async record(orgId: string, actor: Actor, input: RecordInput) {
    if (input.decisions.length === 0) throw new BadRequestError("No decisions given.");
    const keys = input.decisions.map((d) => d.purpose);
    if (new Set(keys).size !== keys.length) throw new BadRequestError("Each purpose may appear only once.");
    const hmac = subjectHmac(this.subjectKey, orgId, input.subjectKind, input.subjectRef);
    const occurredAt = new Date(Math.floor(this.now().getTime()));

    return this.tx(orgId, actor, async (tx) => {
      const website = await tx.website.findFirst({ where: { organizationId: orgId, id: input.websiteId } });
      if (!website || website.status !== "active") throw new WebsiteUnavailableError();
      const purposes = await tx.consentPurpose.findMany({
        where: { organizationId: orgId, key: { in: keys }, status: "active" },
        include: { versions: { orderBy: { version: "desc" }, take: 1 } },
      });
      const byKey = new Map(purposes.map((p) => [p.key, p]));
      for (const d of input.decisions) {
        const p = byKey.get(d.purpose);
        if (!p) throw new BadRequestError(`Unknown or archived purpose "${d.purpose}".`);
        if (!p.versions[0]) throw new BadRequestError(`Purpose "${d.purpose}" has no published text.`);
        // Strictly necessary processing does not rest on consent, so it cannot be refused or withdrawn here.
        if (p.isEssential && d.action !== "grant")
          throw new BadRequestError(`"${d.purpose}" is strictly necessary and cannot be refused.`);
      }

      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"consent:" + website.id}, 0))`;
      let subject = await tx.dataSubject.findFirst({ where: { organizationId: orgId, subjectRefHmac: hmac } });
      if (!subject)
        subject = await tx.dataSubject.create({ data: { id: uuidv7(), organizationId: orgId, subjectRefHmac: hmac } });

      const head = await tx.consentEvent.findFirst({
        where: { websiteId: website.id },
        orderBy: { seq: "desc" },
        select: { seq: true, hash: true },
      });
      let seq = head?.seq ?? 0n;
      let prev = head ? Buffer.from(head.hash) : null;
      const ip = website.collectIpHash && input.clientIp ? hashIp(this.subjectKey, orgId, input.clientIp) : null;
      const recorded: { purpose: string; action: string; eventId: string; seq: string; hash: string }[] = [];

      for (const d of input.decisions) {
        const p = byKey.get(d.purpose)!;
        const v = p.versions[0]!;
        seq += 1n;
        const e = {
          organizationId: orgId,
          websiteId: website.id,
          seq,
          dataSubjectId: subject.id,
          purposeId: p.id,
          consentVersionId: v.id,
          action: d.action,
          method: input.method,
          jurisdiction: input.jurisdiction ?? null,
          sdkVersion: input.sdkVersion ?? null,
          ipHash: ip,
          actorUserId: actor.userId,
          occurredAt,
        };
        const hash = computeConsentHash(prev, e);
        const id = uuidv7();
        await tx.consentEvent.create({ data: { id, ...e, prevHash: prev, hash } });
        const status = STATUS_FOR[d.action];
        const expiresAt =
          status === "granted" && p.expiresAfterDays ? new Date(occurredAt.getTime() + p.expiresAfterDays * DAY) : null;
        const priorRecord = await tx.consentRecord.findUnique({ where: { dataSubjectId_purposeId: { dataSubjectId: subject.id, purposeId: p.id } }, select: { status: true } });
        await tx.consentRecord.upsert({
          where: { dataSubjectId_purposeId: { dataSubjectId: subject.id, purposeId: p.id } },
          create: {
            organizationId: orgId,
            dataSubjectId: subject.id,
            purposeId: p.id,
            status,
            consentVersionId: v.id,
            lastEventId: id,
            expiresAt,
          },
          update: { status, consentVersionId: v.id, lastEventId: id, expiresAt },
        });
        const webhookEvent = d.action === "withdraw" ? "consent.withdrawn" : priorRecord ? "consent.updated" : "consent.created";
        const webhookEndpoints = await tx.webhookEndpoint.findMany({
          where: { organizationId: orgId, isActive: true, events: { has: webhookEvent } },
          select: { id: true },
        });
        if (webhookEndpoints.length) await tx.webhookDelivery.createMany({
          data: webhookEndpoints.map(endpoint => ({
            organizationId: orgId, endpointId: endpoint.id, eventType: webhookEvent,
            payload: { websiteId: website.id, purpose: p.key, action: d.action, eventId: id, occurredAt: occurredAt.toISOString() },
          })),
        });
        if (d.action === "withdraw") {
          // Reliable delivery to downstream systems (webhooks, Phase 7) via the transactional outbox.
          await tx.outboxEvent.create({
            data: {
              id: uuidv7(),
              organizationId: orgId,
              type: "consent.withdrawn",
              payload: {
                websiteId: website.id,
                purpose: p.key,
                subjectId: subject.id,
                eventId: id,
                occurredAt: occurredAt.toISOString(),
              },
            },
          });
        }
        recorded.push({
          purpose: p.key,
          action: d.action,
          eventId: id,
          seq: seq.toString(),
          hash: hash.toString("hex"),
        });
        prev = hash;
      }
      const receipt = await this.receiptFor(tx, orgId, subject.id);
      return { subjectId: subject.id, recorded, receipt };
    });
  }

  /** Withdraw specific purposes, or everything currently granted. Withdrawing must be as easy as giving consent. */
  async withdraw(
    orgId: string,
    actor: Actor,
    input: {
      websiteId: string;
      subjectKind: SubjectKind;
      subjectRef: string;
      purposes?: string[];
      method: RecordInput["method"];
    },
  ) {
    let purposes = input.purposes;
    if (!purposes?.length) {
      const current = await this.lookup(orgId, actor, input.subjectKind, input.subjectRef);
      purposes = current.found
        ? current.consents.filter((c) => c.status === "granted" || c.status === "expired").map((c) => c.purpose)
        : [];
    }
    if (!purposes.length) throw new ConflictError("There is no consent to withdraw.");
    return this.record(orgId, actor, {
      websiteId: input.websiteId,
      subjectKind: input.subjectKind,
      subjectRef: input.subjectRef,
      method: input.method,
      decisions: purposes.map((p) => ({ purpose: p, action: "withdraw" as const })),
    });
  }

  // ================================================================== lookups, receipts, verification

  private async findSubject(tx: TenantTx, orgId: string, kind: SubjectKind, ref: string) {
    return tx.dataSubject.findFirst({
      where: { organizationId: orgId, subjectRefHmac: subjectHmac(this.subjectKey, orgId, kind, ref) },
    });
  }

  private async currentState(tx: TenantTx, orgId: string, subjectId: string) {
    const now = this.now();
    const rows = await tx.consentRecord.findMany({
      where: { organizationId: orgId, dataSubjectId: subjectId },
      include: { purpose: true, version: true },
      orderBy: { purpose: { createdAt: "asc" } },
    });
    const events = await tx.consentEvent.findMany({
      where: { organizationId: orgId, id: { in: rows.map((r) => r.lastEventId) } },
    });
    const byId = new Map(events.map((e) => [e.id, e]));
    return rows.map((r) => {
      const e = byId.get(r.lastEventId)!;
      const expired = r.status === "granted" && r.expiresAt !== null && r.expiresAt <= now;
      return { r, e, effective: expired ? ("expired" as const) : r.status };
    });
  }

  private async receiptFor(tx: TenantTx, orgId: string, subjectId: string): Promise<string> {
    const state = await this.currentState(tx, orgId, subjectId);
    const consents: ReceiptConsent[] = state.map(({ r, e, effective }) => ({
      purpose: r.purpose.key,
      purposeName: r.purpose.name,
      legalBasis: r.purpose.legalBasis,
      status: effective,
      version: r.version.version,
      textHash: Buffer.from(r.version.textHash).toString("hex"),
      eventId: e.id,
      eventSeq: e.seq.toString(),
      eventHash: Buffer.from(e.hash).toString("hex"),
      website: e.websiteId,
      at: e.occurredAt.toISOString(),
    }));
    return this.signer.sign({
      v: 1,
      iss: "consentos",
      iat: Math.floor(this.now().getTime() / 1000),
      organization: orgId,
      subject: subjectId,
      consents,
    });
  }

  async lookup(orgId: string, actor: Actor, kind: SubjectKind, subjectRef: string) {
    return this.tx(orgId, actor, async (tx) => {
      const subject = await this.findSubject(tx, orgId, kind, subjectRef);
      if (!subject) return { found: false as const };
      const state = await this.currentState(tx, orgId, subject.id);
      const history = await tx.consentEvent.findMany({
        where: { organizationId: orgId, dataSubjectId: subject.id },
        include: {
          purpose: { select: { key: true, name: true } },
          version: { select: { version: true } },
          website: { select: { name: true } },
        },
        orderBy: [{ occurredAt: "desc" }, { seq: "desc" }],
        take: 200,
      });
      return {
        found: true as const,
        subjectId: subject.id,
        consents: state.map(({ r, effective }) => ({
          purpose: r.purpose.key,
          purposeName: r.purpose.name,
          status: effective,
          version: r.version.version,
          expiresAt: r.expiresAt,
          updatedAt: r.updatedAt,
        })),
        history: history.map((h) => ({
          id: h.id,
          seq: h.seq.toString(),
          website: h.website.name,
          purpose: h.purpose.key,
          purposeName: h.purpose.name,
          version: h.version.version,
          action: h.action,
          method: h.method,
          jurisdiction: h.jurisdiction,
          occurredAt: h.occurredAt,
          hash: Buffer.from(h.hash).toString("hex"),
        })),
      };
    });
  }

  async receipt(orgId: string, actor: Actor, kind: SubjectKind, subjectRef: string) {
    return this.tx(orgId, actor, async (tx) => {
      const subject = await this.findSubject(tx, orgId, kind, subjectRef);
      if (!subject) throw new NotFoundError("No consent records for this person.");
      return { receipt: await this.receiptFor(tx, orgId, subject.id) };
    });
  }

  /** The latest consent events, newest first, for the Consent records page. People appear only as a short pseudonymous id. */
  async recent(orgId: string, actor: Actor, q: { websiteId?: string | undefined; limit: number }) {
    return this.tx(orgId, actor, async (tx) => {
      const rows = await tx.consentEvent.findMany({
        where: { organizationId: orgId, ...(q.websiteId ? { websiteId: q.websiteId } : {}) },
        include: { purpose: { select: { key: true, name: true } }, version: { select: { version: true } }, website: { select: { name: true } } },
        orderBy: [{ occurredAt: "desc" }, { seq: "desc" }],
        take: q.limit,
      });
      return rows.map((h) => ({
        id: h.id, seq: h.seq.toString(), website: h.website.name, purpose: h.purpose.key, purposeName: h.purpose.name,
        version: h.version.version, action: h.action, method: h.method, jurisdiction: h.jurisdiction, occurredAt: h.occurredAt,
        person: h.dataSubjectId.slice(-8),
      }));
    });
  }

  async jwks() {
    return this.signer.jwks();
  }

  async verifyChain(orgId: string, actor: Actor, websiteId: string): Promise<ChainVerdict> {
    return this.tx(
      orgId,
      actor,
      async (tx) => {
        const w = await tx.website.findFirst({ where: { organizationId: orgId, id: websiteId }, select: { id: true } });
        if (!w) throw new NotFoundError();
        const rows = await tx.consentEvent.findMany({ where: { websiteId }, orderBy: { seq: "asc" } });
        return verifyConsentChain(
          rows.map((r) => ({
            organizationId: r.organizationId,
            websiteId: r.websiteId,
            seq: r.seq,
            dataSubjectId: r.dataSubjectId,
            purposeId: r.purposeId,
            consentVersionId: r.consentVersionId,
            action: r.action,
            method: r.method,
            jurisdiction: r.jurisdiction,
            sdkVersion: r.sdkVersion,
            ipHash: r.ipHash ? Buffer.from(r.ipHash) : null,
            actorUserId: r.actorUserId,
            occurredAt: r.occurredAt,
            prevHash: r.prevHash ? Buffer.from(r.prevHash) : null,
            hash: Buffer.from(r.hash),
          })),
        );
      },
      60_000,
    );
  }

  // ================================================================== analytics

  async analytics(orgId: string, actor: Actor, q: { websiteId?: string; from: Date; to: Date }) {
    return this.tx(orgId, actor, async (tx) => {
      const now = this.now();
      const websiteFilter = q.websiteId ? Prisma.sql`AND website_id = ${q.websiteId}::uuid` : Prisma.empty;
      const daily = await tx.$queryRaw<{ day: Date; action: string; n: bigint }[]>`
        SELECT date_trunc('day', occurred_at) AS day, action::text AS action, count(*) AS n
        FROM consent_events
        WHERE organization_id = ${orgId}::uuid AND occurred_at >= ${q.from} AND occurred_at < ${q.to} ${websiteFilter}
        GROUP BY 1, 2 ORDER BY 1`;
      const purposes = await tx.consentPurpose.findMany({
        where: { organizationId: orgId },
        select: { id: true, key: true, name: true },
        orderBy: { createdAt: "asc" },
      });
      const records = await tx.consentRecord.groupBy({
        by: ["purposeId", "status"],
        where: { organizationId: orgId },
        _count: { _all: true },
      });
      const expired = await tx.consentRecord.groupBy({
        by: ["purposeId"],
        where: { organizationId: orgId, status: "granted", expiresAt: { lte: now } },
        _count: { _all: true },
      });
      const expiredBy = new Map(expired.map((e) => [e.purposeId, e._count._all]));
      const byPurpose = purposes.map((p) => {
        const c = (s: string) => records.find((r) => r.purposeId === p.id && r.status === s)?._count._all ?? 0;
        const exp = expiredBy.get(p.id) ?? 0;
        return {
          purpose: p.key,
          name: p.name,
          granted: c("granted") - exp,
          expired: exp,
          denied: c("denied"),
          withdrawn: c("withdrawn"),
        };
      });
      const totals = byPurpose.reduce(
        (a, p) => ({
          granted: a.granted + p.granted,
          expired: a.expired + p.expired,
          denied: a.denied + p.denied,
          withdrawn: a.withdrawn + p.withdrawn,
        }),
        { granted: 0, expired: 0, denied: 0, withdrawn: 0 },
      );
      const events = daily.reduce(
        (a, d) => ({ ...a, [d.action]: (a[d.action] ?? 0) + Number(d.n) }),
        {} as Record<string, number>,
      );
      return {
        from: q.from,
        to: q.to,
        current: totals,
        events: { grant: events.grant ?? 0, deny: events.deny ?? 0, withdraw: events.withdraw ?? 0 },
        byPurpose,
        daily: daily.map((d) => ({ day: d.day.toISOString().slice(0, 10), action: d.action, count: Number(d.n) })),
      };
    });
  }
}

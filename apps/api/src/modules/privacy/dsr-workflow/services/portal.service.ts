import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { DsrPermissions } from '../domain/permissions.js';
import { Actor, DomainError } from '../domain/types.js';
import { toSubjectView, type MessageRow } from '../domain/visibility.js';
import { recordAudit } from '../infra/audit.js';
import { getIntegration, type Tx } from '../infra/integration.js';
import { afterCommit, isUuid, withTenant } from '../infra/tenant.js';
import { assertOpen, loadWorkflow, requirePermission } from './context.js';

/**
 * Data-subject portal authentication.
 *
 *   staff invite (dsr:communicate) ──email link──▶ subject opens /portal#token=<invite>
 *   POST start {invite}            ──email code──▶ 6-digit one-time code (10 min, 5 attempts)
 *   POST verify {challenge, code}  ─────────────▶ session token (30 min, bearer, in memory only)
 *
 * Every token is "<organizationId>.<256-bit secret>". The organization prefix only selects the
 * tenant context; possession of the secret is what authenticates. Only SHA-256 hashes are stored.
 * The invite proves control of the mailbox recorded on the request at invite time; the code proves
 * it again at sign-in, so a leaked or forwarded link alone is not sufficient.
 * Staff identity verification (privacy_identity_verification_*) remains the gate for fulfillment;
 * portal sign-in does not mark a request as identity-verified.
 */
export const PORTAL_INVITE_TTL_HOURS = 7 * 24;
export const PORTAL_CODE_TTL_MINUTES = 10;
export const PORTAL_SESSION_TTL_MINUTES = 30;
const MAX_CODES_PER_INVITE_PER_15_MIN = 5;
const TOKEN_RE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/i;

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
const newToken = (organizationId: string) => `${organizationId}.${randomBytes(32).toString('base64url')}`;
const codeHashFor = (secret: string, code: string) => sha256(`${secret}:${code}`);

function parseToken(token: unknown): { organizationId: string; secret: string } | null {
  if (typeof token !== 'string') return null;
  const m = TOKEN_RE.exec(token);
  if (!m || !isUuid(m[1])) return null;
  return { organizationId: m[1]!.toLowerCase(), secret: m[2]! };
}

const invalidLink = () => new DomainError('NOT_FOUND', 'This link is invalid or has expired. Ask the organization for a new one.', 404);
const invalidSession = () => new DomainError('UNAUTHENTICATED', 'Your portal session has expired. Sign in again.', 401);

export interface SubjectSession { organizationId: string; requestId: string; sessionId: string }

// ----------------------------------------------------------------------------------- staff side

export function createPortalInvite(actor: Actor, requestId: string) {
  requirePermission(actor, DsrPermissions.COMMUNICATE);
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    assertOpen(await loadWorkflow(tx, actor, requestId));
    const now = new Date();
    // One outstanding invitation per request: issuing a new one revokes the previous link (sessions
    // already opened from it keep running until their own short expiry or an explicit revoke).
    await tx.dsrSubjectPortalToken.updateMany({
      where: { organizationId: actor.organizationId, requestId, kind: 'INVITE', revokedAt: null },
      data: { revokedAt: now },
    });
    const token = newToken(actor.organizationId);
    const expiresAt = new Date(now.getTime() + PORTAL_INVITE_TTL_HOURS * 3_600_000);
    const invite = await tx.dsrSubjectPortalToken.create({
      data: { organizationId: actor.organizationId, requestId, kind: 'INVITE', tokenHash: sha256(token), expiresAt, createdBy: actor.id },
      select: { id: true, expiresAt: true, createdAt: true },
    });
    await recordAudit(tx, {
      organizationId: actor.organizationId, requestId, actorId: actor.id,
      action: 'dsr.portal.invite_created', entityType: 'DsrSubjectPortalToken', entityId: invite.id,
      metadata: { expiresAt: expiresAt.toISOString() },
    });
    const integ = getIntegration();
    const base = (integ.publicWebUrl ?? '').replace(/\/+$/, '');
    afterCommit(tx, async () => {
      const result = base
        ? await integ.subjectNotifier.sendPortalInvite({ organizationId: actor.organizationId, requestId, link: `${base}/portal#token=${token}`, expiresAt })
        : 'NOT_CONFIGURED';
      await withTenant(actor.organizationId, actor.id, (t) => recordAudit(t, {
        organizationId: actor.organizationId, requestId, actorId: actor.id,
        action: 'dsr.portal.invite_delivery', entityType: 'DsrSubjectPortalToken', entityId: invite.id,
        metadata: { deliveryStatus: result },
      }));
    });
    return { inviteId: invite.id, expiresAt: invite.expiresAt, delivery: 'QUEUED' as const };
  });
}

export function listPortalAccess(actor: Actor, requestId: string) {
  requirePermission(actor, DsrPermissions.READ);
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    await loadWorkflow(tx, actor, requestId);
    const now = new Date();
    const [invites, activeSessions, lastSignIn] = await Promise.all([
      tx.dsrSubjectPortalToken.findMany({
        where: { organizationId: actor.organizationId, requestId, kind: 'INVITE' },
        select: { id: true, expiresAt: true, revokedAt: true, createdAt: true, createdBy: true },
        orderBy: { createdAt: 'desc' }, take: 20,
      }),
      tx.dsrSubjectPortalToken.count({
        where: { organizationId: actor.organizationId, requestId, kind: 'SESSION', revokedAt: null, expiresAt: { gt: now } },
      }),
      tx.dsrSubjectPortalToken.findFirst({
        where: { organizationId: actor.organizationId, requestId, kind: 'SESSION' },
        select: { createdAt: true }, orderBy: { createdAt: 'desc' },
      }),
    ]);
    return {
      invites: invites.map((i) => ({ ...i, status: i.revokedAt ? 'REVOKED' : i.expiresAt <= now ? 'EXPIRED' : 'ACTIVE' })),
      activeSessions,
      lastSignInAt: lastSignIn?.createdAt ?? null,
    };
  });
}

/** Revokes every invitation, pending code and session for the request. */
export function revokePortalAccess(actor: Actor, requestId: string) {
  requirePermission(actor, DsrPermissions.COMMUNICATE);
  return withTenant(actor.organizationId, actor.id, async (tx) => {
    await loadWorkflow(tx, actor, requestId);
    const res = await tx.dsrSubjectPortalToken.updateMany({
      where: { organizationId: actor.organizationId, requestId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await recordAudit(tx, {
      organizationId: actor.organizationId, requestId, actorId: actor.id,
      action: 'dsr.portal.access_revoked', entityType: 'DsrWorkflow', entityId: requestId, metadata: { revoked: res.count },
    });
    return { revoked: res.count };
  });
}

// --------------------------------------------------------------------------------- subject side

async function activeInvite(tx: Tx, organizationId: string, tokenHash: string, now: Date) {
  const invite = await tx.dsrSubjectPortalToken.findFirst({ where: { organizationId, tokenHash, kind: 'INVITE' } });
  if (!invite || invite.revokedAt || invite.expiresAt <= now) return null;
  const wf = await tx.dsrWorkflow.findFirst({ where: { organizationId, requestId: invite.requestId }, select: { stage: true } });
  if (!wf || wf.stage === 'CLOSED') return null;
  return invite;
}

/** Step 1: exchange an invitation link for a one-time code sent to the address on file. */
export async function startPortalSignIn(inviteToken: unknown) {
  const parsed = parseToken(inviteToken);
  if (!parsed) throw invalidLink();
  const { organizationId } = parsed;
  const out = await withTenant(organizationId, async (tx) => {
    const now = new Date();
    const invite = await activeInvite(tx, organizationId, sha256(inviteToken as string), now);
    if (!invite) return null;
    const recent = await tx.dsrSubjectPortalToken.count({
      where: { organizationId, parentId: invite.id, kind: 'CHALLENGE', createdAt: { gt: new Date(now.getTime() - 15 * 60_000) } },
    });
    if (recent >= MAX_CODES_PER_INVITE_PER_15_MIN) return 'RATE_LIMITED' as const;
    // Only the newest code is valid.
    await tx.dsrSubjectPortalToken.updateMany({
      where: { organizationId, parentId: invite.id, kind: 'CHALLENGE', consumedAt: null, revokedAt: null },
      data: { revokedAt: now },
    });
    const challenge = newToken(organizationId);
    const secret = challenge.split('.')[1]!;
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const expiresAt = new Date(now.getTime() + PORTAL_CODE_TTL_MINUTES * 60_000);
    const row = await tx.dsrSubjectPortalToken.create({
      data: {
        organizationId, requestId: invite.requestId, kind: 'CHALLENGE', parentId: invite.id,
        tokenHash: sha256(challenge), codeHash: codeHashFor(secret, code), expiresAt, maxAttempts: 5,
      },
    });
    await recordAudit(tx, {
      organizationId, requestId: invite.requestId, actorType: 'DATA_SUBJECT',
      action: 'dsr.portal.code_issued', entityType: 'DsrSubjectPortalToken', entityId: row.id,
    });
    const requestId = invite.requestId;
    afterCommit(tx, async () => {
      await getIntegration().subjectNotifier.sendPortalCode({ organizationId, requestId, code, expiresAt });
    });
    return { challenge, expiresAt };
  });
  if (out === null) throw invalidLink();
  if (out === 'RATE_LIMITED') throw new DomainError('RATE_LIMITED', 'Too many codes requested. Wait a few minutes and try again.', 429);
  return out;
}

/**
 * Step 2: verify the one-time code. The attempt counter is committed BEFORE the result is reported,
 * so a wrong code can never be retried for free by provoking a rollback.
 */
export async function verifyPortalCode(challengeToken: unknown, code: unknown) {
  const parsed = parseToken(challengeToken);
  if (!parsed || typeof code !== 'string' || !/^\d{6}$/.test(code)) throw invalidLink();
  const { organizationId, secret } = parsed;
  const outcome = await withTenant(organizationId, async (tx) => {
    const now = new Date();
    const ch = await tx.dsrSubjectPortalToken.findFirst({
      where: { organizationId, tokenHash: sha256(challengeToken as string), kind: 'CHALLENGE' },
    });
    if (!ch || ch.consumedAt || ch.revokedAt || ch.expiresAt <= now || !ch.parentId || !ch.codeHash) return { kind: 'invalid' as const };
    const invite = await tx.dsrSubjectPortalToken.findFirst({ where: { organizationId, id: ch.parentId, kind: 'INVITE' } });
    if (!invite || invite.revokedAt || invite.expiresAt <= now) return { kind: 'invalid' as const };
    const counted = await tx.dsrSubjectPortalToken.updateMany({
      where: { id: ch.id, organizationId, consumedAt: null, revokedAt: null, attempts: { lt: ch.maxAttempts } },
      data: { attempts: { increment: 1 } },
    });
    if (counted.count !== 1) return { kind: 'locked' as const };
    const presented = Buffer.from(codeHashFor(secret, code), 'hex');
    const expected = Buffer.from(ch.codeHash, 'hex');
    if (presented.length !== expected.length || !timingSafeEqual(presented, expected)) {
      await recordAudit(tx, {
        organizationId, requestId: ch.requestId, actorType: 'DATA_SUBJECT',
        action: 'dsr.portal.code_rejected', entityType: 'DsrSubjectPortalToken', entityId: ch.id,
        metadata: { attempt: ch.attempts + 1 },
      });
      return { kind: 'wrong' as const, remaining: Math.max(0, ch.maxAttempts - ch.attempts - 1) };
    }
    await tx.dsrSubjectPortalToken.update({ where: { id: ch.id }, data: { consumedAt: now } });
    const session = newToken(organizationId);
    const expiresAt = new Date(now.getTime() + PORTAL_SESSION_TTL_MINUTES * 60_000);
    const row = await tx.dsrSubjectPortalToken.create({
      data: { organizationId, requestId: ch.requestId, kind: 'SESSION', parentId: invite.id, tokenHash: sha256(session), expiresAt },
    });
    await recordAudit(tx, {
      organizationId, requestId: ch.requestId, actorType: 'DATA_SUBJECT',
      action: 'dsr.portal.signed_in', entityType: 'DsrSubjectPortalToken', entityId: row.id,
    });
    return { kind: 'ok' as const, session, expiresAt };
  });
  if (outcome.kind === 'ok') return { session: outcome.session, expiresAt: outcome.expiresAt };
  if (outcome.kind === 'wrong')
    throw new DomainError('INVALID_CODE', 'That code is not correct.', 401, { attemptsRemaining: outcome.remaining });
  if (outcome.kind === 'locked')
    throw new DomainError('CODE_LOCKED', 'Too many incorrect attempts. Request a new code.', 429);
  throw invalidLink();
}

/** Resolves a bearer session token. Revoking the parent invitation ends its sessions immediately. */
export async function resolveSubjectSession(sessionToken: unknown): Promise<SubjectSession> {
  const parsed = parseToken(sessionToken);
  if (!parsed) throw invalidSession();
  const { organizationId } = parsed;
  const s = await withTenant(organizationId, async (tx) => {
    const now = new Date();
    const row = await tx.dsrSubjectPortalToken.findFirst({
      where: { organizationId, tokenHash: sha256(sessionToken as string), kind: 'SESSION' },
      include: { parent: { select: { revokedAt: true } } },
    });
    if (!row || row.revokedAt || row.expiresAt <= now || row.parent?.revokedAt) return null;
    return { organizationId, requestId: row.requestId, sessionId: row.id };
  });
  if (!s) throw invalidSession();
  return s;
}

export function endSubjectSession(session: SubjectSession) {
  return withTenant(session.organizationId, async (tx) => {
    await tx.dsrSubjectPortalToken.updateMany({
      where: { id: session.sessionId, organizationId: session.organizationId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  });
}

/** Everything the subject may see about their own request; no staff identities or internal notes. */
export function getSubjectPortalView(session: SubjectSession) {
  const { organizationId, requestId } = session;
  return withTenant(organizationId, async (tx) => {
    const now = new Date();
    const [request, org, wf, messages, grants, verification] = await Promise.all([
      tx.privacyRequest.findFirst({ where: { organizationId, id: requestId }, select: { requestType: true, status: true, createdAt: true, identityVerificationRequired: true } }),
      tx.organization.findFirst({ where: { id: organizationId }, select: { name: true } }),
      tx.dsrWorkflow.findFirst({ where: { organizationId, requestId }, select: { stage: true, dueAt: true, slaStatus: true, completedAt: true } }),
      tx.dsrMessage.findMany({ where: { organizationId, requestId, visibility: 'SUBJECT_VISIBLE' }, orderBy: { createdAt: 'asc' } }),
      tx.dsrExportGrant.findMany({
        where: { organizationId, requestId, revokedAt: null, expiresAt: { gt: now }, evidence: { deletedAt: null } },
        include: { evidence: { select: { fileName: true, mimeType: true, sizeBytes: true } } },
        orderBy: { createdAt: 'desc' },
      }),
      tx.$queryRaw<Array<{ decision: string | null }>>`
        SELECT d.decision FROM privacy_identity_verification_attempts a
        LEFT JOIN privacy_identity_verification_decisions d ON d.organization_id = a.organization_id AND d.verification_id = a.id
        WHERE a.organization_id = ${organizationId}::uuid AND a.request_id = ${requestId}::uuid
        ORDER BY a.created_at DESC, a.id DESC LIMIT 1`,
    ]);
    if (!request || !wf) throw invalidSession();
    const decision = verification[0]?.decision ?? null;
    return {
      organizationName: org?.name ?? '',
      request: { type: request.requestType, receivedAt: request.createdAt, status: request.status },
      workflow: { stage: wf.stage, dueAt: wf.dueAt, completed: !!wf.completedAt },
      identityVerification: !request.identityVerificationRequired ? 'NOT_REQUIRED' : decision === 'VERIFIED' ? 'VERIFIED' : decision === 'REJECTED' ? 'REJECTED' : 'PENDING',
      messages: toSubjectView(messages as MessageRow[]),
      downloads: grants
        .filter((g) => g.downloadCount < g.maxDownloads)
        .map((g) => ({ grantId: g.id, fileName: g.evidence.fileName, mimeType: g.evidence.mimeType, sizeBytes: g.evidence.sizeBytes, expiresAt: g.expiresAt, downloadsRemaining: g.maxDownloads - g.downloadCount })),
      canReply: wf.stage !== 'CLOSED',
    };
  });
}

export const _test = { parseToken, codeHashFor };

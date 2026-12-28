import type { Logger } from "pino";
import { AppError, BadRequestError, RateLimitedError, UnauthorizedError } from "../../common/errors.js";
import { Prisma, type Db } from "../../database/index.js";
import type { EmailSender } from "../notifications/index.js";
import { uuidv7 } from "../../utils/uuid.js";
import type { AccessTokenService } from "./access-tokens.js";
import { generateOpaqueToken, hashToken, type PasswordHasher } from "./crypto.js";
import { rateKey, type RateLimiter } from "./rate-limiter.js";

export interface AuthSettings {
  refreshTokenTtlDays: number;
  sessionAbsoluteDays: number;
  refreshReuseGraceSeconds: number;
  loginMaxPerEmail: number;
  loginMaxPerIp: number;
  rateWindowSeconds: number;
  lockoutThreshold: number;
  publicWebUrl: string;
}

export interface ClientInfo {
  ip: string | null;
  userAgent: string | null;
}

export interface MfaChallengeIssued {
  mfaRequired: true;
  challengeToken: string;
  expiresIn: number;
}

/** The slice of MfaService that login and password reset depend on. */
export interface MfaChallenges {
  createChallenge(userId: string): Promise<{ challengeToken: string; expiresIn: number }>;
  revokeChallenges(userId: string): Promise<void>;
}

export interface IssuedSession {
  accessToken: string;
  expiresIn: number;
  /** Present when a new refresh token was minted (absent for concurrent-refresh grace responses). */
  refreshToken?: string;
  refreshExpiresAt?: Date;
  user: { id: string; email: string; displayName: string };
}

const VERIFY_TTL_MS = 24 * 3600_000;
const RESET_TTL_MS = 30 * 60_000;
const DAY_MS = 86_400_000;
/** A network counts as "known" for lockout purposes if the user signed in successfully from it this recently. */
const KNOWN_NETWORK_DAYS = 90;

/** Generic messages: never reveal whether an account exists. */
const INVALID_CREDENTIALS = "Invalid email or password.";
const INVALID_LINK = "This link is invalid or has expired.";

export class EmailNotVerifiedError extends AppError {
  constructor() {
    super(403, "email_not_verified", "Verify your email address before signing in.");
  }
}
export class AccountUnavailableError extends AppError {
  constructor() {
    super(403, "account_unavailable", "This account is not available. Contact support.");
  }
}
function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

export class AuthService {
  constructor(
    private readonly db: Db,
    private readonly passwords: PasswordHasher,
    private readonly accessTokens: AccessTokenService,
    private readonly limiter: RateLimiter,
    private readonly email: EmailSender,
    private readonly logger: Logger,
    private readonly s: AuthSettings,
    private readonly mfa: MfaChallenges,
    private readonly now: () => Date = () => new Date(),
  ) {}

  // ------------------------------------------------------------------ registration & verification

  /** Always resolves the same way whether or not the email is already registered. */
  async register(input: { email: string; password: string; displayName: string }, client: ClientInfo): Promise<void> {
    await this.enforce(rateKey("register-ip", client.ip ?? "unknown"), this.s.loginMaxPerIp);
    // Per address too: registering an existing email mails its owner, so this caps inbox flooding.
    await this.enforce(rateKey("register-email", input.email), 3);
    const passwordHash = await this.passwords.hash(input.password); // hash first: equal timing on both paths
    try {
      const user = await this.db.user.create({
        data: { id: uuidv7(), email: input.email, passwordHash, displayName: input.displayName },
      });
      await this.sendVerification(user.id, user.email, user.displayName);
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      // Tell the real owner, not the requester (the response is identical either way).
      const existing = await this.db.user.findUnique({ where: { email: input.email } });
      if (existing && existing.status === "active") {
        if (!existing.emailVerifiedAt) {
          // Signed up before but never verified: send a fresh verification link, which is what they need.
          // The password is NOT replaced (that would let someone pre-set a password on another person's address).
          await this.sendVerification(existing.id, existing.email, existing.displayName);
        } else {
          this.deliver({
            template: "account_exists",
            to: existing.email,
            data: {
              name: existing.displayName,
              loginLink: `${this.s.publicWebUrl}/login`,
              resetLink: `${this.s.publicWebUrl}/forgot-password`,
            },
          });
        }
      }
    }
  }

  async resendVerification(email: string, client: ClientInfo): Promise<void> {
    await this.enforce(rateKey("resend-email", email), 3);
    await this.enforce(rateKey("resend-ip", client.ip ?? "unknown"), this.s.loginMaxPerIp);
    const user = await this.db.user.findUnique({ where: { email } });
    if (user && !user.emailVerifiedAt && user.status === "active")
      await this.sendVerification(user.id, user.email, user.displayName);
  }

  async verifyEmail(token: string): Promise<void> {
    const t = await this.consumeAuthToken(token, "email_verify");
    await this.db.user.update({ where: { id: t.userId }, data: { emailVerifiedAt: this.now() } });
  }

  // ------------------------------------------------------------------ login

  async login(
    input: { email: string; password: string },
    client: ClientInfo,
  ): Promise<IssuedSession | MfaChallengeIssued> {
    await this.enforce(rateKey("login-ip", client.ip ?? "unknown"), this.s.loginMaxPerIp);
    await this.enforce(rateKey("login-email", input.email), this.s.loginMaxPerEmail);

    const user = await this.db.user.findUnique({ where: { email: input.email } });
    if (!user) {
      await this.passwords.verifyDummy(input.password);
      await this.recordLogin(null, "bad_credentials", client);
      throw new UnauthorizedError(INVALID_CREDENTIALS);
    }

    const now = this.now();
    const ok = await this.passwords.verify(user.passwordHash, input.password); // verify even when locked: equal timing
    if (user.lockedUntil && user.lockedUntil > now) {
      // Lockout must not become a way to keep a real user out: anyone who knows the email can trigger it.
      // While locked, the CORRECT password is still accepted from a network this user has successfully
      // signed in from before (a second factor, if enabled, is still required). Everyone else stays locked.
      const trusted = ok && (await this.isKnownNetwork(user.id, client.ip, now));
      if (!trusted) {
        await this.recordLogin(user.id, "locked", client);
        throw new UnauthorizedError(INVALID_CREDENTIALS); // same response as a wrong password
      }
      await this.securityEvent(user.id, "login_during_lockout", "low", { network: client.ip });
    }
    if (!ok) {
      await this.registerFailure(user.id, user.email, user.displayName, user.failedLoginCount + 1);
      await this.recordLogin(user.id, "bad_credentials", client);
      throw new UnauthorizedError(INVALID_CREDENTIALS);
    }

    // Below this line the caller has proven knowledge of the password, so specific errors are safe.
    if (user.status !== "active") {
      await this.recordLogin(user.id, "suspended", client);
      throw new AccountUnavailableError();
    }
    if (!user.emailVerifiedAt) throw new EmailNotVerifiedError();

    // The password is proven: reset failure counters before any second factor.
    const data: Prisma.UserUpdateInput = { failedLoginCount: 0, lockedUntil: null };
    if (this.passwords.needsRehash(user.passwordHash)) data.passwordHash = await this.passwords.hash(input.password);
    await this.db.user.update({ where: { id: user.id }, data });
    await this.limiter.reset(rateKey("login-email", input.email));

    if (user.mfaEnabledAt) {
      // No session and no cookie yet: only a short-lived, single-purpose challenge.
      await this.recordLogin(user.id, "mfa_required", client);
      return { mfaRequired: true, ...(await this.mfa.createChallenge(user.id)) };
    }
    await this.recordLogin(user.id, "success", client);
    return this.startSession(user, client);
  }

  /**
   * Signs in a person whose email the sign-in provider (Google or Microsoft) has verified. Only people who already have an active,
   * email-verified account can come in this way: an account that was never verified is refused, so nobody can pre-register someone
   * else's address and take it over. A second factor, if the person turned one on, is still required.
   */
  async signInVerified(email: string, client: ClientInfo): Promise<IssuedSession | MfaChallengeIssued | "no_account" | "unavailable"> {
    await this.enforce(rateKey("sso-ip", client.ip ?? "unknown"), this.s.loginMaxPerIp);
    const user = await this.db.user.findUnique({ where: { email } });
    if (!user || !user.emailVerifiedAt) { await this.recordLogin(user?.id ?? null, "bad_credentials", client); return "no_account"; }
    if (user.status !== "active") { await this.recordLogin(user.id, "suspended", client); return "unavailable"; }
    if (user.mfaEnabledAt) {
      await this.recordLogin(user.id, "mfa_required", client);
      return { mfaRequired: true, ...(await this.mfa.createChallenge(user.id)) };
    }
    await this.recordLogin(user.id, "success", client);
    return this.startSession(user, client);
  }

  /**
   * Company sign-in (SAML): the identity provider has vouched for this address. The account must be a managed one: an active member
   * of this organization and of no other (decided in the database by saml_managed_user). Two-step sign-in still applies.
   */
  async signInManaged(orgId: string, email: string, client: ClientInfo): Promise<IssuedSession | MfaChallengeIssued | "no_account" | "unavailable"> {
    await this.enforce(rateKey("sso-ip", client.ip ?? "unknown"), this.s.loginMaxPerIp);
    const rows = await this.db.$queryRaw<{ user_id: string }[]>`SELECT user_id FROM saml_managed_user(${orgId}::uuid, ${email})`;
    const id = rows[0]?.user_id;
    const user = id ? await this.db.user.findUnique({ where: { id } }) : null;
    if (!user) { await this.recordLogin(null, "bad_credentials", client); return "no_account"; }
    if (user.status !== "active") { await this.recordLogin(user.id, "suspended", client); return "unavailable"; }
    if (user.mfaEnabledAt) {
      await this.recordLogin(user.id, "mfa_required", client);
      return { mfaRequired: true, ...(await this.mfa.createChallenge(user.id)) };
    }
    await this.recordLogin(user.id, "success", client);
    return this.startSession(user, client);
  }

  /** Second half of an MFA sign-in, after MfaService.completeChallenge succeeded. Module-internal. */
  async completeMfaLogin(
    user: { id: string; email: string; displayName: string },
    client: ClientInfo,
  ): Promise<IssuedSession> {
    await this.recordLogin(user.id, "success", client);
    return this.startSession(user, client);
  }

  /** Records a failed second factor in the login history. Module-internal. */
  async recordMfaFailure(userId: string | null, client: ClientInfo): Promise<void> {
    await this.recordLogin(userId, "mfa_failed", client);
  }

  /** A previous successful sign-in (full, incl. any second factor) from the same truncated network. */
  private async isKnownNetwork(userId: string, ip: string | null, now: Date): Promise<boolean> {
    if (!ip) return false;
    const seen = await this.db.loginEvent.findFirst({
      where: { userId, result: "success", ipTruncated: ip, createdAt: { gte: new Date(now.getTime() - KNOWN_NETWORK_DAYS * DAY_MS) } },
      select: { id: true },
    });
    return !!seen;
  }

  /** Progressive lockout: after the threshold, 15 min doubling per further failure, capped at 24 h. */
  private async registerFailure(userId: string, email: string, name: string, failures: number): Promise<void> {
    const over = failures - this.s.lockoutThreshold;
    const lockedUntil = over >= 0 ? new Date(this.now().getTime() + Math.min(15 * 2 ** over, 1440) * 60_000) : null;
    await this.db.user.update({
      where: { id: userId },
      data: { failedLoginCount: failures, ...(lockedUntil ? { lockedUntil } : {}) },
    });
    if (over === 0) {
      await this.securityEvent(userId, "account_locked", "medium", { failures });
      this.deliver({ template: "security_alert", to: email, data: { name, reason: "account_locked" } });
    }
  }

  private async startSession(
    user: { id: string; email: string; displayName: string },
    client: ClientInfo,
  ): Promise<IssuedSession> {
    const now = this.now();
    const session = await this.db.session.create({
      data: {
        id: uuidv7(),
        userId: user.id,
        ipTruncated: client.ip,
        userAgentSummary: client.userAgent,
        expiresAt: new Date(now.getTime() + this.s.sessionAbsoluteDays * DAY_MS),
      },
    });
    const { token, expiresAt } = await this.mintRefreshToken(this.db, session.id, uuidv7(), session.expiresAt);
    return {
      accessToken: await this.accessTokens.issue({ userId: user.id, sessionId: session.id }, now),
      expiresIn: this.accessTokens.ttlSeconds,
      refreshToken: token,
      refreshExpiresAt: expiresAt,
      user: { id: user.id, email: user.email, displayName: user.displayName },
    };
  }

  private async mintRefreshToken(
    tx: Prisma.TransactionClient | Db,
    sessionId: string,
    familyId: string,
    sessionExpiresAt: Date,
  ) {
    const token = generateOpaqueToken();
    const expiresAt = new Date(
      Math.min(this.now().getTime() + this.s.refreshTokenTtlDays * DAY_MS, sessionExpiresAt.getTime()),
    );
    const row = await tx.refreshToken.create({
      data: { id: uuidv7(), sessionId, familyId, tokenHash: hashToken(token), expiresAt },
    });
    return { token, expiresAt, id: row.id };
  }

  // ------------------------------------------------------------------ refresh (rotation + reuse detection)

  async refresh(refreshToken: string | undefined): Promise<IssuedSession> {
    if (!refreshToken) throw new UnauthorizedError();
    const now = this.now();
    const row = await this.db.refreshToken.findUnique({
      where: { tokenHash: hashToken(refreshToken) },
      include: { session: { include: { user: true } } },
    });
    if (!row || row.revokedAt) throw new UnauthorizedError();
    const { session } = row;
    const user = session.user;

    if (row.usedAt) {
      const elapsedMs = now.getTime() - row.usedAt.getTime();
      const withinGrace =
        elapsedMs >= 0 &&
        elapsedMs <= this.s.refreshReuseGraceSeconds * 1000;
      if (
        withinGrace &&
        row.expiresAt > now &&
        !session.revokedAt &&
        session.expiresAt > now &&
        user.status === "active"
      ) {
        // Concurrent refresh (e.g. two tabs): the other request already rotated and set the new cookie.
        // Return an access token only; no new refresh token, and the plaintext successor is never stored.
        return this.issueAccessOnly(user, session.id, now);
      }
      await this.handleReuse(row.familyId, session.id, user);
      throw new UnauthorizedError();
    }

    if (row.expiresAt <= now || session.revokedAt || session.expiresAt <= now || user.status !== "active") {
      throw new UnauthorizedError();
    }

    const rotated = await this.db.$transaction(async (tx) => {
      // Atomic claim: only one concurrent request can mark this token used.
      const claim = await tx.refreshToken.updateMany({
        where: { id: row.id, usedAt: null, revokedAt: null },
        data: { usedAt: now },
      });
      if (claim.count === 0) return null;
      const next = await this.mintRefreshToken(tx, session.id, row.familyId, session.expiresAt);
      await tx.refreshToken.update({ where: { id: row.id }, data: { replacedById: next.id } });
      await tx.session.update({ where: { id: session.id }, data: { lastSeenAt: now } });
      return next;
    });
    if (!rotated) {
      // Another request may have claimed the token, or the session may
      // have been revoked while this request was waiting.
      const current = await this.db.refreshToken.findUnique({
        where: { id: row.id },
        include: { session: { include: { user: true } } },
      });

      if (!current || current.revokedAt || !current.usedAt) {
        throw new UnauthorizedError();
      }

      const elapsedMs = now.getTime() - current.usedAt.getTime();
      const withinGrace =
        elapsedMs >= 0 &&
        elapsedMs <= this.s.refreshReuseGraceSeconds * 1000;

      const currentSession = current.session;
      const currentUser = currentSession.user;

      const sessionActive =
        !currentSession.revokedAt &&
        currentSession.expiresAt > now &&
        current.expiresAt > now &&
        currentUser.status === "active";

      if (withinGrace && sessionActive) {
        return this.issueAccessOnly(currentUser, currentSession.id, now);
      }

      if (!currentSession.revokedAt && currentUser.status === "active") {
        await this.handleReuse(
          current.familyId,
          currentSession.id,
          currentUser,
        );
      }

      throw new UnauthorizedError();
    }

    return {
      ...(await this.issueAccessOnly(user, session.id, now)),
      refreshToken: rotated.token,
      refreshExpiresAt: rotated.expiresAt,
    };
  }

  private async issueAccessOnly(
    user: { id: string; email: string; displayName: string },
    sessionId: string,
    now: Date,
  ): Promise<IssuedSession> {
    return {
      accessToken: await this.accessTokens.issue({ userId: user.id, sessionId }, now),
      expiresIn: this.accessTokens.ttlSeconds,
      user: { id: user.id, email: user.email, displayName: user.displayName },
    };
  }

  /** A rotated token was presented again: assume theft. Kill the whole family and its session. */
  private async handleReuse(
    familyId: string,
    sessionId: string,
    user: { id: string; email: string; displayName: string },
  ): Promise<void> {
    const now = this.now();
    await this.db.$transaction([
      this.db.refreshToken.updateMany({ where: { familyId, revokedAt: null }, data: { revokedAt: now } }),
      this.db.session.updateMany({
        where: { id: sessionId, revokedAt: null },
        data: { revokedAt: now, revokedReason: "refresh_token_reuse" },
      }),
    ]);
    await this.securityEvent(user.id, "refresh_token_reuse", "high", { sessionId });
    this.deliver({
      template: "security_alert",
      to: user.email,
      data: { name: user.displayName, reason: "refresh_token_reuse" },
    });
    this.logger.warn({ userId: user.id, sessionId }, "refresh token reuse detected; session revoked");
  }

  // ------------------------------------------------------------------ logout & sessions

  async logout(refreshToken: string | undefined): Promise<void> {
    if (!refreshToken) return; // idempotent
    const row = await this.db.refreshToken.findUnique({ where: { tokenHash: hashToken(refreshToken) } });
    if (row) await this.revokeSession(row.sessionId, "logout");
  }

  async revokeSession(sessionId: string, reason: string): Promise<void> {
    const now = this.now();
    await this.db.$transaction([
      this.db.session.updateMany({
        where: { id: sessionId, revokedAt: null },
        data: { revokedAt: now, revokedReason: reason },
      }),
      this.db.refreshToken.updateMany({ where: { sessionId, revokedAt: null }, data: { revokedAt: now } }),
    ]);
  }

  async listSessions(userId: string) {
    return this.db.session.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: this.now() } },
      select: {
        id: true,
        userAgentSummary: true,
        ipTruncated: true,
        lastSeenAt: true,
        createdAt: true,
        expiresAt: true,
      },
      orderBy: { lastSeenAt: "desc" },
    });
  }

  /** Scoped by userId: another user's session id behaves exactly like a non-existent one. */
  async revokeOwnSession(userId: string, sessionId: string): Promise<boolean> {
    const s = await this.db.session.findFirst({ where: { id: sessionId, userId, revokedAt: null } });
    if (!s) return false;
    await this.revokeSession(s.id, "user_revoked");
    return true;
  }

  async loginHistory(userId: string, limit = 50) {
    return this.db.loginEvent.findMany({
      where: { userId },
      select: { result: true, ipTruncated: true, userAgentSummary: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: limit,
    });
  }

  /** Called by the authenticate middleware on every request: revocation is immediate. */
  async validateSession(userId: string, sessionId: string): Promise<boolean> {
    const s = await this.db.session.findUnique({
      where: { id: sessionId },
      select: { userId: true, revokedAt: true, expiresAt: true, user: { select: { status: true } } },
    });
    return !!s && s.userId === userId && !s.revokedAt && s.expiresAt > this.now() && s.user.status === "active";
  }

  async getProfile(userId: string) {
    return this.db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { id: true, email: true, displayName: true, emailVerifiedAt: true, mfaEnabledAt: true, platformRole: true, createdAt: true },
    });
  }

  // ------------------------------------------------------------------ password reset

  async forgotPassword(email: string, client: ClientInfo): Promise<void> {
    await this.enforce(rateKey("forgot-email", email), 3);
    await this.enforce(rateKey("forgot-ip", client.ip ?? "unknown"), this.s.loginMaxPerIp);
    const user = await this.db.user.findUnique({ where: { email } });
    if (!user || user.status !== "active") return; // identical response, nothing sent
    const now = this.now();
    // Only the newest link works.
    await this.db.authToken.updateMany({
      where: { userId: user.id, purpose: "password_reset", consumedAt: null },
      data: { consumedAt: now },
    });
    const token = generateOpaqueToken();
    await this.db.authToken.create({
      data: {
        id: uuidv7(),
        userId: user.id,
        purpose: "password_reset",
        tokenHash: hashToken(token),
        expiresAt: new Date(now.getTime() + RESET_TTL_MS),
      },
    });
    this.deliver({
      template: "password_reset",
      to: user.email,
      data: { name: user.displayName, link: `${this.s.publicWebUrl}/reset-password#token=${token}` },
    });
  }

  /**
   * Change password while signed in (ASVS V2.1.5): requires the current password, keeps this session,
   * signs out every other session (a stolen session should not survive the change), and notifies the user.
   */
  async changePassword(
    userId: string,
    currentSessionId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    const key = rateKey("change-password", userId);
    const r = await this.limiter.hit(key, 5, this.s.rateWindowSeconds);
    if (!r.allowed) throw new RateLimitedError(r.retryAfterSeconds);
    const user = await this.db.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await this.passwords.verify(user.passwordHash, currentPassword))) {
      throw new AppError(401, "password_incorrect", "The current password is incorrect.");
    }
    if (await this.passwords.verify(user.passwordHash, newPassword)) {
      throw new AppError(400, "password_unchanged", "Choose a password different from your current one.");
    }
    const passwordHash = await this.passwords.hash(newPassword);
    const now = this.now();
    await this.db.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { passwordHash } });
      await tx.session.updateMany({
        where: { userId, revokedAt: null, id: { not: currentSessionId } },
        data: { revokedAt: now, revokedReason: "password_changed" },
      });
      await tx.refreshToken.updateMany({
        where: { session: { userId, id: { not: currentSessionId } }, revokedAt: null },
        data: { revokedAt: now },
      });
    });
    await this.limiter.reset(key);
    await this.mfa.revokeChallenges(userId);
    await this.securityEvent(userId, "password_changed", "medium", {});
    this.deliver({ template: "password_changed", to: user.email, data: { name: user.displayName } });
  }

  async resetPassword(token: string, newPassword: string): Promise<void> {
    const passwordHash = await this.passwords.hash(newPassword);
    const t = await this.consumeAuthToken(token, "password_reset");
    const now = this.now();
    const user = await this.db.$transaction(async (tx) => {
      const u = await tx.user.update({
        where: { id: t.userId },
        data: { passwordHash, failedLoginCount: 0, lockedUntil: null },
      });
      // Opening the reset link proves control of the mailbox, so it also verifies a not-yet-verified address.
      if (!u.emailVerifiedAt) await tx.user.update({ where: { id: u.id }, data: { emailVerifiedAt: now } });
      // A reset proves control of the mailbox; every existing session may belong to an attacker.
      await tx.session.updateMany({
        where: { userId: u.id, revokedAt: null },
        data: { revokedAt: now, revokedReason: "password_reset" },
      });
      await tx.refreshToken.updateMany({
        where: { session: { userId: u.id }, revokedAt: null },
        data: { revokedAt: now },
      });
      return u;
    });
    await this.mfa.revokeChallenges(user.id);
    await this.securityEvent(user.id, "password_reset", "medium", {});
    this.deliver({ template: "password_changed", to: user.email, data: { name: user.displayName } });
  }

  // ------------------------------------------------------------------ helpers

  private async sendVerification(userId: string, email: string, name: string): Promise<void> {
    const now = this.now();
    await this.db.authToken.updateMany({
      where: { userId, purpose: "email_verify", consumedAt: null },
      data: { consumedAt: now },
    });
    const token = generateOpaqueToken();
    await this.db.authToken.create({
      data: {
        id: uuidv7(),
        userId,
        purpose: "email_verify",
        tokenHash: hashToken(token),
        expiresAt: new Date(now.getTime() + VERIFY_TTL_MS),
      },
    });
    this.deliver({
      template: "verify_email",
      to: email,
      data: { name, link: `${this.s.publicWebUrl}/verify-email#token=${token}` },
    });
  }

  /** Single use, atomically: concurrent redemptions of the same token cannot both succeed. */
  private async consumeAuthToken(token: string, purpose: "email_verify" | "password_reset") {
    const now = this.now();
    const row = await this.db.authToken.findUnique({ where: { tokenHash: hashToken(token) } });
    if (!row || row.purpose !== purpose || row.consumedAt || row.expiresAt <= now)
      throw new BadRequestError(INVALID_LINK);
    const claimed = await this.db.authToken.updateMany({
      where: { id: row.id, consumedAt: null },
      data: { consumedAt: now },
    });
    if (claimed.count !== 1) throw new BadRequestError(INVALID_LINK);
    return row;
  }

  private async enforce(key: string, limit: number): Promise<void> {
    const r = await this.limiter.hit(key, limit, this.s.rateWindowSeconds);
    if (!r.allowed) throw new RateLimitedError(r.retryAfterSeconds);
  }

  private async recordLogin(
    userId: string | null,
    result: "success" | "bad_credentials" | "locked" | "mfa_required" | "mfa_failed" | "suspended",
    client: ClientInfo,
  ) {
    await this.db.loginEvent.create({
      data: { id: uuidv7(), userId, result, ipTruncated: client.ip, userAgentSummary: client.userAgent },
    });
  }

  private async securityEvent(userId: string, type: string, severity: string, details: Record<string, unknown>) {
    // createMany: no RETURNING, which RLS would refuse for platform-level (NULL org) rows.
    await this.db.securityEvent.createMany({
      data: [{ id: uuidv7(), userId, type, severity, details: details as Prisma.InputJsonValue }],
    });
  }

  /** Email delivery must not change response timing or outcome; failures are logged, never swallowed silently. */
  private deliver(message: Parameters<EmailSender["send"]>[0]): void {
    this.email
      .send(message)
      .catch((err: unknown) => this.logger.error({ err, template: message.template }, "email delivery failed"));
  }
}

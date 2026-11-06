import type { Logger } from "pino";
import { AppError, ConflictError, RateLimitedError, UnauthorizedError } from "../../common/errors.js";
import { Prisma, type Db } from "../../database/index.js";
import type { EmailSender } from "../notifications/index.js";
import { uuidv7 } from "../../utils/uuid.js";
import { generateOpaqueToken, hashToken, type PasswordHasher } from "./crypto.js";
import { rateKey, type RateLimiter } from "./rate-limiter.js";
import { generateRecoveryCode, hashRecoveryCode, RECOVERY_CODE_COUNT } from "./recovery-codes.js";
import type { SecretBox } from "./secret-box.js";
import { generateTotpSecret, otpauthUri, base32Encode, verifyTotp } from "./totp.js";

export const MFA_CHALLENGE_TTL_MS = 5 * 60_000;
/** Attempts per challenge. 5 guesses against 3 valid codes (drift window) out of 10^6 ≈ 1.5e-5. */
export const MFA_ATTEMPTS_PER_CHALLENGE = 5;
/** Across challenges: stops an attacker who knows the password from cycling challenges. */
export const MFA_ATTEMPTS_PER_USER = 20;

const INVALID_CODE = "The code is invalid or has already been used.";
const CHALLENGE_EXPIRED = "This sign-in attempt has expired. Please sign in again.";

export class InvalidMfaCodeError extends AppError {
  constructor() {
    super(401, "mfa_invalid", INVALID_CODE);
  }
}
export class WrongPasswordError extends AppError {
  constructor() {
    // The caller is already authenticated, so a specific message does not enable enumeration.
    super(401, "password_incorrect", "The password is incorrect.");
  }
}

export interface MfaUser {
  id: string;
  email: string;
  displayName: string;
}

/** AAD binds a sealed TOTP secret to its user row (see SecretBox). */
const aad = (userId: string) => `consentos:mfa-totp:${userId}`;

export class MfaService {
  constructor(
    private readonly db: Db,
    private readonly passwords: PasswordHasher,
    private readonly box: SecretBox,
    private readonly pepper: Buffer,
    private readonly limiter: RateLimiter,
    private readonly email: EmailSender,
    private readonly logger: Logger,
    private readonly issuer: string,
    private readonly rateWindowSeconds: number,
    private readonly now: () => Date = () => new Date(),
  ) {}

  // ------------------------------------------------------------------ enrolment

  /** Step 1: re-authenticate with the password, then create a pending (not yet active) secret. */
  async beginSetup(userId: string, password: string): Promise<{ otpauthUri: string; secret: string }> {
    const user = await this.requirePassword(userId, password);
    if (user.mfaEnabledAt) throw new ConflictError("Multi-factor authentication is already enabled.");
    const secret = generateTotpSecret();
    await this.db.user.update({
      where: { id: userId },
      data: { mfaSecretEnc: this.box.seal(secret, aad(userId)), mfaLastUsedStep: null },
    });
    return {
      otpauthUri: otpauthUri({ issuer: this.issuer, account: user.email, secret }),
      secret: base32Encode(secret),
    };
  }

  /** Step 2: prove the authenticator works. Activates MFA and returns recovery codes exactly once. */
  async confirmSetup(userId: string, code: string): Promise<{ recoveryCodes: string[] }> {
    await this.enforceUserLimit(userId);
    const user = await this.db.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.mfaEnabledAt) throw new ConflictError("Multi-factor authentication is already enabled.");
    if (!user.mfaSecretEnc) throw new ConflictError("Start multi-factor setup first.");
    const step = verifyTotp(this.box.open(Buffer.from(user.mfaSecretEnc), aad(userId)), code, this.now().getTime());
    if (step === null) throw new InvalidMfaCodeError();

    const recoveryCodes = Array.from({ length: RECOVERY_CODE_COUNT }, generateRecoveryCode);
    const activated = await this.db.$transaction(async (tx) => {
      const r = await tx.user.updateMany({
        where: { id: userId, mfaEnabledAt: null },
        data: { mfaEnabledAt: this.now(), mfaLastUsedStep: BigInt(step) },
      });
      if (r.count !== 1) return false; // concurrent confirmation won
      await this.replaceRecoveryCodes(tx, userId, recoveryCodes);
      return true;
    });
    if (!activated) throw new ConflictError("Multi-factor authentication is already enabled.");
    await this.securityEvent(userId, "mfa_enabled", "medium");
    this.deliver({ template: "mfa_enabled", to: user.email, data: { name: user.displayName } });
    return { recoveryCodes };
  }

  // ------------------------------------------------------------------ sign-in challenge

  /** Called by login after a correct password. The challenge is NOT a session and cannot authenticate requests. */
  async createChallenge(userId: string): Promise<{ challengeToken: string; expiresIn: number }> {
    const token = generateOpaqueToken();
    await this.db.authToken.create({
      data: {
        id: uuidv7(),
        userId,
        purpose: "mfa_challenge",
        tokenHash: hashToken(token),
        expiresAt: new Date(this.now().getTime() + MFA_CHALLENGE_TTL_MS),
      },
    });
    return { challengeToken: token, expiresIn: MFA_CHALLENGE_TTL_MS / 1000 };
  }

  /** Verifies a challenge with a TOTP code or a recovery code. Returns the user on success. */
  async completeChallenge(
    challengeToken: string,
    proof: { code?: string; recoveryCode?: string },
  ): Promise<{ user: MfaUser; usedRecoveryCode: boolean }> {
    const now = this.now();
    const challenge = await this.db.authToken.findUnique({
      where: { tokenHash: hashToken(challengeToken) },
      include: { user: true },
    });
    if (!challenge || challenge.purpose !== "mfa_challenge" || challenge.consumedAt || challenge.expiresAt <= now) {
      throw new UnauthorizedError(CHALLENGE_EXPIRED);
    }
    const { user } = challenge;
    if (user.status !== "active" || !user.mfaEnabledAt || !user.mfaSecretEnc)
      throw new UnauthorizedError(CHALLENGE_EXPIRED);

    // Per-challenge budget: once exhausted, the challenge is destroyed and the password must be re-entered.
    const perChallenge = await this.limiter.hit(
      rateKey("mfa-challenge", challenge.id),
      MFA_ATTEMPTS_PER_CHALLENGE,
      600,
    );
    if (!perChallenge.allowed) {
      await this.db.authToken.updateMany({ where: { id: challenge.id, consumedAt: null }, data: { consumedAt: now } });
      throw new UnauthorizedError(CHALLENGE_EXPIRED);
    }
    await this.enforceUserLimit(user.id);

    const ok = proof.code
      ? await this.acceptTotp(user.id, Buffer.from(user.mfaSecretEnc), proof.code)
      : proof.recoveryCode
        ? await this.acceptRecoveryCode(user.id, proof.recoveryCode)
        : false;
    if (!ok) throw new InvalidMfaCodeError();

    // Single use: a concurrent completion of the same challenge cannot mint a second session.
    const claimed = await this.db.authToken.updateMany({
      where: { id: challenge.id, consumedAt: null },
      data: { consumedAt: now },
    });
    if (claimed.count !== 1) throw new UnauthorizedError(CHALLENGE_EXPIRED);
    await this.limiter.reset(rateKey("mfa-user", user.id));
    if (proof.recoveryCode) {
      await this.securityEvent(user.id, "mfa_recovery_code_used", "medium");
      const remaining = await this.db.mfaRecoveryCode.count({ where: { userId: user.id, usedAt: null } });
      if (remaining <= 2) this.logger.info({ userId: user.id, remaining }, "user is running low on recovery codes");
    }
    return {
      user: { id: user.id, email: user.email, displayName: user.displayName },
      usedRecoveryCode: !!proof.recoveryCode,
    };
  }

  /** Password resets must not leave an attacker's in-flight challenges alive. */
  async revokeChallenges(userId: string): Promise<void> {
    await this.db.authToken.updateMany({
      where: { userId, purpose: "mfa_challenge", consumedAt: null },
      data: { consumedAt: this.now() },
    });
  }

  // ------------------------------------------------------------------ management (authenticated)

  async disable(userId: string, password: string, code: string): Promise<void> {
    const user = await this.requirePassword(userId, password);
    if (!user.mfaEnabledAt || !user.mfaSecretEnc)
      throw new ConflictError("Multi-factor authentication is not enabled.");
    await this.enforceUserLimit(userId);
    if (!(await this.acceptTotp(userId, Buffer.from(user.mfaSecretEnc), code))) throw new InvalidMfaCodeError();
    const now = this.now();

    // Disable MFA and invalidate all existing sessions atomically.
    await this.db.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: {
          mfaSecretEnc: null,
          mfaEnabledAt: null,
          mfaLastUsedStep: null,
        },
      });

      await tx.mfaRecoveryCode.deleteMany({ where: { userId } });

      await tx.session.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now, revokedReason: "mfa_disabled" },
      });

      await tx.refreshToken.updateMany({
        where: { session: { is: { userId } }, revokedAt: null },
        data: { revokedAt: now },
      });
    });
    await this.revokeChallenges(userId);
    await this.securityEvent(userId, "mfa_disabled", "high");
    this.deliver({ template: "mfa_disabled", to: user.email, data: { name: user.displayName } });
  }

  async regenerateRecoveryCodes(userId: string, code: string): Promise<{ recoveryCodes: string[] }> {
    const user = await this.db.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.mfaEnabledAt || !user.mfaSecretEnc)
      throw new ConflictError("Multi-factor authentication is not enabled.");
    await this.enforceUserLimit(userId);
    if (!(await this.acceptTotp(userId, Buffer.from(user.mfaSecretEnc), code))) throw new InvalidMfaCodeError();
    const recoveryCodes = Array.from({ length: RECOVERY_CODE_COUNT }, generateRecoveryCode);
    await this.db.$transaction((tx) => this.replaceRecoveryCodes(tx, userId, recoveryCodes));
    await this.securityEvent(userId, "mfa_recovery_codes_regenerated", "medium");
    this.deliver({ template: "recovery_codes_regenerated", to: user.email, data: { name: user.displayName } });
    return { recoveryCodes };
  }

  async status(userId: string): Promise<{ enabled: boolean; recoveryCodesRemaining: number }> {
    const user = await this.db.user.findUniqueOrThrow({ where: { id: userId }, select: { mfaEnabledAt: true } });
    const remaining = user.mfaEnabledAt ? await this.db.mfaRecoveryCode.count({ where: { userId, usedAt: null } }) : 0;
    return { enabled: !!user.mfaEnabledAt, recoveryCodesRemaining: remaining };
  }

  // ------------------------------------------------------------------ helpers

  /**
   * Replay protection, atomically: the code's time step must be strictly newer than the last one used.
   * Two concurrent requests with the same code cannot both pass.
   */
  private async acceptTotp(userId: string, sealedSecret: Buffer, code: string): Promise<boolean> {
    const step = verifyTotp(this.box.open(sealedSecret, aad(userId)), code, this.now().getTime());
    if (step === null) return false;
    const updated = await this.db.user.updateMany({
      where: { id: userId, OR: [{ mfaLastUsedStep: null }, { mfaLastUsedStep: { lt: BigInt(step) } }] },
      data: { mfaLastUsedStep: BigInt(step) },
    });
    return updated.count === 1;
  }

  private async acceptRecoveryCode(userId: string, code: string): Promise<boolean> {
    const r = await this.db.mfaRecoveryCode.updateMany({
      where: { userId, codeHash: hashRecoveryCode(code, this.pepper), usedAt: null },
      data: { usedAt: this.now() },
    });
    return r.count === 1;
  }

  private async replaceRecoveryCodes(tx: Prisma.TransactionClient, userId: string, codes: string[]): Promise<void> {
    await tx.mfaRecoveryCode.deleteMany({ where: { userId } });
    await tx.mfaRecoveryCode.createMany({
      data: codes.map((c) => ({ id: uuidv7(), userId, codeHash: hashRecoveryCode(c, this.pepper) })),
    });
  }

  private async requirePassword(userId: string, password: string) {
    const key = rateKey("reauth", userId);
    const r = await this.limiter.hit(key, 5, this.rateWindowSeconds);
    if (!r.allowed) throw new RateLimitedError(r.retryAfterSeconds);
    const user = await this.db.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await this.passwords.verify(user.passwordHash, password))) throw new WrongPasswordError();
    await this.limiter.reset(key);
    return user;
  }

  private async enforceUserLimit(userId: string): Promise<void> {
    const r = await this.limiter.hit(rateKey("mfa-user", userId), MFA_ATTEMPTS_PER_USER, this.rateWindowSeconds);
    if (!r.allowed) throw new RateLimitedError(r.retryAfterSeconds);
  }

  private async securityEvent(userId: string, type: string, severity: string): Promise<void> {
    await this.db.securityEvent.createMany({ data: [{ id: uuidv7(), userId, type, severity }] });
  }

  private deliver(message: Parameters<EmailSender["send"]>[0]): void {
    this.email
      .send(message)
      .catch((err: unknown) => this.logger.error({ err, template: message.template }, "email delivery failed"));
  }
}

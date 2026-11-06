import { createPrivateKey, createPublicKey, randomUUID, type KeyObject } from "node:crypto";
import { SignJWT, jwtVerify, errors as joseErrors } from "jose";

export const ACCESS_TOKEN_ISSUER = "consentos-api";
export const ACCESS_TOKEN_AUDIENCE = "consentos-app";

export interface AccessTokenClaims {
  userId: string;
  sessionId: string;
}

export class InvalidAccessTokenError extends Error {}

/**
 * EdDSA (Ed25519) access tokens (ADR-0003). Claims are deliberately minimal - no roles or org:
 * authorization is resolved server-side on every request so revocation takes effect immediately.
 */
export class AccessTokenService {
  private readonly privateKey: KeyObject;
  private readonly publicKey: KeyObject;

  constructor(
    privateKeyPem: string,
    private readonly keyId: string,
    readonly ttlSeconds: number,
  ) {
    this.privateKey = createPrivateKey(privateKeyPem);
    if (this.privateKey.asymmetricKeyType !== "ed25519") throw new Error("JWT_SIGNING_KEY must be an Ed25519 key");
    this.publicKey = createPublicKey(this.privateKey);
  }

  async issue(claims: AccessTokenClaims, now: Date = new Date()): Promise<string> {
    const iat = Math.floor(now.getTime() / 1000);
    return new SignJWT({ sid: claims.sessionId })
      .setProtectedHeader({ alg: "EdDSA", kid: this.keyId, typ: "at+jwt" })
      .setSubject(claims.userId)
      .setIssuer(ACCESS_TOKEN_ISSUER)
      .setAudience(ACCESS_TOKEN_AUDIENCE)
      .setIssuedAt(iat)
      .setExpirationTime(iat + this.ttlSeconds)
      .setJti(randomUUID())
      .sign(this.privateKey);
  }

  async verify(token: string): Promise<AccessTokenClaims> {
    try {
      const { payload, protectedHeader } = await jwtVerify(token, this.publicKey, {
        algorithms: ["EdDSA"], // never accept "none" or HMAC algorithm-confusion
        issuer: ACCESS_TOKEN_ISSUER,
        audience: ACCESS_TOKEN_AUDIENCE,
        typ: "at+jwt",
        clockTolerance: 5,
        requiredClaims: ["sub", "sid", "exp", "iat", "jti"],
      });
      if (protectedHeader.kid !== this.keyId) throw new InvalidAccessTokenError("unknown key id");
      if (typeof payload.sub !== "string" || typeof payload.sid !== "string")
        throw new InvalidAccessTokenError("bad claims");
      return { userId: payload.sub, sessionId: payload.sid };
    } catch (err) {
      if (err instanceof InvalidAccessTokenError) throw err;
      if (err instanceof joseErrors.JOSEError) throw new InvalidAccessTokenError(err.code);
      throw err;
    }
  }
}

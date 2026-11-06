import type { CookieOptions, Request, Response } from "express";

/**
 * __Host- prefix: browser enforces Secure, Path=/ and no Domain, so a compromised subdomain
 * cannot plant or overwrite the cookie. Browsers accept Secure cookies on http://localhost for dev.
 */
export const REFRESH_COOKIE = "__Host-cos_rt";

const BASE: CookieOptions = { httpOnly: true, secure: true, sameSite: "strict", path: "/" };

export function setRefreshCookie(res: Response, token: string, expiresAt: Date): void {
  res.cookie(REFRESH_COOKIE, token, { ...BASE, expires: expiresAt });
}

export function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE, BASE);
}

export function readRefreshCookie(req: Request): string | undefined {
  const v = (req.cookies as Record<string, unknown> | undefined)?.[REFRESH_COOKIE];
  return typeof v === "string" && /^[A-Za-z0-9_-]{43}$/.test(v) ? v : undefined;
}

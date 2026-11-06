import { describe, expect, it, vi } from "vitest";
import { ApiClient, ApiError, tokenFromFragment } from "./api";

const session = { accessToken: "a.b.c", expiresIn: 900, user: { id: "u", email: "e@x.io", displayName: "E" } };
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

describe("ApiClient", () => {
  it("never stores tokens in web storage", async () => {
    const c = new ApiClient(
      "/api/v1",
      vi.fn(async () => json(200, session)),
    );
    await c.refresh();
    expect(localStorage.length + sessionStorage.length).toBe(0);
    expect(c.isAuthenticated).toBe(true);
  });

  it("sends the bearer token and the CSRF intent header on refresh", async () => {
    const f = vi.fn(async (url: string | URL | Request, _init?: RequestInit) =>
      String(url).endsWith("/auth/refresh") ? json(200, session) : json(200, { ok: 1 }),
    );
    const c = new ApiClient("/api/v1", f as unknown as typeof fetch);
    await c.refresh();
    await c.get("/auth/me");
    expect((f.mock.calls[0]![1] as RequestInit).headers).toEqual({ "X-CSRF-Intent": "1" });
    expect(((f.mock.calls[1]![1] as RequestInit).headers as Record<string, string>).Authorization).toBe("Bearer a.b.c");
  });

  it("concurrent 401s trigger exactly ONE refresh, then every request is retried once", async () => {
    let refreshes = 0;
    let authed = false;
    const f = vi.fn(async (url: string | URL | Request) => {
      if (String(url).endsWith("/auth/refresh")) {
        refreshes++;
        await new Promise((r) => setTimeout(r, 20));
        authed = true;
        return json(200, session);
      }
      return authed
        ? json(200, { ok: true })
        : json(401, { code: "unauthorized", detail: "Authentication is required." });
    });
    const c = new ApiClient("/api/v1", f as unknown as typeof fetch);
    const results = await Promise.all([c.get("/organizations"), c.get("/organizations/x"), c.get("/organizations/y")]);
    expect(refreshes).toBe(1);
    expect(results).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
  });

  it("gives up after one failed refresh (no retry loops) and clears the session", async () => {
    const f = vi.fn(async (url: string | URL | Request) =>
      String(url).endsWith("/auth/refresh") ? json(401, {}) : json(401, { code: "unauthorized", detail: "x" }),
    );
    const c = new ApiClient("/api/v1", f as unknown as typeof fetch);
    const seen: unknown[] = [];
    c.onSession((s) => seen.push(s));
    await expect(c.get("/organizations")).rejects.toBeInstanceOf(ApiError);
    expect(f).toHaveBeenCalledTimes(2);
    expect(seen).toEqual([null]);
  });

  it("maps problem+json to ApiError with field messages and Retry-After", async () => {
    const c = new ApiClient(
      "/api/v1",
      vi.fn(async () =>
        json(
          429,
          { code: "rate_limited", detail: "Too many requests.", errors: [{ path: "body.email", message: "Bad" }] },
          { "Retry-After": "30" },
        ),
      ),
    );
    const err = (await c.post("/auth/login", {}).catch((e) => e)) as ApiError;
    expect([err.status, err.code, err.message, err.retryAfter, err.field("email")]).toEqual([
      429,
      "rate_limited",
      "Too many requests.",
      30,
      "Bad",
    ]);
  });
});

describe("tokenFromFragment", () => {
  it("reads tokens from the fragment only, rejecting anything unexpected", () => {
    expect(tokenFromFragment("#token=abc_DEF-1")).toBe("abc_DEF-1");
    expect(tokenFromFragment("#token=0190f5b4-0000-7000-8000-00000000000a.abc")).toBe(
      "0190f5b4-0000-7000-8000-00000000000a.abc",
    );
    expect(tokenFromFragment("#token=<script>")).toBeNull();
    expect(tokenFromFragment("")).toBeNull();
  });
});

describe("logout", () => {
  it("uses keepalive so the server session is revoked even if the page unloads immediately", async () => {
    const f = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(null, { status: 204 }));
    const c = new ApiClient("/api/v1", f as unknown as typeof fetch);
    await c.logout();
    expect(f).toHaveBeenCalledWith(
      "/api/v1/auth/logout",
      expect.objectContaining({ method: "POST", keepalive: true, headers: { "X-CSRF-Intent": "1" } }),
    );
  });
});

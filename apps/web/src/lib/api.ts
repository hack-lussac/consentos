/**
 * API client. Security properties:
 *  - The access token lives only in memory (never localStorage/sessionStorage): XSS cannot read a stored token.
 *  - The refresh token is an HttpOnly cookie the page cannot read; refresh sends the CSRF intent header.
 *  - On 401 the client refreshes ONCE and retries; concurrent 401s share one refresh (single-flight),
 *    so parallel requests can never trip the server's refresh-token reuse detection.
 */
export interface FieldError {
  path: string;
  message: string;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly fieldErrors: FieldError[] = [],
    public readonly retryAfter?: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
  /** Field message keyed by the form field name (strips the "body." prefix the API uses). */
  field(name: string): string | undefined {
    return this.fieldErrors.find((f) => f.path === `body.${name}` || f.path === name)?.message;
  }
}

export interface Session {
  accessToken: string;
  expiresIn: number;
  user: { id: string; email: string; displayName: string };
}

type Listener = (s: Session | null) => void;

export class ApiClient {
  private accessToken: string | null = null;
  private refreshing: Promise<Session | null> | null = null;
  private listeners = new Set<Listener>();

  constructor(
    private readonly base = "/api/v1",
    private readonly fetchImpl: typeof fetch = (...a) => fetch(...a),
  ) {}

  onSession(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  private emit(s: Session | null) {
    for (const l of this.listeners) l(s);
  }

  setSession(s: Session | null): void {
    this.accessToken = s?.accessToken ?? null;
    this.emit(s);
  }

  get isAuthenticated(): boolean {
    return this.accessToken !== null;
  }

  /** Single-flight refresh. Resolves null when there is no valid session. */
  refresh(): Promise<Session | null> {
    this.refreshing ??= (async () => {
      try {
        const res = await this.fetchImpl(`${this.base}/auth/refresh`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "X-CSRF-Intent": "1" },
        });
        if (!res.ok) {
          this.setSession(null);
          return null;
        }
        const s = (await res.json()) as Session;
        this.setSession(s);
        return s;
      } catch {
        this.setSession(null);
        return null;
      } finally {
        this.refreshing = null;
      }
    })();
    return this.refreshing;
  }

  async request<T>(
    method: string,
    path: string,
    body?: unknown,
    opts: { retry?: boolean; raw?: boolean } = {},
  ): Promise<T> {
    const headers: Record<string, string> = {};
    const isFormData = typeof FormData !== "undefined" && body instanceof FormData;
    if (body !== undefined && !isFormData) headers["Content-Type"] = "application/json";
    if (this.accessToken) headers.Authorization = `Bearer ${this.accessToken}`;
    const res = await this.fetchImpl(`${this.base}${path}`, {
      method,
      headers,
      credentials: "same-origin",
      ...(body !== undefined ? { body: isFormData ? (body as FormData) : JSON.stringify(body) } : {}),
    });
    if (res.status === 401 && opts.retry !== false && !path.startsWith("/auth/")) {
      if (await this.refresh()) return this.request<T>(method, path, body, { ...opts, retry: false });
    }
    if (!res.ok) throw await toApiError(res);
    if (opts.raw) return (await res.text()) as T;
    if (res.status === 204 || res.status === 202) {
      const text = await res.text();
      return (text ? JSON.parse(text) : undefined) as T;
    }
    return (await res.json()) as T;
  }

  get = <T>(p: string) => this.request<T>("GET", p);
  getText = (p: string) => this.request<string>("GET", p, undefined, { raw: true });
  async getBlob(p: string): Promise<Blob> {
    const headers: Record<string, string> = {};
    if (this.accessToken) headers.Authorization = `Bearer ${this.accessToken}`;
    let res = await this.fetchImpl(`${this.base}${p}`, { method: "GET", headers, credentials: "same-origin" });
    if (res.status === 401 && await this.refresh()) {
      const retryHeaders: Record<string, string> = {};
      if (this.accessToken) retryHeaders.Authorization = `Bearer ${this.accessToken}`;
      res = await this.fetchImpl(`${this.base}${p}`, { method: "GET", headers: retryHeaders, credentials: "same-origin" });
    }
    if (!res.ok) throw await toApiError(res);
    return res.blob();
  }
  post = <T>(p: string, b?: unknown) => this.request<T>("POST", p, b ?? {});
  patch = <T>(p: string, b: unknown) => this.request<T>("PATCH", p, b);
  put = <T>(p: string, b: unknown) => this.request<T>("PUT", p, b);
  del = <T>(p: string) => this.request<T>("DELETE", p);

  async logout(): Promise<void> {
    // keepalive: the request completes even if the user closes the tab or navigates away right after
    // clicking "Sign out", so the server-side session is always revoked.
    await this.fetchImpl(`${this.base}/auth/logout`, {
      method: "POST",
      credentials: "same-origin",
      keepalive: true,
      headers: { "X-CSRF-Intent": "1" },
    }).catch(() => undefined);
    this.setSession(null);
  }
}

async function toApiError(res: Response): Promise<ApiError> {
  const retryAfter = Number(res.headers.get("retry-after")) || undefined;
  try {
    const p = (await res.json()) as {
      code?: string;
      detail?: string;
      errors?: FieldError[];
      error?: {
        code?: string;
        message?: string;
        details?: FieldError[];
      };
    };

    const code = p.error?.code ?? p.code ?? "error";
    const message = p.error?.message ?? p.detail ?? "Something went wrong.";
    const fieldErrors = p.errors ?? p.error?.details ?? [];

    return new ApiError(res.status, code, message, fieldErrors, retryAfter);
  } catch {
    return new ApiError(
      res.status,
      "error",
      res.status >= 500 ? "The service is unavailable. Try again shortly." : "The request failed.",
      [],
      retryAfter,
    );
  }
}

export const api = new ApiClient();

/** Tokens in email links travel in the URL fragment, which browsers never send to servers. */
export function tokenFromFragment(hash: string): string | null {
  const m = /^#token=([A-Za-z0-9_.-]+)$/.exec(hash);
  return m ? m[1]! : null;
}

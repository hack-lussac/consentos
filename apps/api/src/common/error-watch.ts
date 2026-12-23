/**
 * Watches for server errors (HTTP 5xx). Pure counting, so it is easy to test; the server decides what to do with the result.
 * It keeps only route names with ids removed, never messages, bodies or personal data.
 */
export const WINDOW_MS = 10 * 60_000;
export const ALERT_AT = 5;
export const ALERT_GAP_MS = 60 * 60_000;
export const MAX_KEPT = 500;

/** "GET /api/v1/organizations/123e4567-.../requests/42" becomes "GET /api/v1/organizations/:id/requests/:id". */
export function routeLabel(method: string, path: string): string {
  const clean = path.split("?")[0]!.split("/").map((p) => (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(p) || /^\d+$/.test(p) || p.length > 40 || p.includes("[redacted")) ? ":id" : p).join("/");
  return `${method.toUpperCase().slice(0, 7)} ${clean.slice(0, 120)}`;
}

export class ErrorWatch {
  private hits: { at: number; route: string }[] = [];
  private lastAlertAt = 0;
  constructor(private readonly alertAt = ALERT_AT) {}

  record(route: string, now = new Date()): void {
    this.hits.push({ at: now.getTime(), route });
    this.prune(now);
  }
  private prune(now: Date) {
    const from = now.getTime() - WINDOW_MS;
    this.hits = this.hits.filter((h) => h.at >= from).slice(-MAX_KEPT);
  }
  summary(now = new Date()): { count: number; top: string; routes: [string, number][] } {
    this.prune(now);
    const by = new Map<string, number>();
    for (const h of this.hits) by.set(h.route, (by.get(h.route) ?? 0) + 1);
    const routes = [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
    return { count: this.hits.length, top: routes[0]?.[0] ?? "", routes };
  }
  /** True once per hour at most, when there are enough errors in the last 10 minutes. */
  shouldAlert(now = new Date()): boolean {
    if (this.summary(now).count < this.alertAt) return false;
    if (now.getTime() - this.lastAlertAt < ALERT_GAP_MS) return false;
    this.lastAlertAt = now.getTime();
    return true;
  }
  get threshold() { return this.alertAt; }
}

export function errorDetail(s: { count: number; top: string }): string {
  return `${s.count} server error${s.count === 1 ? "" : "s"} in the last 10 minutes${s.top ? `. Most on ${s.top}` : ""}.`;
}

export function alertText(s: { count: number; routes: [string, number][] }, link: string): { subject: string; body: string } {
  return {
    subject: `ANTIMORA: ${s.count} server errors in 10 minutes`,
    body: [`The ANTIMORA API returned ${s.count} server errors in the last 10 minutes.`, "", "Where:", ...s.routes.map(([r, n]) => `- ${r}: ${n}`), "",
      "No personal data is in this email. The details are in the API logs on Render (search for \"request failed\").", link ? `Open ANTIMORA: ${link}` : "", "You get this at most once an hour."].filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n"),
  };
}

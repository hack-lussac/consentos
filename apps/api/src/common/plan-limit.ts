import { AppError } from "./errors.js";

/**
 * Plan limits are enforced by database triggers (migration 202612180001) that raise "PLAN_LIMIT: <message>".
 * Whatever wraps that error on the way up (driver, Prisma), find the message and answer 402 with it.
 */
export function fromPlanLimit(err: unknown): AppError | null {
  const seen = new Set<unknown>();
  const texts: string[] = [];
  const walk = (e: unknown, depth: number) => {
    if (!e || typeof e !== "object" || seen.has(e) || depth > 6) return;
    seen.add(e);
    const o = e as Record<string, unknown>;
    for (const k of ["message", "originalMessage"]) if (typeof o[k] === "string") texts.push(o[k] as string);
    walk(o.cause, depth + 1);
    walk(o.meta, depth + 1);
    walk(o.driverAdapterError, depth + 1);
  };
  walk(err, 0);
  for (const t of texts) {
    const m = /PLAN_LIMIT:\s*([^\n"`]+?)\s*(?:["`\n]|$)/.exec(t);
    if (m) return new AppError(402, "plan_limit", m[1]!);
  }
  return null;
}

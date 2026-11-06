export interface HealthCheck {
  name: string;
  /** Resolve when healthy; reject (or exceed the timeout) when not. */
  check: () => Promise<void>;
}

export interface ReadinessResult {
  ok: boolean;
  checks: Record<string, "ok" | "failed" | "timeout">;
}

export async function runChecks(checks: readonly HealthCheck[], timeoutMs: number): Promise<ReadinessResult> {
  const entries = await Promise.all(
    checks.map(async (c): Promise<[string, ReadinessResult["checks"][string]]> => {
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), timeoutMs);
      });
      try {
        const outcome = await Promise.race([c.check().then(() => "ok" as const), timeout]);
        return [c.name, outcome];
      } catch {
        return [c.name, "failed"];
      } finally {
        clearTimeout(timer);
      }
    }),
  );
  const result = Object.fromEntries(entries);
  return { ok: entries.every(([, s]) => s === "ok"), checks: result };
}

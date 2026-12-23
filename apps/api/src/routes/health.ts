import { Router } from "express";
import { runChecks, type HealthCheck } from "../common/health.js";

/**
 * /health/live  - process is up (used by ECS to restart a wedged task).
 * /health/ready - dependencies reachable (used by the ALB to route traffic).
 * /health/deep  - ready plus the background worker is alive (point an outside uptime checker here).
 * Responses name failing dependencies but never include error messages or connection details.
 */
export function healthRouter(checks: readonly HealthCheck[], timeoutMs = 2000, deepExtra: readonly HealthCheck[] = []): Router {
  const r = Router();
  r.get("/live", (_req, res) => {
    res.set("Cache-Control", "no-store").json({ status: "ok" });
  });
  r.get("/ready", async (_req, res) => {
    const result = await runChecks(checks, timeoutMs);
    res
      .status(result.ok ? 200 : 503)
      .set("Cache-Control", "no-store")
      .json({ status: result.ok ? "ok" : "unavailable", checks: result.checks });
  });
  // For an outside uptime checker: everything /ready checks, plus that the background worker is still running.
  r.get("/deep", async (_req, res) => {
    const result = await runChecks([...checks, ...deepExtra], timeoutMs);
    res.status(result.ok ? 200 : 503).set("Cache-Control", "no-store").json({ status: result.ok ? "ok" : "unavailable", checks: result.checks });
  });
  return r;
}

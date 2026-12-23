import express, { type Express, type Router } from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import type { Logger } from "pino";
import type { Config } from "./config/env.js";
import type { HealthCheck } from "./common/health.js";
import { safePath } from "./common/logger.js";
import "./common/request-context.js";
import { requestId } from "./middleware/request-id.js";
import { corsPolicy } from "./middleware/cors.js";
import { requireJson } from "./middleware/require-json.js";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.js";
import { healthRouter } from "./routes/health.js";

export interface AppDeps {
  config: Config;
  logger: Logger;
  healthChecks: readonly HealthCheck[];
  /** Versioned API routes mounted under /api/v1 (modules register here from Step 1.4). */
  apiRouter?: Router;
  /** Public, website-facing routes under /public/v1 with their own per-website CORS (Phase 2). */
  publicRouter?: Router;
  /** Called for every server error (5xx) with the method and path, so errors can be counted and alerted on. */
  onServerError?: (method: string, path: string) => void;
  /** Extra checks only the deep health route runs (for example, that the background worker is alive). */
  deepChecks?: readonly HealthCheck[];
}

export function createApp({ config, logger, healthChecks, apiRouter, publicRouter, onServerError, deepChecks }: AppDeps): Express {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.trustProxyHops);
  app.set("query parser", "simple"); // no nested-object query parsing (prototype-pollution / type-confusion surface)

  // Order matters - see ARCHITECTURE.md §7.1.
  app.use(requestId);
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => (req as express.Request).requestId,
      // Allow-list serializers: never headers, query strings or bodies.
      serializers: {
        req: (req: { id: string; method: string; url: string }) => ({
          id: req.id,
          method: req.method,
          path: safePath(req.url),
        }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
      autoLogging: { ignore: (req) => (req.url ?? "").startsWith("/health/") },
    }),
  );
  app.use(
    helmet({
      // JSON API: nothing should ever render or frame these responses.
      contentSecurityPolicy: { useDefaults: false, directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
      strictTransportSecurity: config.isProduction
        ? { maxAge: 63072000, includeSubDomains: true, preload: true }
        : false,
      crossOriginResourcePolicy: { policy: "same-site" },
      referrerPolicy: { policy: "no-referrer" },
    }),
  );
  app.use("/health", healthRouter(healthChecks, 2000, deepChecks));

  // Mounted BEFORE the global CORS policy: customer websites are not the ANTIMORA web origin.
  if (publicRouter) app.use("/public/v1", requireJson, publicRouter);

  app.use(...corsPolicy(config.corsOrigins));
  app.use(requireJson);
  app.use(express.json({ limit: config.jsonBodyLimit, strict: true }));
  app.use((_req, res, next) => {
    res.set("Cache-Control", "no-store"); // API responses may contain personal data
    next();
  });

  if (apiRouter) app.use("/api/v1", apiRouter);

  app.use(notFoundHandler);
  app.use(errorHandler(logger, onServerError));
  return app;
}

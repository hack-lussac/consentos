import { createServer } from "node:http";
import pg from "pg";
import { Redis } from "ioredis";
import { loadConfig, ConfigError } from "./config/env.js";
import { createLogger } from "./common/logger.js";
import { createApp } from "./app.js";
import { createDb } from "./database/index.js";
import { buildApi } from "./routes/api.js";
import type { HealthCheck } from "./common/health.js";

async function main(): Promise<void> {
  let config;
  try {
    config = loadConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      process.exit(1);
    }
    throw err;
  }
  const logger = createLogger({ level: config.logLevel });

  // Readiness pool is tiny and separate; the Prisma client replaces general data access in Step 1.3.
  const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 2, connectionTimeoutMillis: 2000 });
  pool.on("error", (err) => logger.error({ err }, "postgres pool error"));
  const redis = new Redis(config.redisUrl, { lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false });
  redis.on("error", (err) => logger.warn({ err: err.message }, "redis connection error"));
  await redis.connect().catch(() => logger.warn("redis not reachable at startup; readiness will report it"));

  const healthChecks: HealthCheck[] = [
    { name: "postgres", check: async () => void (await pool.query("SELECT 1")) },
    { name: "redis", check: async () => void (await redis.ping()) },
  ];

  const db = createDb(config.databaseUrl);
  const { router, publicRouter } = buildApi({ config, logger, db, redis });
  const app = createApp({ config, logger, healthChecks, apiRouter: router, publicRouter });
  const server = createServer(app);
  server.headersTimeout = 15_000;
  server.requestTimeout = 30_000;
  server.keepAliveTimeout = 65_000; // > ALB idle timeout (60s) to avoid 502s on reused connections

  server.listen(config.port, () => logger.info({ port: config.port, env: config.nodeEnv }, "api listening"));

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, "shutting down");
    const t0 = Date.now();
    const force = setTimeout(() => {
      logger.error({ elapsedMs: Date.now() - t0 }, "graceful shutdown timed out; forcing exit");
      process.exit(1);
    }, 25_000).unref();
    server.close(async () => {
      logger.info({ elapsedMs: Date.now() - t0 }, "http server closed");
      const [pgResult, redisResult] = await Promise.allSettled([pool.end(), redis.quit(), db.$disconnect()]);
      logger.info(
        { elapsedMs: Date.now() - t0, postgres: pgResult.status, redis: redisResult.status },
        "dependencies closed",
      );
      clearTimeout(force);
      process.exit(0);
    });
    // Stop accepting new requests on keep-alive sockets; in-flight requests still finish.
    server.closeIdleConnections();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

main().catch((err) => {
  console.error("fatal startup error", err);
  process.exit(1);
});

# ConsentOS API, background workers and gateway in one image (Render web service, free or paid plan).
# Built from the repository root: docker build -f deploy/render/Dockerfile .
FROM node:22-bookworm-slim

ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    NEXT_TELEMETRY_DISABLED=1
RUN corepack enable

# PostgreSQL client tools for the nightly backup (pg_dump and pg_restore). A recent version is used because pg_dump must be
# at least as new as the database server. Set INSTALL_PG_CLIENT=0 to leave it out; the Backups check then says it is missing.
ARG INSTALL_PG_CLIENT=1
ARG PG_CLIENT_VERSION=17
RUN if [ "$INSTALL_PG_CLIENT" = "1" ]; then \
      apt-get update && apt-get install -y --no-install-recommends ca-certificates curl gnupg \
      && install -d /usr/share/keyrings \
      && curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc | gpg --dearmor -o /usr/share/keyrings/pgdg.gpg \
      && echo "deb [signed-by=/usr/share/keyrings/pgdg.gpg] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
      && apt-get update && apt-get install -y --no-install-recommends postgresql-client-${PG_CLIENT_VERSION} \
      && rm -rf /var/lib/apt/lists/*; \
    fi

WORKDIR /app
COPY . .

# All dependencies, including development ones: the workers run from TypeScript through tsx when no compiled file exists.
RUN pnpm install --frozen-lockfile

# The Prisma config reads ./.env; an empty one is enough (Render supplies the real settings as
# environment variables, which always win). Your real .env is never copied into the image.
RUN touch .env

# Build everything except the web app (Vercel builds that). Prisma generate needs a database URL shape, not a database.
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build \
    pnpm -r --if-present --filter "!@consentos/web" build

# Chromium for the browser cookie scanner and site audit. Set INSTALL_BROWSER=0 to leave it out (smaller, faster build;
# scans then fall back to plain HTTP where the code supports it).
ARG INSTALL_BROWSER=1
RUN if [ "$INSTALL_BROWSER" = "1" ]; then \
      cd apps/api && pnpm exec playwright-core install --with-deps chromium \
      && rm -rf /var/lib/apt/lists/*; \
    fi

ENV PORT=10000
EXPOSE 10000
CMD ["node", "deploy/render/start.mjs"]

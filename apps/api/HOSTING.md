# Hosting ConsentOS (development / staging)

> **Current status:** the API can be hosted for **development, demos and staging**. It is **not production-ready yet**, by design:
> - The API **refuses to start with `NODE_ENV=production`** until a real email transport (AWS SES) exists. Until then, verification/reset links are printed to the server's stderr.
> - There is **no web UI yet** (Phase 1 Step 1.9). You use the API directly (curl, Postman, or your own client).
> - Production infrastructure (AWS ECS, RDS, TLS, KMS, regional cells) is Phase 8.

Every command in "Verified steps" was run end-to-end on 2026-11-03 against a **fresh `git clone` and an empty PostgreSQL 16 cluster**, finishing with a registered user, a verified email, a login and an organization created over HTTP. Commands marked *(not verified here)* are standard but could not be executed in the development sandbox.

## 1. Requirements

| Component | Version | Notes |
|---|---|---|
| Linux (Ubuntu 22.04/24.04 tested) | | macOS works for development |
| Node.js | **≥ 22.12** | `node --env-file` is used |
| pnpm | 9.15.0 | `npm i -g pnpm@9.15.0` |
| PostgreSQL | **16** | superuser access needed once, for `setup-db.sh` |
| Redis | 7 | rate limiting and permission cache |
| openssl | any | secret generation |

Ubuntu install *(package names standard; the sandbox used the same packages)*:

```bash
sudo apt-get update
sudo apt-get install -y postgresql redis-server openssl git curl
# Node 22: use your preferred method (nvm, NodeSource, or distro packages if >= 22.12)
npm install -g pnpm@9.15.0
```

## 2. Verified steps

Run from the repository root.

```bash
# 1. Install dependencies (exact versions from the lockfile)
pnpm install --frozen-lockfile

# 2. Create .env with freshly generated secrets (mode 600, refuses to overwrite)
#    Optional overrides: DB_HOST DB_PORT REDIS_URL API_PORT WEB_ORIGIN PUBLIC_WEB_URL
./scripts/generate-env.sh

# 3. Create the database and the three roles (owner / app / platform reader).
#    Uses the local "postgres" OS user via sudo, or PGSUPERUSER_URL for a remote server:
#    PGSUPERUSER_URL=postgresql://postgres:PASSWORD@db-host:5432/postgres ./scripts/setup-db.sh
./scripts/setup-db.sh

# 4. Apply migrations (tables, row-level security, grants, triggers)
pnpm --filter @consentos/api db:migrate:env

# 5. Seed reference data (42 permissions, 4 plans)
pnpm --filter @consentos/api db:seed:env

# 6. Build
pnpm build

# 7. Start the API (reads ../../.env)
pnpm --filter @consentos/api start:env
```

Check it from another terminal:

```bash
curl -s localhost:4000/health/live     # {"status":"ok"}
curl -s localhost:4000/health/ready    # {"status":"ok","checks":{"postgres":"ok","redis":"ok"}}
```

Stop with `Ctrl+C` or `SIGTERM`; shutdown is graceful (in-flight requests finish, connections close).

## 2b. Web app (verified)

With the API running on port 4000, in another terminal:

```bash
pnpm --filter @consentos/web dev        # http://localhost:5173 (hot reload)
# or, the production build:
pnpm --filter @consentos/web build && pnpm --filter @consentos/web preview
```

Both proxy `/api` to `http://localhost:4000` (override with `API_URL=...`), so the browser sees one origin and the secure refresh cookie works. Keep `WEB_ORIGIN` and `PUBLIC_WEB_URL` in `.env` equal to the address you open in the browser. Email links (verification, invitations, resets) are printed to the API's stderr in this mode: open them in the same browser.

End-to-end tests (real Chromium against the built app and API):

```bash
pnpm --filter @consentos/web exec playwright install chromium   # once, needs internet
set -a; . ./.env; set +a
pnpm --filter @consentos/web test:e2e
```

## 3. First user and organization (verified)

Email links are printed to the **API's stderr** in this mode (`[dev email] verify_email -> …`).

```bash
API=localhost:4000/api/v1
J='Content-Type: application/json'

curl -s -H "$J" -d '{"email":"you@example.com","password":"choose-a-long-passphrase","displayName":"You"}' $API/auth/register
# copy the token after "verify-email#token=" from the API's stderr:
curl -s -H "$J" -d '{"token":"PASTE_TOKEN"}' $API/auth/verify-email

TOKEN=$(curl -s -H "$J" -d '{"email":"you@example.com","password":"choose-a-long-passphrase"}' $API/auth/login \
  | python3 -c 'import sys,json;print(json.load(sys.stdin)["accessToken"])')

curl -s -H "Authorization: Bearer $TOKEN" -H "$J" -d '{"name":"My Company","slug":"my-company","dataRegion":"in"}' $API/organizations
curl -s -H "Authorization: Bearer $TOKEN" $API/organizations
```

Browse every endpoint: `curl -s localhost:4000/api/v1/openapi.json > openapi.json` and open it in Postman/Insomnia or any OpenAPI viewer.

Access tokens last 15 minutes. Refresh uses the `__Host-cos_rt` cookie and requires `Origin` + `X-CSRF-Intent: 1` (see API_DOCUMENTATION.md).

## 4. Running tests on the host (verified)

```bash
set -a; . ./.env; set +a
pnpm run verify                 # lint, typecheck, build, unit tests
pnpm -r test:integration        # needs the database and Redis from steps 3-5
```

## 5. Keeping it running *(not verified here; the sandbox has no systemd)*

`/etc/systemd/system/consentos-api.service`:

```ini
[Unit]
Description=ConsentOS API (staging)
After=network.target postgresql.service redis-server.service

[Service]
Type=simple
User=consentos
WorkingDirectory=/opt/consentos/apps/api
ExecStart=/usr/bin/node --env-file=/opt/consentos/.env dist/server.js
Restart=on-failure
RestartSec=5
KillSignal=SIGTERM
TimeoutStopSec=30
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload && sudo systemctl enable --now consentos-api
journalctl -u consentos-api -f
```

## 6. Exposing it over HTTPS *(not verified here)*

Put a TLS-terminating reverse proxy in front (Nginx or Caddy) and set in `.env`:

```bash
TRUST_PROXY_HOPS=1                              # so rate limits see the real client IP
WEB_ORIGIN=https://app.your-domain.com          # exact origin(s) of your future web app
PUBLIC_WEB_URL=https://app.your-domain.com      # used in email links
```

Minimal Caddy example (automatic Let's Encrypt certificates):

```
api.your-domain.com {
    reverse_proxy 127.0.0.1:4000
}
```

Keep the API port bound to localhost or firewalled; only the proxy should reach it.

## 7. Using Docker for PostgreSQL/Redis instead *(not verified here; no Docker in the sandbox)*

```bash
docker compose up -d            # postgres:16, redis:7, mailpit
```

The compose file creates the roles with the passwords from the `CONSENTOS_*_PASSWORD` variables; make `.env` use the same passwords, or run `./scripts/setup-db.sh` with `PGSUPERUSER_URL` to re-sync them.

## 8. Security notes for anyone hosting this

- `.env` contains signing keys, the password pepper and the MFA encryption key. Keep it mode 600, never commit it, and **back it up**: losing `PASSWORD_PEPPER` invalidates every password; losing `MFA_ENCRYPTION_KEY` makes every MFA enrolment unusable.
- Rotating `JWT_SIGNING_KEY` logs everyone out after their current 15-minute access token expires.
- `EMAIL_TRANSPORT=console` prints single-use links to stderr: treat those logs as sensitive and do not use this mode with real users' accounts.
- Run the API as an unprivileged user. It never needs PostgreSQL superuser rights; only `setup-db.sh` does.

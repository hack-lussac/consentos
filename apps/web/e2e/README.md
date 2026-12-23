# Browser tests

Real Chromium against the built web app, the built API, PostgreSQL and Redis.

Run them (the API and web app must be built, Postgres and Redis running, and the migrations applied):

```
cd apps/api && pnpm build && cd ../web && pnpm build
export DATABASE_URL=...   # the app user, as in apps/api/.env
export REDIS_URL=...
npx playwright install chromium     # once
pnpm test:e2e
```

Set `CHROMIUM_PATH` to use a browser that is already installed.

- `phase1.spec.ts`: sign up, invitations, roles, audit chain, two-step sign-in, password change, CSP.
- `phase2.spec.ts`: add a website, a visitor's choices, withdrawing consent, the signed receipt.
- `dsr.spec.ts`: a privacy request from start to finish, including the person's portal.
- `flow.spec.ts`: a brand-new organization. Setup steps must not say Done early, and every page opens with no failed request or error message.

When a screen is renamed or moved, update the matching test in the same change.

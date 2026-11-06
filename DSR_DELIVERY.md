# DSR Module — Delivery

The Data Subject Request module is integrated into ConsentOS. Start here: **[docs/dsr/README.md](docs/dsr/README.md)**.

Quick start:

```bash
cp .env.example .env            # fill with fresh local values
pnpm install --frozen-lockfile
pnpm --filter @consentos/api db:migrate
pnpm dev                          # API + web
pnpm --filter @consentos/api worker:dsr-sla   # SLA reminders/escalations
```

Before production, read `docs/dsr/DEPLOYMENT_AND_ROLLBACK.md` and the residual risks in
`docs/dsr/SECURITY_REVIEW.md` §3.

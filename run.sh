#!/usr/bin/env bash
cd /home/kali/Downloads/ConsentOS
mkdir -p logs
pnpm --filter @consentos/api start:env        > logs/api.log 2>&1 &
sleep 4
pnpm --filter @consentos/web preview          > logs/web.log 2>&1 &
pnpm --filter @consentos/api worker:dsr-sla   > logs/dsr-sla.log 2>&1 &
pnpm --filter @consentos/api worker:privacy-reminders > logs/privacy-reminders.log 2>&1 &
pnpm --filter @consentos/api worker:webhooks  > logs/webhooks.log 2>&1 &
pnpm --filter @consentos/api worker:breach > logs/breach.log 2>&1 &
pnpm --filter @consentos/api worker:dpdp > logs/dpdp.log 2>&1 &
pnpm --filter @consentos/api worker:cookie-scans > logs/cookie-scans.log 2>&1 &
echo "Started. Open http://localhost:5173   Logs: tail -f logs/*.log   Stop: pkill -f 'dist/server.js|vite preview|worker-main|dsr-sla-worker|cookie-scan-worker|breach-worker|dpdp-worker|privacy-reminder-main'"

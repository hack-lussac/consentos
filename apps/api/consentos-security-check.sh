#!/usr/bin/env bash
# ConsentOS consolidated security verification
# Safe by default: does NOT run database integration tests, migrations, seeds,
# production penetration tests, or make outbound network requests.
#
# Usage:
#   chmod +x consentos-security-check.sh
#   ./consentos-security-check.sh
#
# Optional:
#   CONSENTOS_RUN_DB_INTEGRATION=1 ./consentos-security-check.sh
# Only set the variable after configuring the test runner to use a disposable,
# isolated TEST database. The integration suite may run migrations and seeds.

set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
API="$ROOT/apps/api"
REPORT="$ROOT/consentos-security-assessment-$(date +%Y%m%d-%H%M%S).txt"

PASS=0
FAIL=0
NOT_RUN=0

if [[ ! -d "$API" || ! -f "$ROOT/pnpm-workspace.yaml" ]]; then
  echo "ERROR: Run this script from the ConsentOS repository root."
  exit 2
fi

cd "$ROOT"

exec > >(tee "$REPORT") 2>&1

pass() { PASS=$((PASS + 1)); echo "[PASS] $1"; }
fail() { FAIL=$((FAIL + 1)); echo "[FAIL] $1"; }
skip() { NOT_RUN=$((NOT_RUN + 1)); echo "[NOT RUN] $1"; }

run_check() {
  local label="$1"
  shift
  echo
  echo "=================================================="
  echo "CHECK: $label"
  echo "=================================================="
  if "$@"; then pass "$label"; else fail "$label"; fi
}

find_test_files() {
  local found=()
  local f
  for f in "$@"; do
    [[ -f "$API/$f" ]] && found+=("$API/$f")
  done
  printf '%s\n' "${found[@]}"
}

run_unit_files_if_present() {
  local label="$1"
  shift
  local files
  files="$(find_test_files "$@")"
  if [[ -z "$files" ]]; then
    skip "$label — no dedicated test file found"
    return
  fi

  echo
  echo "=================================================="
  echo "CHECK: $label"
  echo "=================================================="
  mapfile -t file_array <<< "$files"
  if pnpm --dir "$API" exec vitest run --project unit "${file_array[@]}"; then
    pass "$label"
  else
    fail "$label"
  fi
}

echo "ConsentOS Consolidated Security Verification"
echo "Date: $(date)"
echo "Repository: $ROOT"
echo "Mode: safe-by-default"
echo "Report: $REPORT"
echo
echo "This script does not certify production security."
echo "It does not make outbound requests or modify database state."

# 1. Webhook SSRF / DNS rebinding regression tests.
run_unit_files_if_present \
  "Webhook SSRF and DNS rebinding regression tests" \
  "tests/unit/webhook-transport.test.ts" \
  "tests/unit/webhook-security.test.ts" \
  "tests/unit/webhook-ssrf.test.ts" \
  "tests/unit/integrations-webhook.test.ts"

# 2. IPv4 / IPv6 address-classification regression tests.
run_unit_files_if_present \
  "IPv4 and IPv6 validation regression tests" \
  "tests/unit/ip-validation.test.ts" \
  "tests/unit/ip-address.test.ts" \
  "tests/unit/webhook-ip-validation.test.ts" \
  "tests/unit/webhook-transport.test.ts"

# 3. Authorization / route access tests.
run_unit_files_if_present \
  "API endpoint authorization tests" \
  "tests/unit/permissions.test.ts" \
  "tests/unit/authorization.test.ts" \
  "tests/unit/routes-authorization.test.ts" \
  "tests/unit/api-authorization.test.ts"

# 4. Full unit suite.
run_check "Complete API unit suite (unit project only)" \
  pnpm --dir "$API" exec vitest run --project unit

# 5. RLS and tenant-isolation tests are identified but never run by default.
echo
echo "=================================================="
echo "CHECK: Database RLS and tenant isolation"
echo "=================================================="
RLS_FOUND=0
TENANT_FOUND=0
[[ -f "$API/tests/integration/rls-coverage.test.ts" ]] && RLS_FOUND=1
[[ -f "$API/tests/integration/tenant-isolation.test.ts" ]] && TENANT_FOUND=1

if [[ "$RLS_FOUND" -eq 1 ]]; then
  echo "[FOUND] tests/integration/rls-coverage.test.ts"
else
  echo "[MISSING] RLS coverage integration test"
fi
if [[ "$TENANT_FOUND" -eq 1 ]]; then
  echo "[FOUND] tests/integration/tenant-isolation.test.ts"
else
  echo "[MISSING] Tenant-isolation integration test"
fi

if [[ "${CONSENTOS_RUN_DB_INTEGRATION:-0}" == "1" ]]; then
  echo
  echo "[WARNING] Database integration execution explicitly enabled."
  echo "Confirm the integration environment points ONLY to a disposable test database."
  echo "This project’s integration setup may apply migrations and seed data."
  if [[ "$RLS_FOUND" -eq 1 || "$TENANT_FOUND" -eq 1 ]]; then
    if pnpm --dir "$API" exec vitest run --project integration; then
      pass "Database integration suite"
    else
      fail "Database integration suite"
    fi
  else
    skip "Database integration suite — no recognized RLS/tenant test files"
  fi
else
  skip "Database RLS / tenant-isolation execution — deliberately not run; integration setup may migrate/seed"
  echo "To run only after configuring an isolated disposable test DB:"
  echo "  CONSENTOS_RUN_DB_INTEGRATION=1 $0"
fi

# 6. Build, typecheck, lint.
run_check "Shared types build" \
  pnpm --filter @consentos/shared-types build

run_check "API production build (Prisma client generation + TypeScript build)" \
  pnpm --filter @consentos/api build

run_check "API TypeScript validation" \
  pnpm --filter @consentos/api exec tsc --noEmit

run_check "API ESLint" \
  pnpm --filter @consentos/api exec eslint src tests

# 7. Production penetration testing cannot be safely represented as an
# unattended local script. No target is scanned and no exploit is attempted.
skip "Production penetration testing — requires written authorization, approved scope, staging target, and manual validation"

# 8. Summary.
echo
echo "=================================================="
echo "FINAL SECURITY ASSESSMENT"
echo "=================================================="
echo "Passed:   $PASS"
echo "Failed:   $FAIL"
echo "Not run:  $NOT_RUN"
echo "Total:    $((PASS + FAIL + NOT_RUN))"
echo
echo "PASS = command/test completed successfully."
echo "FAIL = command/test returned a failure."
echo "NOT RUN = missing dedicated test, unsafe to run by default, or requires manual work."
echo
if [[ "$FAIL" -gt 0 ]]; then
  echo "RESULT: ISSUES FOUND — REVIEW FAILURES"
  exit 1
elif [[ "$NOT_RUN" -gt 0 ]]; then
  echo "RESULT: PARTIALLY VERIFIED — REVIEW NOT RUN ITEMS"
  exit 0
else
  echo "RESULT: ALL INCLUDED AUTOMATED CHECKS PASSED"
  exit 0
fi

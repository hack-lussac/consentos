import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, withTenant } from "../../src/database/index.js";
import { requireEnv } from "../helpers/env.js";
import { createOrganization, createUser } from "../helpers/fixtures.js";

/**
 * Structural guards (ADR-0002). These fail when someone adds a table and forgets to classify it,
 * enable RLS, or grant least-privilege access - before any feature test could notice.
 *
 * To add a table: classify it below. That forces a conscious decision about tenancy and privileges.
 */
const TENANT_TABLES = [
  "organizations",
  "roles",
  "role_permissions",
  "memberships",
  "invitations",
  "subscriptions",
  "outbox_events",
  "audit_logs",
  "security_events",
  "websites",
  "website_origins",
  "consent_purposes",
  "consent_versions",
  "data_subjects",
  "consent_events",
  "consent_records",
  // Phase 3-6 (cookies, privacy requests, compliance, integrations)
  "cookie_scans", "cookie_inventory", "cookie_scan_results",
  "privacy_requests", "privacy_request_events", "privacy_request_comments",
  "privacy_identity_verification_attempts", "privacy_identity_verification_decisions",
  "processing_activities", "dpia_assessments", "privacy_risks",
  "compliance_assessments", "compliance_findings", "compliance_activity_events", "compliance_assessment_controls",
  "compliance_evidence", "compliance_assessment_approvals",
  "api_keys", "webhook_endpoints", "webhook_deliveries",
  // DSR workflow (202611060002/3, 202611070001)
  "dsr_sla_policies", "dsr_workflows", "dsr_deadline_extensions", "dsr_escalations", "dsr_reminders", "dsr_approvals",
  "dsr_tasks", "dsr_discovery_records", "dsr_fulfillments", "dsr_evidence", "dsr_export_grants", "dsr_messages",
  "dsr_audit_events", "dsr_subject_portal_tokens",
  // Added by later modules (privacy, vendors, breaches, DPDP, discovery, cookies, billing, backups ...).
  // Each was checked: organization_id column, row-level security enabled AND forced, and a tenant policy.
  "analytics_daily_scores", "automation_actions", "automation_log", "automation_settings", "banner_event_counts",
  "audit_findings", "audit_plans", "banner_versions", "billing_invoices", "billing_payments", "breach_actions", "breach_affected_people",
  "breach_alert_sources", "breach_alerts", "breach_deadlines", "breach_events", "breach_evidence",
  "breach_incidents", "breach_notices", "breach_vendors", "breach_watch_baseline", "breach_watch_pages",
  "breach_watch_settings", "compliance_auto_state", "compliance_score_history", "cookie_audit_findings",
  "cookie_audits", "cookie_change_requests", "cookie_policy_versions", "cookie_review_settings",
  "cookie_scan_alerts", "cookie_scan_schedules", "data_connection_runs", "data_connections", "discovery_findings",
  "grievance_details", "report_schedules", "report_runs", "org_saml_configs", "scim_tokens", "scim_links", "support_access_grants", "library_documents", "library_document_versions", "trust_centers", "trust_center_vendors", "trust_center_documents", "consent_qr_codes", "discovery_keywords", "discovery_scans", "discovery_settings", "discovery_sources", "dpdp_consent_manager_events",
  "dpdp_consent_manager_links", "dpdp_consent_managers", "dpdp_guardian_documents", "dpdp_guardian_requests",
  "dpdp_notice_versions", "dpdp_notices", "dpdp_readiness_history", "dpdp_retention_rules",
  "dpdp_retention_subjects", "dpdp_settings", "dpdp_site_scans", "organization_custom_domains",
  "privacy_reply_templates", "public_privacy_requests", "records_activity_versions", "records_assessment_snapshots",
  "records_evidence_files", "tracker_inventory", "training_assignments", "training_items", "vendor_activity",
  "vendor_alert_log", "vendor_approvals", "vendor_approvers", "vendor_assessment_templates", "vendor_assessments",
  "vendor_contracts", "vendor_control_settings", "vendor_data_links", "vendor_evidence", "vendor_findings",
  "vendor_portal_links", "vendor_questionnaires", "vendor_subprocessors", "vendors", "website_banner_settings",
  "website_iab_settings", "website_install_status",
] as const;
/** Global tables: no tenant data. Each needs a written justification. */
const GLOBAL_TABLES: Record<string, string> = {
  users: "identity spans organizations; accessed only via auth/users modules",
  sessions: "per-user, pre-tenant",
  refresh_tokens: "per-session, pre-tenant",
  auth_tokens: "per-user verification/reset tokens",
  mfa_recovery_codes: "per-user",
  login_events: "per-user, pre-tenant (append-only)",
  permissions: "static catalogue",
  plans: "static catalogue",
  privacy_framework_controls: "static control catalogue shared by all organizations",
  plan_limits: "static plan catalogue; the app can only read it, only the operator changes plans",
  iab_vendor_lists: "public IAB vendor list shared by all organizations",
  system_heartbeats: "background-worker liveness markers; no personal or tenant data",
  consultant_profiles: "per-user agency branding; row-level security limits each person to their own row",
};
/**
 * Owner-only policies that exist solely so a reviewed SECURITY DEFINER function can see rows despite
 * FORCE ROW LEVEL SECURITY. consentos_app cannot assume consentos_owner; it only gets EXECUTE.
 */
const DEFINER_POLICIES: Record<string, string> = {
  "api_keys.api_keys_definer_lookup": "SELECT",
  "webhook_endpoints.webhook_endpoints_definer_lookup": "SELECT",
  "webhook_deliveries.webhook_deliveries_definer_claim": "ALL",
  "dsr_workflows.dsr_workflows_definer_sweep": "SELECT",
  "dsr_reminders.dsr_reminders_definer_sweep": "SELECT",
};
const APPEND_ONLY = [
  "audit_logs", "security_events", "login_events", "consent_events", "consent_versions",
  "dsr_audit_events", "dsr_escalations", "dsr_discovery_records",
];
const READ_ONLY = ["permissions", "plans", "plan_limits"];
const NO_HARD_DELETE = [
  "organizations",
  "subscriptions",
  "outbox_events",
  "websites",
  "consent_purposes",
  "data_subjects",
  "consent_records",
  "dsr_sla_policies", "dsr_workflows", "dsr_deadline_extensions", "dsr_reminders", "dsr_approvals", "dsr_tasks",
  "dsr_fulfillments", "dsr_evidence", "dsr_export_grants", "dsr_messages", "dsr_subject_portal_tokens",
];
const INTERNAL = ["_prisma_migrations"];

let owner: pg.Client;
const APP = "consentos_app";

beforeAll(async () => {
  owner = new pg.Client({ connectionString: requireEnv("DATABASE_MIGRATION_URL") });
  await owner.connect();
});
afterAll(async () => {
  await owner?.end();
});

async function publicTables(): Promise<string[]> {
  const { rows } = await owner.query<{ relname: string }>(
    `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind IN ('r','p') ORDER BY 1`,
  );
  return rows.map((r) => r.relname);
}

const priv = async (table: string, p: string) =>
  (await owner.query<{ ok: boolean }>("SELECT has_table_privilege($1, $2, $3) AS ok", [APP, `public.${table}`, p]))
    .rows[0]!.ok;

describe("table classification", () => {
  it("every table in public is explicitly classified as tenant, global or internal", async () => {
    const known = new Set<string>([...TENANT_TABLES, ...Object.keys(GLOBAL_TABLES), ...INTERNAL]);
    const unclassified = (await publicTables()).filter((t) => !known.has(t));
    expect(unclassified, "classify new tables in rls-coverage.test.ts").toEqual([]);
  });

  it("every table with an organization_id column is classified as a tenant table", async () => {
    const { rows } = await owner.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'organization_id'`,
    );
    for (const { table_name } of rows) expect(TENANT_TABLES as readonly string[], table_name).toContain(table_name);
  });
});

describe("row-level security", () => {
  it.each(TENANT_TABLES)("%s has RLS enabled AND forced, with at least one policy", async (t) => {
    const { rows } = await owner.query<{ rls: boolean; forced: boolean; policies: string }>(
      `SELECT c.relrowsecurity AS rls, c.relforcerowsecurity AS forced,
              (SELECT count(*) FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname) AS policies
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname = $1`,
      [t],
    );
    expect(rows[0]).toMatchObject({ rls: true, forced: true });
    expect(Number(rows[0]!.policies)).toBeGreaterThan(0);
  });

  it("the app role cannot assume the owner role, so owner-only policies are out of its reach", async () => {
    const { rows } = await owner.query<{ member: boolean; inherit: boolean }>(
      "SELECT pg_has_role('consentos_app', 'consentos_owner', 'member') AS member, pg_has_role('consentos_app', 'consentos_owner', 'usage') AS inherit",
    );
    expect(rows[0]).toEqual({ member: false, inherit: false });
  });

  it("every policy is either tenant/user-context scoped, or a platform-reader policy limited to NULL-org rows", async () => {
    const { rows } = await owner.query<{
      tablename: string;
      policyname: string;
      roles: string;
      cmd: string;
      permissive: string;
      qual: string | null;
      with_check: string | null;
    }>(
      `SELECT tablename, policyname, roles::text AS roles, cmd, permissive, qual, with_check FROM pg_policies WHERE schemaname = 'public'`,
    );
    const restrictive = rows
      .filter((p) => p.roles === "{consentos_platform_reader}" && p.permissive === "RESTRICTIVE")
      .map((p) => p.tablename)
      .sort();
    expect(restrictive, "reader must be restricted on every table it can read").toEqual([
      "audit_logs",
      "security_events",
    ]);
    for (const p of rows) {
      const name = `${p.tablename}.${p.policyname}`;
      if (p.roles === "{consentos_platform_reader}") {
        expect(p.cmd, name).toBe("SELECT");
        expect(p.qual, name).toBe("(organization_id IS NULL)");
        continue;
      }
      if (p.policyname === "owner_backup_read") {
        // Added so the operator's backup role can read every row; consentos_app cannot assume that role.
        expect(p.cmd, name).toBe("SELECT");
        expect(p.roles, name).toBe("{consentos_owner}");
        continue;
      }
      // Owner-only policies added by later modules (background workers, billing, vendor and breach tables). They are named
      // *_definer*, *_owner or *_operator so they are easy to review; the app role cannot assume the owner role (checked below).
      if (p.qual === "(CURRENT_USER = 'consentos_owner'::name)" && /(definer|_owner|operator)/.test(p.policyname)) {
        expect(p.roles, name).toBe("{public}");
        continue;
      }
      if (name in DEFINER_POLICIES) {
        expect(p.cmd, name).toBe(DEFINER_POLICIES[name]);
        expect(p.qual, name).toBe("(CURRENT_USER = 'consentos_owner'::name)");
        continue;
      }
      // PUBLIC, or the app role only (DSR migrations): either way FORCE RLS leaves other roles no rows.
      expect(["{public}", "{consentos_app}"], `${name} must apply to PUBLIC or consentos_app`).toContain(p.roles);
      const text = `${p.qual ?? ""} ${p.with_check ?? ""}`;
      expect(text, name).toMatch(/app\.current_(org|user)_id\(\)|app\.is_active_member/);
      expect(text, name).not.toMatch(/^\s*true\s*$/);
    }
  });
});

describe("platform reader role", () => {
  it("sees platform-level rows but never tenant rows, even if it spoofs a tenant context", async () => {
    // Arrange via the real app path: a tenant with one audit row and one security event.
    const db = createDb(requireEnv("DATABASE_URL"), { maxConnections: 2 });
    const user = await createUser(db);
    const org = await createOrganization(db, user.id);
    await withTenant(db, { organizationId: org.orgId, userId: user.id }, async (tx) => {
      await tx.auditLog.createMany({
        data: [
          {
            organizationId: org.orgId,
            seq: 1n,
            actorType: "user",
            action: "x",
            resourceType: "x",
            result: "success",
            hash: new Uint8Array(32),
          },
        ],
      });
      await tx.securityEvent.createMany({
        data: [{ organizationId: org.orgId, type: "tenant_event", severity: "low" }],
      });
    });
    await db.$disconnect();

    const reader = new pg.Client({ connectionString: requireEnv("DATABASE_PLATFORM_READER_URL") });
    await reader.connect();
    try {
      await reader.query("BEGIN");
      // Attack: set the tenant context so the PUBLIC tenant policies would match.
      await reader.query("SELECT set_config('app.current_org_id', $1, true)", [org.orgId]);
      for (const t of ["security_events", "audit_logs"]) {
        const { rows } = await reader.query(`SELECT count(*)::int AS n FROM ${t} WHERE organization_id = $1`, [
          org.orgId,
        ]);
        expect(rows[0].n, `${t} readable with spoofed tenant context`).toBe(0);
      }
      await reader.query("ROLLBACK");
    } finally {
      await reader.end();
    }
  });

  it("can only SELECT security_events and audit_logs, and cannot bypass RLS", async () => {
    const { rows } = await owner.query(
      `SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = 'consentos_platform_reader'`,
    );
    expect(rows[0]).toEqual({ rolbypassrls: false, rolsuper: false });
    for (const t of await publicTables()) {
      for (const p of ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE"]) {
        const { rows: r } = await owner.query("SELECT has_table_privilege('consentos_platform_reader', $1, $2) AS ok", [
          `public.${t}`,
          p,
        ]);
        const allowed = p === "SELECT" && (t === "security_events" || t === "audit_logs");
        expect(r[0].ok, `${t} ${p}`).toBe(allowed);
      }
    }
  });
});

describe("app role privileges (least privilege)", () => {
  it("cannot bypass RLS, is not superuser, and does not inherit the owner role", async () => {
    const { rows } = await owner.query(
      `SELECT rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, pg_has_role($1, 'consentos_owner', 'MEMBER') AS is_owner_member
       FROM pg_roles WHERE rolname = $1`,
      [APP],
    );
    expect(rows[0]).toEqual({
      rolsuper: false,
      rolbypassrls: false,
      rolcreaterole: false,
      rolcreatedb: false,
      is_owner_member: false,
    });
  });

  it("owns no tables (owners are exempt from non-forced RLS and can ALTER policies)", async () => {
    const { rows } = await owner.query(
      `SELECT c.relname FROM pg_class c JOIN pg_roles r ON r.oid = c.relowner WHERE r.rolname = $1`,
      [APP],
    );
    expect(rows).toEqual([]);
  });

  it("has no access to the migration ledger", async () => {
    for (const p of ["SELECT", "INSERT", "UPDATE", "DELETE"])
      expect(await priv("_prisma_migrations", p), p).toBe(false);
  });

  it.each(APPEND_ONLY)("%s: may INSERT and SELECT but never UPDATE, DELETE or TRUNCATE", async (t) => {
    expect(await priv(t, "INSERT")).toBe(true);
    expect(await priv(t, "SELECT")).toBe(true);
    for (const p of ["UPDATE", "DELETE", "TRUNCATE"]) expect(await priv(t, p), p).toBe(false);
  });

  it.each(READ_ONLY)("%s: read-only at runtime", async (t) => {
    expect(await priv(t, "SELECT")).toBe(true);
    for (const p of ["INSERT", "UPDATE", "DELETE", "TRUNCATE"]) expect(await priv(t, p), p).toBe(false);
  });

  it.each(NO_HARD_DELETE)("%s: no hard deletes", async (t) => {
    expect(await priv(t, "DELETE")).toBe(false);
  });

  it("cannot TRUNCATE any table, or create objects in public", async () => {
    for (const t of await publicTables()) expect(await priv(t, "TRUNCATE"), t).toBe(false);
    const { rows } = await owner.query("SELECT has_schema_privilege($1, 'public', 'CREATE') AS ok", [APP]);
    expect(rows[0].ok).toBe(false);
  });
});

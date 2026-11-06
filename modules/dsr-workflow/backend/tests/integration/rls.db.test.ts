import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testDatabaseUrl } from './testDbGuard';

/**
 * Database-level security tests against a REAL PostgreSQL, connecting as the
 * non-superuser application role (superusers bypass RLS, so testing as one
 * would prove nothing). Skipped unless DSR_TEST_DATABASE_URL is set.
 */
const url = testDatabaseUrl();
const d = url ? describe : describe.skip;

d('PostgreSQL RLS, tenant isolation and audit immutability', () => {
  const db = new Client({ connectionString: url! });
  const orgA = randomUUID();
  const orgB = randomUUID();
  const reqA = randomUUID();
  const reqB = randomUUID();
  const user = randomUUID();

  /** Runs fn in a transaction with the tenant set exactly as infra/tenant.ts does. */
  async function asTenant<T>(org: string | null, fn: () => Promise<T>): Promise<T> {
    await db.query('BEGIN');
    try {
      if (org) await db.query(`SELECT set_config('app.current_organization_id', $1, true)`, [org]);
      const r = await fn();
      await db.query('COMMIT');
      return r;
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    }
  }
  const insertTask = (org: string, req: string, title: string) =>
    db.query(
      `INSERT INTO "DsrTask"(id,"organizationId","requestId",type,title,"createdById","updatedAt") VALUES ($1,$2,$3,'DISCOVERY',$4,$5,now())`,
      [randomUUID(), org, req, title, user],
    );
  const insertAudit = (org: string) =>
    db.query(
      `INSERT INTO "DsrAuditEvent"(id,"organizationId","actorType",action,"entityType",hash) VALUES ($1,$2,'SYSTEM','test','T','h') RETURNING id`,
      [randomUUID(), org],
    );

  beforeAll(async () => {
    await db.connect();
    const role = await db.query(`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`);
    if (role.rows[0].rolsuper || role.rows[0].rolbypassrls)
      throw new Error('Connect as the application role; superuser/BYPASSRLS would invalidate these tests');
    // Organization and DataSubjectRequest are stubs of your existing tables here.
    await db.query(`INSERT INTO "Organization"(id) VALUES ($1),($2)`, [orgA, orgB]);
    await db.query(
      `INSERT INTO "DataSubjectRequest"(id,"organizationId",type,"receivedAt") VALUES ($1,$2,'ACCESS',now()),($3,$4,'ERASURE',now())`,
      [reqA, orgA, reqB, orgB],
    );
    await asTenant(orgA, () => insertTask(orgA, reqA, 'Search CRM for org A'));
    await asTenant(orgB, () => insertTask(orgB, reqB, 'Search CRM for org B'));
  });
  afterAll(async () => { await db.end(); });

  it('returns nothing when no tenant context is set', async () => {
    const r = await asTenant(null, () => db.query(`SELECT * FROM "DsrTask"`));
    expect(r.rowCount).toBe(0);
  });

  it('each tenant sees only its own rows', async () => {
    const a = await asTenant(orgA, () => db.query(`SELECT title FROM "DsrTask"`));
    expect(a.rows.map((r) => r.title)).toEqual(['Search CRM for org A']);
    const b = await asTenant(orgB, () => db.query(`SELECT title FROM "DsrTask"`));
    expect(b.rows.map((r) => r.title)).toEqual(['Search CRM for org B']);
  });

  it('cannot read another tenant’s row even by exact id/filter', async () => {
    const r = await asTenant(orgA, () => db.query(`SELECT * FROM "DsrTask" WHERE "organizationId" = $1`, [orgB]));
    expect(r.rowCount).toBe(0);
  });

  it('blocks inserting rows for another tenant (WITH CHECK)', async () => {
    await expect(asTenant(orgA, () => insertTask(orgB, reqB, 'smuggled'))).rejects.toThrow(/row-level security/);
  });

  it('blocks inserts with no tenant context', async () => {
    await expect(asTenant(null, () => insertTask(orgA, reqA, 'no context'))).rejects.toThrow(/row-level security/);
  });

  it('blocks moving a row to another tenant', async () => {
    await expect(asTenant(orgA, () => db.query(`UPDATE "DsrTask" SET "organizationId" = $1`, [orgB]))).rejects.toThrow(/row-level security/);
  });

  it('cannot update or delete another tenant’s rows (silently affects 0 rows)', async () => {
    const u = await asTenant(orgA, () => db.query(`UPDATE "DsrTask" SET title='hijack' WHERE "organizationId"=$1`, [orgB]));
    const del = await asTenant(orgA, () => db.query(`DELETE FROM "DsrTask" WHERE "organizationId"=$1`, [orgB]));
    expect(u.rowCount).toBe(0);
    expect(del.rowCount).toBe(0);
    const b = await asTenant(orgB, () => db.query(`SELECT title FROM "DsrTask"`));
    expect(b.rows[0].title).toBe('Search CRM for org B');
  });

  it('tenant variable is transaction-local and does not leak to the next transaction', async () => {
    await asTenant(orgA, () => db.query('SELECT 1'));
    const r = await asTenant(null, () => db.query(`SELECT * FROM "DsrTask"`));
    expect(r.rowCount).toBe(0);
  });

  it('applies to every DSR workflow table', async () => {
    const r = await db.query(
      `SELECT relname FROM pg_class WHERE relname LIKE 'Dsr%' AND relkind='r' AND NOT (relrowsecurity AND relforcerowsecurity)`,
    );
    expect(r.rows).toEqual([]);
  });

  it('audit events are append-only: UPDATE, DELETE and TRUNCATE are blocked', async () => {
    const { rows } = await asTenant(orgA, () => insertAudit(orgA));
    await expect(asTenant(orgA, () => db.query(`UPDATE "DsrAuditEvent" SET action='forged' WHERE id=$1`, [rows[0].id]))).rejects.toThrow(/append-only/);
    await expect(asTenant(orgA, () => db.query(`DELETE FROM "DsrAuditEvent" WHERE id=$1`, [rows[0].id]))).rejects.toThrow(/append-only/);
    await expect(asTenant(orgA, () => db.query(`TRUNCATE "DsrAuditEvent"`))).rejects.toThrow(/append-only/);
  });

  it('rejects an approval REJECTED without a justification', async () => {
    const ins = (reason: string | null) =>
      asTenant(orgA, () =>
        db.query(
          `INSERT INTO "DsrApproval"(id,"organizationId","requestId",stage,status,"requestedById","decidedById","decidedAt","rejectionReason")
           VALUES ($1,$2,$3,'FINAL_RESPONSE','REJECTED',$4,$4,now(),$5)`,
          [randomUUID(), orgA, reqA, user, reason],
        ),
      );
    await expect(ins(null)).rejects.toThrow(/dsr_approval_rejection_reason/);
    await expect(ins('  short ')).rejects.toThrow(/dsr_approval_rejection_reason/);
    await expect(ins('Export includes third-party data')).resolves.toBeTruthy();
  });

  it('rejects a decided approval with no decider/timestamp', async () => {
    await expect(asTenant(orgA, () => db.query(
      `INSERT INTO "DsrApproval"(id,"organizationId","requestId",stage,status,"requestedById") VALUES ($1,$2,$3,'FINAL_RESPONSE','APPROVED',$4)`,
      [randomUUID(), orgA, reqA, user],
    ))).rejects.toThrow(/dsr_approval_decided_fields/);
  });

  it('enforces extension justification and SLA policy bounds', async () => {
    await expect(asTenant(orgA, () => db.query(
      `INSERT INTO "DsrDeadlineExtension"(id,"organizationId","requestId","requestedById","extensionDays",justification,"previousDueAt") VALUES ($1,$2,$3,$4,10,'too short',now())`,
      [randomUUID(), orgA, reqA, user],
    ))).rejects.toThrow(/dsr_extension_justification/);
    await expect(asTenant(orgA, () => db.query(
      `INSERT INTO "DsrSlaPolicy"(id,"organizationId","requestType",name,"responseDays","dayType","createdById","updatedAt") VALUES ($1,$2,'ACCESS','Bad',0,'CALENDAR',$3,now())`,
      [randomUUID(), orgA, user],
    ))).rejects.toThrow(/dsr_sla_policy_bounds/);
  });

  it('enforces one SLA policy per org/type/jurisdiction but allows the same in another tenant', async () => {
    const ins = (org: string) => asTenant(org, () => db.query(
      `INSERT INTO "DsrSlaPolicy"(id,"organizationId","requestType",name,"responseDays","dayType","createdById","updatedAt") VALUES ($1,$2,'ACCESS','Default',30,'CALENDAR',$3,now())`,
      [randomUUID(), org, user],
    ));
    await ins(orgA);
    await expect(ins(orgA)).rejects.toThrow(/duplicate key/);
    await expect(ins(orgB)).resolves.toBeTruthy();
  });
});

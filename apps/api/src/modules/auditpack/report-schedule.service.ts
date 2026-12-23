import { BadRequestError, NotFoundError } from "../../common/errors.js";
import { withTenant, type Db, type TenantTx } from "../../database/index.js";
import type { AuditService } from "../audit/index.js";
import type { EmailSender } from "../notifications/index.js";
import type { OrgContext } from "../permissions/index.js";
import type { Actor } from "./auditpack.service.js";
import { boardPackPdf } from "./board-pack.js";
import type { BoardPackService } from "./board-pack.service.js";
import { fileNameFor, KEEP_PDFS, nextRunAt, runStatus, scheduleProblem, type Frequency, type ReportPeriod, type ScheduleInput } from "./report-schedule.js";

const SYSTEM: Actor = { userId: null };
interface Row { id: string; name: string; frequency: Frequency; run_day: number; period: ReportPeriod; recipient_users: string[]; extra_emails: string[]; enabled: boolean;
  next_run_at: Date | null; last_run_at: Date | null; last_status: string | null; last_error: string | null; created_by: string | null }
export interface ReportOptions { email?: EmailSender; publicWebUrl?: string; warn?: (m: string, e?: unknown) => void }
const cap = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Scheduled reports: the board pack PDF built by the worker and emailed to chosen people, with every run kept. */
export class ReportScheduleService {
  constructor(private readonly db: Db, private readonly audit: AuditService, private readonly board: BoardPackService, private readonly o: ReportOptions = {}) {}
  private tx<T>(orgId: string, a: Actor, fn: (tx: TenantTx) => Promise<T>) { return withTenant(this.db, { organizationId: orgId, userId: a.userId }, fn); }
  private async record(tx: TenantTx, orgId: string, a: Actor, id: string, action: string, data: Record<string, unknown>) {
    await this.audit.record(tx, { organizationId: orgId, actorUserId: a.userId, actorType: a.userId ? "user" : "system", action: `auditpack.report_schedule.${action}`, resourceType: "report_schedule", resourceId: id,
      requestId: a.requestId ?? null, sourceIp: null, metadata: data });
  }
  private view(r: Row, names: Map<string, string>) {
    return { id: r.id, name: r.name, frequency: r.frequency, runDay: r.run_day, period: r.period, recipientUsers: r.recipient_users, recipientNames: r.recipient_users.map((u) => names.get(u) ?? "Former member"),
      extraEmails: r.extra_emails, enabled: r.enabled, nextRunAt: r.enabled ? r.next_run_at : null, lastRunAt: r.last_run_at, lastStatus: r.last_status, lastError: r.last_error };
  }

  async list(orgId: string, a: Actor) {
    return this.tx(orgId, a, async (tx) => {
      const rows = await tx.$queryRaw<Row[]>`SELECT id::text, name, frequency, run_day::int, period, recipient_users::text[], extra_emails, enabled, next_run_at, last_run_at, last_status, last_error, created_by::text
        FROM report_schedules WHERE organization_id = ${orgId}::uuid ORDER BY created_at LIMIT 50`;
      const ids = [...new Set(rows.flatMap((r) => r.recipient_users))];
      const people = ids.length ? await tx.$queryRaw<{ id: string; n: string }[]>`SELECT id::text, coalesce(display_name, email::text) AS n FROM users WHERE id = ANY(${ids}::uuid[])` : [];
      const names = new Map(people.map((p) => [p.id, p.n]));
      return rows.map((r) => this.view(r, names));
    });
  }

  private async checkMembers(tx: TenantTx, orgId: string, ids: string[]) {
    if (!ids.length) return;
    const [r] = await tx.$queryRaw<{ n: number }[]>`SELECT count(DISTINCT user_id)::int AS n FROM memberships WHERE organization_id = ${orgId}::uuid AND status = 'active' AND user_id = ANY(${ids}::uuid[])`;
    if ((r?.n ?? 0) !== new Set(ids).size) throw new BadRequestError("Everyone you choose must be an active member of this organization.");
  }

  async save(orgId: string, a: Actor, id: string | null, i: ScheduleInput, now = new Date()) {
    const problem = scheduleProblem(i);
    if (problem) throw new BadRequestError(problem);
    return this.tx(orgId, a, async (tx) => {
      await this.checkMembers(tx, orgId, i.recipientUsers);
      if (!id) { const [c] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM report_schedules WHERE organization_id = ${orgId}::uuid`; if ((c?.n ?? 0) >= 20) throw new BadRequestError("An organization can have at most 20 report schedules."); }
      const next = i.enabled ? nextRunAt(i.frequency, i.runDay, now) : null;
      let out: { id: string }[];
      if (id) {
        out = await tx.$queryRaw<{ id: string }[]>`UPDATE report_schedules SET name = ${i.name.trim()}, frequency = ${i.frequency}, run_day = ${i.runDay}, period = ${i.period}, recipient_users = ${i.recipientUsers}::uuid[],
          extra_emails = ${i.extraEmails}::text[], enabled = ${i.enabled}, next_run_at = ${next}, updated_at = now() WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid RETURNING id::text`;
        if (!out[0]) throw new NotFoundError("Report schedule");
      } else {
        out = await tx.$queryRaw<{ id: string }[]>`INSERT INTO report_schedules (organization_id, name, frequency, run_day, period, recipient_users, extra_emails, enabled, next_run_at, created_by)
          VALUES (${orgId}::uuid, ${i.name.trim()}, ${i.frequency}, ${i.runDay}, ${i.period}, ${i.recipientUsers}::uuid[], ${i.extraEmails}::text[], ${i.enabled}, ${next}, ${a.userId}::uuid) RETURNING id::text`;
      }
      await this.record(tx, orgId, a, out[0]!.id, id ? "update" : "create", { name: i.name, frequency: i.frequency, recipients: i.recipientUsers.length + i.extraEmails.length, enabled: i.enabled });
      return { id: out[0]!.id };
    });
  }

  async remove(orgId: string, a: Actor, id: string) {
    await this.tx(orgId, a, async (tx) => {
      const [r] = await tx.$queryRaw<{ name: string }[]>`DELETE FROM report_schedules WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid RETURNING name`;
      if (!r) throw new NotFoundError("Report schedule");
      await this.record(tx, orgId, a, id, "delete", { name: r.name });
    });
  }

  /** Builds the PDF and emails it to everyone on the schedule. A failed address never stops the others; every run is recorded. */
  private async deliver(orgId: string, a: Actor, s: Row, trigger: "SCHEDULE" | "MANUAL", now: Date) {
    const ctx: OrgContext = { orgId, membershipId: "", roleKey: "system", permissions: new Set() };
    let sent = 0, failed = 0, detail = "", file: { name: string; bytes: number; pdf: Buffer } | null = null;
    try {
      const data = await this.board.data(ctx, SYSTEM, s.period, now, false);
      const pdf = boardPackPdf(data);
      file = { name: fileNameFor(data.pack.organization, now), bytes: pdf.length, pdf };
      const to = await this.tx(orgId, SYSTEM, async (tx) => {
        const people = s.recipient_users.length ? await tx.$queryRaw<{ email: string; name: string | null }[]>`
          SELECT DISTINCT u.email::text AS email, u.display_name AS name FROM memberships m JOIN users u ON u.id = m.user_id
          WHERE m.organization_id = ${orgId}::uuid AND m.status = 'active' AND m.user_id = ANY(${s.recipient_users}::uuid[])` : [];
        const all = new Map<string, string>(people.map((p) => [p.email.toLowerCase(), p.name ?? ""]));
        for (const e of s.extra_emails) if (!all.has(e)) all.set(e, "");
        return [...all.entries()].map(([email, name]) => ({ email, name }));
      });
      if (!this.o.email) { failed = to.length; detail = "Email is not set up on the server, so nothing was sent."; }
      else {
        const errors: string[] = [];
        for (const t of to) {
          try {
            await this.o.email.send({ template: "breach_notice", to: t.email, data: { name: t.name, orgName: data.pack.organization, subject: `${cap(data.pack.organization, 40)}: privacy board pack`,
              body: `The privacy board pack for ${data.pack.organization} is attached (covering the last ${s.period.replace("m", " months")}).\n\nIt shows readiness, what needs attention, requests, breaches, risks, audit findings, vendors and training.\n\n${this.o.publicWebUrl ? `Open ANTIMORA: ${this.o.publicWebUrl.replace(/\/+$/, "")}\n\n` : ""}You get this because you are on the report schedule "${s.name}". It contains personal data about your organization's activity: do not forward it outside the people who need it.`,
              attachments: [{ filename: file.name, contentBase64: pdf.toString("base64") }] } });
            sent++;
          } catch (e) { failed++; if (errors.length < 3) errors.push(`${t.email.replace(/^(.).*(@.*)$/, "$1***$2")}: ${e instanceof Error ? cap(e.message, 80) : "failed"}`); this.o.warn?.("scheduled report email failed", e); }
        }
        detail = failed ? `${failed} of ${to.length} could not be sent. ${errors.join("; ")}` : `Sent to ${sent} ${sent === 1 ? "person" : "people"}.`;
      }
      if (!to.length) detail = "Nobody on this schedule can receive it (the people chosen are no longer members).";
    } catch (e) {
      failed = Math.max(failed, 1); detail = `The report could not be built (${e instanceof Error ? cap(e.message, 120) : "error"}).`;
      this.o.warn?.("scheduled report failed", e);
    }
    const status = runStatus(sent, failed);
    await this.tx(orgId, SYSTEM, async (tx) => {
      const [run] = await tx.$queryRaw<{ id: string }[]>`INSERT INTO report_runs (organization_id, schedule_id, ran_at, trigger, status, period, sent, failed, detail, file_name, bytes, pdf, created_by)
        VALUES (${orgId}::uuid, ${s.id}::uuid, ${now}, ${trigger}, ${status}, ${s.period}, ${sent}, ${failed}, ${cap(detail, 1000)}, ${file?.name ?? null}, ${file?.bytes ?? null}, ${file?.pdf ?? null}, ${a.userId}::uuid) RETURNING id::text`;
      await tx.$executeRaw`UPDATE report_schedules SET last_run_at = ${now}, last_status = ${status}, last_error = ${status === "OK" ? null : cap(detail, 500)} WHERE organization_id = ${orgId}::uuid AND id = ${s.id}::uuid`;
      // Only the newest runs keep their PDF; older runs stay in the history without it.
      await tx.$executeRaw`UPDATE report_runs SET pdf = NULL WHERE organization_id = ${orgId}::uuid AND schedule_id = ${s.id}::uuid AND pdf IS NOT NULL
        AND id NOT IN (SELECT id FROM report_runs WHERE organization_id = ${orgId}::uuid AND schedule_id = ${s.id}::uuid ORDER BY ran_at DESC LIMIT ${KEEP_PDFS})`;
      await this.record(tx, orgId, a, s.id, trigger === "MANUAL" ? "run_now" : "run", { status, sent, failed, runId: run!.id });
    });
    return { status, sent, failed, detail };
  }

  private async load(tx: TenantTx, orgId: string, id: string): Promise<Row> {
    const [r] = await tx.$queryRaw<Row[]>`SELECT id::text, name, frequency, run_day::int, period, recipient_users::text[], extra_emails, enabled, next_run_at, last_run_at, last_status, last_error, created_by::text
      FROM report_schedules WHERE organization_id = ${orgId}::uuid AND id = ${id}::uuid`;
    if (!r) throw new NotFoundError("Report schedule");
    return r;
  }

  async runNow(orgId: string, a: Actor, id: string, now = new Date()) {
    const s = await this.tx(orgId, a, (tx) => this.load(tx, orgId, id));
    return this.deliver(orgId, a, s, "MANUAL", now);
  }

  /** Worker: sends every schedule that is due. The next date is claimed first, so a crash can never send the same report twice. */
  async runDue(now = new Date()): Promise<{ schedules: number; sent: number; failed: number }> {
    const due = await this.db.$queryRaw<{ organization_id: string; id: string }[]>`SELECT organization_id, id FROM report_due_schedules(${now})`;
    let schedules = 0, sent = 0, failed = 0;
    for (const d of due) {
      try {
        const s = await this.tx(d.organization_id, SYSTEM, async (tx) => {
          const row = await this.load(tx, d.organization_id, d.id);
          const next = nextRunAt(row.frequency, row.run_day, now);
          const claimed = await tx.$executeRaw`UPDATE report_schedules SET next_run_at = ${next} WHERE organization_id = ${d.organization_id}::uuid AND id = ${d.id}::uuid AND enabled AND next_run_at <= ${now}`;
          return claimed ? row : null;
        });
        if (!s) continue;
        const r = await this.deliver(d.organization_id, { userId: null }, s, "SCHEDULE", now);
        schedules++; sent += r.sent; failed += r.failed;
      } catch (e) { this.o.warn?.("scheduled report failed for an organization", e); }
    }
    return { schedules, sent, failed };
  }

  async runs(orgId: string, a: Actor, scheduleId?: string) {
    return this.tx(orgId, a, (tx) => tx.$queryRaw<unknown[]>`
      SELECT r.id::text, r.schedule_id::text AS "scheduleId", s.name AS "scheduleName", r.ran_at AS "ranAt", r.trigger, r.status, r.period, r.sent, r.failed, r.detail, r.file_name AS "fileName", r.bytes,
             (r.pdf IS NOT NULL) AS "hasPdf"
      FROM report_runs r JOIN report_schedules s ON s.organization_id = r.organization_id AND s.id = r.schedule_id
      WHERE r.organization_id = ${orgId}::uuid AND (${scheduleId ?? null}::uuid IS NULL OR r.schedule_id = ${scheduleId ?? null}::uuid) ORDER BY r.ran_at DESC LIMIT 100`);
  }

  async pdf(orgId: string, a: Actor, runId: string): Promise<{ fileName: string; pdf: Buffer }> {
    return this.tx(orgId, a, async (tx) => {
      const [r] = await tx.$queryRaw<{ file_name: string | null; pdf: Buffer | null }[]>`SELECT file_name, pdf FROM report_runs WHERE organization_id = ${orgId}::uuid AND id = ${runId}::uuid`;
      if (!r?.pdf) throw new NotFoundError("Saved report");
      await this.audit.record(tx, { organizationId: orgId, actorUserId: a.userId, actorType: "user", action: "auditpack.report_run.download", resourceType: "report_run", resourceId: runId, requestId: a.requestId ?? null, sourceIp: null, metadata: {} });
      return { fileName: r.file_name ?? "board-pack.pdf", pdf: Buffer.from(r.pdf) };
    });
  }
}

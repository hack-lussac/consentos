import { BadRequestError, ConflictError, NotFoundError } from "../../common/errors.js";
import type { Db, TenantTx } from "../../database/index.js";
import type { AuditService } from "../audit/audit.service.js";
import type { EmailSender } from "../notifications/index.js";
import { DpdpBase, type Actor } from "./dpdp.service.js";
import { maskEmail, type DpdpProtector } from "./dpdp.crypto.js";
import { erasureDueAt, erasureNoticeText, NOTICE_LEAD_MS, NOTICE_MIN_MS, THIRD_SCHEDULE_DAYS, type RetentionRule } from "./dpdp.rules.js";

export interface RuleInput {
  key: string; name: string; description: string; anchor: "LAST_ACTIVITY" | "PURPOSE_END" | "COLLECTED"; periodDays: number;
  lawDays: number | null; lawBasis: string; notify: boolean; thirdSchedule: boolean; active: boolean;
}
type RuleRow = { id: string; key: string; name: string; description: string; anchor: RuleInput["anchor"]; period_days: number; law_days: number | null;
  law_basis: string; notify: boolean; third_schedule: boolean; active: boolean };
type SubjectRow = { id: string; rule_id: string; subject_sealed: string | null; email_sealed: string | null; collected_at: Date; last_activity_at: Date;
  purpose_ended_at: Date | null; due_at: Date | null; notice_sent_at: Date | null; status: "ACTIVE" | "NOTICE_SENT" | "DUE" | "ERASED" };

const asRule = (r: RuleRow): RetentionRule => ({ anchor: r.anchor, periodDays: r.period_days, lawDays: r.law_days, thirdSchedule: r.third_schedule });
const ruleOut = (r: RuleRow) => ({ id: r.id, key: r.key, name: r.name, description: r.description, anchor: r.anchor, periodDays: r.period_days, lawDays: r.law_days,
  lawBasis: r.law_basis, notify: r.notify, thirdSchedule: r.third_schedule, active: r.active });

/**
 * Retention and erasure (section 8(7), Rule 8):
 *  - rules: how long data is kept for each purpose, from the last activity, the end of the purpose or collection;
 *  - your systems report each person's activity (API); ConsentOS works out the erasure date, tells the person at
 *    least 48 hours before (email when you gave one, otherwise a webhook so you can tell them in your app),
 *    and asks your systems to erase on the day (webhook + list); you confirm, and ConsentOS keeps the proof
 *    (a keyed hash, dates and your reference) after removing the identifier and email address.
 */
export class RetentionService extends DpdpBase {
  constructor(db: Db, audit: AuditService, private readonly email: EmailSender, private readonly protect: DpdpProtector) {
    super(db, audit);
  }

  // ------------------------------------------------------------------------------------------ rules
  async overview(orgId: string, actor: Actor) {
    return this.tx(orgId, actor, async (tx) => {
      const rules = await tx.$queryRaw<(RuleRow & { tracked: number; due: number; erased: number; notified: number; next_due: Date | null })[]>`
        SELECT r.*,
          (SELECT count(*)::int FROM dpdp_retention_subjects s WHERE s.rule_id = r.id AND s.status IN ('ACTIVE', 'NOTICE_SENT')) AS tracked,
          (SELECT count(*)::int FROM dpdp_retention_subjects s WHERE s.rule_id = r.id AND s.status = 'DUE') AS due,
          (SELECT count(*)::int FROM dpdp_retention_subjects s WHERE s.rule_id = r.id AND s.status = 'ERASED') AS erased,
          (SELECT count(*)::int FROM dpdp_retention_subjects s WHERE s.rule_id = r.id AND s.status = 'NOTICE_SENT') AS notified,
          (SELECT min(due_at) FROM dpdp_retention_subjects s WHERE s.rule_id = r.id AND s.status IN ('ACTIVE', 'NOTICE_SENT')) AS next_due
        FROM dpdp_retention_rules r WHERE r.organization_id = ${orgId}::uuid ORDER BY r.active DESC, r.name`;
      const s = await this.settingsRow(tx, orgId);
      const [hooks] = await tx.$queryRaw<{ notice: number; due: number }[]>`
        SELECT count(*) FILTER (WHERE 'dpdp.erasure_notice' = ANY(events))::int AS notice, count(*) FILTER (WHERE 'dpdp.erasure_due' = ANY(events))::int AS due
        FROM webhook_endpoints WHERE organization_id = ${orgId}::uuid AND is_active`.catch(() => [{ notice: 0, due: 0 }]);
      return {
        rules: rules.map((r) => ({ ...ruleOut(r), tracked: r.tracked, due: r.due, erased: r.erased, notified: r.notified, nextDueAt: r.next_due })),
        thirdSchedule: s.thirdSchedule, webhooks: hooks ?? { notice: 0, due: 0 },
      };
    });
  }

  private validate(r: RuleInput) {
    if (r.thirdSchedule && r.anchor !== "LAST_ACTIVITY") throw new BadRequestError("A Third Schedule rule counts from the person's last activity.");
    if (r.thirdSchedule && r.periodDays < THIRD_SCHEDULE_DAYS && !r.lawDays) throw new BadRequestError("A Third Schedule rule keeps data for three years (1095 days).");
    if (r.thirdSchedule && !r.notify) throw new BadRequestError("Third Schedule erasure needs the 48-hour notice (Rule 8(2)).");
    if (r.lawDays && !r.lawBasis.trim()) throw new BadRequestError("Name the law that requires keeping the data longer.");
  }

  async createRule(orgId: string, actor: Actor, r: RuleInput) {
    this.validate(r);
    return this.tx(orgId, actor, async (tx) => {
      const [dup] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM dpdp_retention_rules WHERE organization_id = ${orgId}::uuid AND key = ${r.key}`;
      if (dup) throw new ConflictError(`A rule with the key "${r.key}" already exists.`);
      const [row] = await tx.$queryRaw<RuleRow[]>`
        INSERT INTO dpdp_retention_rules (organization_id, key, name, description, anchor, period_days, law_days, law_basis, notify, third_schedule, active, created_by)
        VALUES (${orgId}::uuid, ${r.key}, ${r.name}, ${r.description}, ${r.anchor}, ${r.periodDays}, ${r.lawDays}, ${r.lawBasis}, ${r.notify}, ${r.thirdSchedule}, ${r.active}, ${actor.userId}::uuid)
        RETURNING *`;
      await this.log(tx, orgId, actor, "retention_rule_created", "dpdp_retention_rule", row!.id, { key: r.key, anchor: r.anchor, periodDays: r.periodDays, lawDays: r.lawDays, thirdSchedule: r.thirdSchedule });
      return ruleOut(row!);
    });
  }

  async updateRule(orgId: string, actor: Actor, ruleId: string, r: RuleInput) {
    this.validate(r);
    return this.tx(orgId, actor, async (tx) => {
      const [old] = await tx.$queryRaw<RuleRow[]>`SELECT * FROM dpdp_retention_rules WHERE organization_id = ${orgId}::uuid AND id = ${ruleId}::uuid FOR UPDATE`;
      if (!old) throw new NotFoundError("Rule not found.");
      if (old.key !== r.key) {
        const [dup] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM dpdp_retention_rules WHERE organization_id = ${orgId}::uuid AND key = ${r.key} AND id <> ${ruleId}::uuid`;
        if (dup) throw new ConflictError(`A rule with the key "${r.key}" already exists.`);
      }
      const [row] = await tx.$queryRaw<RuleRow[]>`
        UPDATE dpdp_retention_rules SET key = ${r.key}, name = ${r.name}, description = ${r.description}, anchor = ${r.anchor}, period_days = ${r.periodDays},
          law_days = ${r.lawDays}, law_basis = ${r.lawBasis}, notify = ${r.notify}, third_schedule = ${r.thirdSchedule}, active = ${r.active}, updated_at = now()
        WHERE organization_id = ${orgId}::uuid AND id = ${ruleId}::uuid RETURNING *`;
      // New dates for everyone still tracked under this rule; a pending notice stays valid only if the date didn't move earlier.
      const subjects = await tx.$queryRaw<SubjectRow[]>`
        SELECT * FROM dpdp_retention_subjects WHERE organization_id = ${orgId}::uuid AND rule_id = ${ruleId}::uuid AND status IN ('ACTIVE', 'NOTICE_SENT')`;
      let moved = 0;
      for (const s of subjects) moved += (await this.recompute(tx, asRule(row!), s)) ? 1 : 0;
      await this.log(tx, orgId, actor, "retention_rule_changed", "dpdp_retention_rule", ruleId, { key: r.key, periodDays: r.periodDays, lawDays: r.lawDays, active: r.active, datesChanged: moved });
      return { ...ruleOut(row!), datesChanged: moved };
    });
  }

  async deleteRule(orgId: string, actor: Actor, ruleId: string) {
    return this.tx(orgId, actor, async (tx) => {
      const [n] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM dpdp_retention_subjects WHERE organization_id = ${orgId}::uuid AND rule_id = ${ruleId}::uuid`;
      if (n!.n) throw new ConflictError("People are tracked under this rule (and its erasure proof is kept). Switch it off instead.");
      const deleted = await tx.$executeRaw`DELETE FROM dpdp_retention_rules WHERE organization_id = ${orgId}::uuid AND id = ${ruleId}::uuid`;
      if (!deleted) throw new NotFoundError("Rule not found.");
      await this.log(tx, orgId, actor, "retention_rule_deleted", "dpdp_retention_rule", ruleId);
      return { deleted: true };
    });
  }

  /** Sets the due date from the rule; returns true when it changed. Clears a notice that no longer gives 48 hours. */
  private async recompute(tx: TenantTx, rule: RetentionRule, s: SubjectRow): Promise<boolean> {
    const due = erasureDueAt(rule, { collectedAt: s.collected_at, lastActivityAt: s.last_activity_at, purposeEndedAt: s.purpose_ended_at });
    const same = (due?.getTime() ?? null) === (s.due_at ? new Date(s.due_at).getTime() : null);
    if (same) return false;
    const keepNotice = s.status === "NOTICE_SENT" && due && s.notice_sent_at && due.getTime() - new Date(s.notice_sent_at).getTime() >= NOTICE_MIN_MS
      && due.getTime() >= new Date(s.due_at ?? 0).getTime();
    await tx.$executeRaw`
      UPDATE dpdp_retention_subjects SET due_at = ${due}, status = ${keepNotice ? "NOTICE_SENT" : "ACTIVE"},
        notice_sent_at = ${keepNotice ? s.notice_sent_at : null}, notice_channel = CASE WHEN ${!!keepNotice} THEN notice_channel ELSE NULL END, updated_at = now()
      WHERE id = ${s.id}::uuid`;
    return true;
  }

  // ------------------------------------------------------------------------------------------ activity (your systems)
  /**
   * Records that a person used the service (or that a purpose ended). Resets the clock: a pending 48-hour notice
   * is cancelled, as Rule 8(2) says logging in or getting in touch keeps the data.
   */
  async activity(orgId: string, input: { subjectId: string; purposes?: string[]; at?: string; email?: string | null; purposeEnded?: boolean }) {
    const at = input.at ? new Date(input.at) : new Date();
    if (Number.isNaN(at.getTime()) || at.getTime() > Date.now() + 5 * 60_000) throw new BadRequestError("\"at\" must be a valid time, not in the future.");
    if (input.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email)) throw new BadRequestError("The email address doesn't look right.");
    const hash = this.protect.fingerprint(orgId, "subject", input.subjectId);
    return this.tx(orgId, { userId: null }, async (tx) => {
      const rules = await tx.$queryRaw<RuleRow[]>`
        SELECT * FROM dpdp_retention_rules WHERE organization_id = ${orgId}::uuid AND active
          AND (${input.purposes?.length ? input.purposes : null}::text[] IS NULL OR key = ANY(${input.purposes ?? []}::text[]))`;
      if (input.purposes?.length) {
        const unknown = input.purposes.filter((k) => !rules.some((r) => r.key === k));
        if (unknown.length) throw new BadRequestError(`Unknown or inactive retention rule: ${unknown.join(", ")}.`);
      }
      if (!rules.length) throw new BadRequestError("No active retention rules. Add one in ConsentOS (DPDP → Retention and erasure).");
      const out: { rule: string; dueAt: string | null; status: string }[] = [];
      for (const r of rules) {
        const [existing] = await tx.$queryRaw<SubjectRow[]>`
          SELECT * FROM dpdp_retention_subjects WHERE rule_id = ${r.id}::uuid AND subject_hash = ${hash} FOR UPDATE`;
        // Erased before and now back: the same row starts again (the earlier erasure stays in the audit log).
        const live = existing && existing.status !== "ERASED" ? existing : undefined;
        const last = live && new Date(live.last_activity_at) > at ? new Date(live.last_activity_at) : at;
        const ended = input.purposeEnded ? at : input.purposeEnded === false ? null : live?.purpose_ended_at ?? null;
        const due = erasureDueAt(asRule(r), { collectedAt: live?.collected_at ?? at, lastActivityAt: last, purposeEndedAt: ended });
        const emailSealed = input.email === null ? null : input.email ? this.protect.seal(input.email.trim().toLowerCase()) : live?.email_sealed ?? null;
        if (live) {
          await tx.$executeRaw`
            UPDATE dpdp_retention_subjects SET last_activity_at = ${last}, purpose_ended_at = ${ended}, due_at = ${due}, email_sealed = ${emailSealed},
              status = 'ACTIVE', notice_sent_at = NULL, notice_channel = NULL, updated_at = now()
            WHERE id = ${live.id}::uuid`;
        } else if (existing) {
          await tx.$executeRaw`
            UPDATE dpdp_retention_subjects SET subject_sealed = ${this.protect.seal(input.subjectId)}, email_sealed = ${emailSealed}, collected_at = ${at},
              last_activity_at = ${last}, purpose_ended_at = ${ended}, due_at = ${due}, status = 'ACTIVE', notice_sent_at = NULL, notice_channel = NULL,
              erased_at = NULL, erasure_reference = NULL, updated_at = now()
            WHERE id = ${existing.id}::uuid`;
        } else {
          await tx.$executeRaw`
            INSERT INTO dpdp_retention_subjects (organization_id, rule_id, subject_hash, subject_sealed, email_sealed, collected_at, last_activity_at, purpose_ended_at, due_at)
            VALUES (${orgId}::uuid, ${r.id}::uuid, ${hash}, ${this.protect.seal(input.subjectId)}, ${emailSealed}, ${at}, ${last}, ${ended}, ${due})`;
        }
        out.push({ rule: r.key, dueAt: due?.toISOString() ?? null, status: "ACTIVE" });
      }
      return { subject: "recorded", rules: out };
    });
  }

  /** Your systems confirm that they erased the data. Identifier and email are removed; the proof stays. */
  async confirmErasure(orgId: string, actor: Actor, input: { subjectId?: string; recordId?: string; purpose?: string; reference?: string }) {
    return this.tx(orgId, actor, async (tx) => {
      const rows = input.recordId
        ? await tx.$queryRaw<(SubjectRow & { key: string })[]>`
            SELECT s.*, r.key FROM dpdp_retention_subjects s JOIN dpdp_retention_rules r ON r.id = s.rule_id
            WHERE s.organization_id = ${orgId}::uuid AND s.id = ${input.recordId}::uuid`
        : await tx.$queryRaw<(SubjectRow & { key: string })[]>`
            SELECT s.*, r.key FROM dpdp_retention_subjects s JOIN dpdp_retention_rules r ON r.id = s.rule_id
            WHERE s.organization_id = ${orgId}::uuid AND s.subject_hash = ${this.protect.fingerprint(orgId, "subject", input.subjectId ?? "")}
              AND (${input.purpose ?? null}::text IS NULL OR r.key = ${input.purpose ?? null}) AND s.status <> 'ERASED'`;
      if (!rows.length) throw new NotFoundError("Nothing to confirm for this person.");
      for (const s of rows) {
        await tx.$executeRaw`
          UPDATE dpdp_retention_subjects SET status = 'ERASED', erased_at = now(), erasure_reference = ${(input.reference ?? "").slice(0, 200) || null},
            subject_sealed = NULL, email_sealed = NULL, updated_at = now()
          WHERE id = ${s.id}::uuid`;
        await this.log(tx, orgId, actor, "erasure_confirmed", "dpdp_retention_subject", s.id, { rule: s.key, dueAt: s.due_at, early: s.status !== "DUE", reference: input.reference ?? null });
      }
      return { confirmed: rows.length };
    });
  }

  /** People whose data is due for erasure now (for your systems or staff). */
  async dueList(orgId: string, actor: Actor, opts: { includeIds: boolean; limit: number }) {
    return this.tx(orgId, actor, async (tx) => {
      const rows = await tx.$queryRaw<(SubjectRow & { key: string; name: string })[]>`
        SELECT s.*, r.key, r.name FROM dpdp_retention_subjects s JOIN dpdp_retention_rules r ON r.id = s.rule_id
        WHERE s.organization_id = ${orgId}::uuid AND s.status IN ('DUE', 'NOTICE_SENT') ORDER BY s.due_at LIMIT ${opts.limit}`;
      return rows.map((s) => ({
        recordId: s.id, rule: s.key, ruleName: s.name, status: s.status, dueAt: s.due_at, noticeSentAt: s.notice_sent_at, lastActivityAt: s.last_activity_at,
        ...(opts.includeIds ? { subjectId: this.protect.open(s.subject_sealed) } : {}), email: maskEmail(this.protect.open(s.email_sealed)),
      }));
    });
  }

  async recent(orgId: string, actor: Actor) {
    return this.tx(orgId, actor, (tx) => tx.$queryRaw<Record<string, unknown>[]>`
      SELECT s.id AS "recordId", r.name AS "ruleName", s.status, s.due_at AS "dueAt", s.notice_sent_at AS "noticeSentAt", s.notice_channel AS "noticeChannel",
             s.erased_at AS "erasedAt", s.erasure_reference AS "reference"
      FROM dpdp_retention_subjects s JOIN dpdp_retention_rules r ON r.id = s.rule_id
      WHERE s.organization_id = ${orgId}::uuid AND s.status IN ('NOTICE_SENT', 'DUE', 'ERASED')
      ORDER BY COALESCE(s.erased_at, s.due_at) DESC NULLS LAST LIMIT 100`);
  }

  // ------------------------------------------------------------------------------------------ worker
  /** 48-hour notices and due erasures for one organization. */
  async runDue(orgId: string, now = new Date()): Promise<{ notices: number; emails: number; due: number; unreachable: number }> {
    const system: Actor = { userId: null };
    return this.tx(orgId, system, async (tx) => {
      const orgName = await this.orgName(tx, orgId);
      let notices = 0, emails = 0, due = 0, unreachable = 0;
      const lead = new Date(now.getTime() + NOTICE_LEAD_MS);
      const toNotify = await tx.$queryRaw<(SubjectRow & { name: string; key: string })[]>`
        SELECT s.*, r.name, r.key FROM dpdp_retention_subjects s JOIN dpdp_retention_rules r ON r.id = s.rule_id
        WHERE s.organization_id = ${orgId}::uuid AND s.status = 'ACTIVE' AND r.notify AND s.due_at IS NOT NULL AND s.due_at <= ${lead}
        ORDER BY s.due_at LIMIT 500 FOR UPDATE OF s SKIP LOCKED`;
      for (const s of toNotify) {
        // Never less than 48 hours between the notice and the erasure.
        const dueAt = new Date(Math.max(new Date(s.due_at!).getTime(), now.getTime() + NOTICE_MIN_MS));
        const email = this.protect.open(s.email_sealed);
        const text = erasureNoticeText({ orgName, purpose: s.name, dueAt });
        let channel: "EMAIL" | "WEBHOOK" | null = null;
        if (email) {
          try {
            await this.email.send({ template: "dpdp_notice", to: email, data: { name: "", orgName, subject: text.subject, body: text.body } } as never);
            channel = "EMAIL"; emails++;
          } catch { /* fall back to the webhook */ }
        }
        const hooks = await this.webhook(tx, orgId, "dpdp.erasure_notice", {
          recordId: s.id, subjectId: this.protect.open(s.subject_sealed), purpose: s.key, dueAt: dueAt.toISOString(), emailedByConsentOS: channel === "EMAIL",
          message: { subject: text.subject, body: text.body },
        });
        if (!channel && hooks) channel = "WEBHOOK";
        if (!channel) { unreachable++; continue; }
        await tx.$executeRaw`UPDATE dpdp_retention_subjects SET status = 'NOTICE_SENT', notice_sent_at = ${now}, notice_channel = ${channel}, due_at = ${dueAt}, updated_at = now() WHERE id = ${s.id}::uuid`;
        await this.log(tx, orgId, system, "erasure_notice_sent", "dpdp_retention_subject", s.id, { rule: s.key, dueAt: dueAt.toISOString(), channel });
        notices++;
      }
      const ready = await tx.$queryRaw<(SubjectRow & { key: string; notify: boolean })[]>`
        SELECT s.*, r.key, r.notify FROM dpdp_retention_subjects s JOIN dpdp_retention_rules r ON r.id = s.rule_id
        WHERE s.organization_id = ${orgId}::uuid AND s.due_at <= ${now}
          AND (s.status = 'NOTICE_SENT' OR (s.status = 'ACTIVE' AND NOT r.notify))
        ORDER BY s.due_at LIMIT 500 FOR UPDATE OF s SKIP LOCKED`;
      for (const s of ready) {
        await tx.$executeRaw`UPDATE dpdp_retention_subjects SET status = 'DUE', updated_at = now() WHERE id = ${s.id}::uuid`;
        await this.webhook(tx, orgId, "dpdp.erasure_due", { recordId: s.id, subjectId: this.protect.open(s.subject_sealed), purpose: s.key, dueAt: s.due_at });
        await this.log(tx, orgId, system, "erasure_due", "dpdp_retention_subject", s.id, { rule: s.key });
        due++;
      }
      return { notices, emails, due, unreachable };
    });
  }
}

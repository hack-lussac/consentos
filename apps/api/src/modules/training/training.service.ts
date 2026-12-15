import { BadRequestError, ConflictError, NotFoundError } from "../../common/errors.js";
import { withTenant, type Db, type TenantTx } from "../../database/index.js";
import { uuidv7 } from "../../utils/uuid.js";
import type { AuditService } from "../audit/index.js";
import type { OrgContext } from "../permissions/index.js";
import type { EmailSender } from "../notifications/index.js";
import { STARTERS, type QuizQuestion } from "./training.starter.js";

export interface Actor { userId: string | null; requestId?: string | null; ip?: string | null }
const SYSTEM: Actor = { userId: null };
export const KINDS = ["POLICY", "TRAINING"] as const;
const MAX_ITEMS = 100;
const day = (d: Date | string | null) => (d ? new Date(d).toISOString().slice(0, 10) : null);

export interface ItemInput {
  kind?: (typeof KINDS)[number]; title?: string; summary?: string; body?: string; linkUrl?: string; quiz?: QuizQuestion[]; passMark?: number;
  recurrenceMonths?: number | null; dueDays?: number; status?: "ACTIVE" | "ARCHIVED"; newVersion?: boolean;
}
type ItemRow = { id: string; kind: string; title: string; summary: string; body: string; link_url: string; quiz: QuizQuestion[]; pass_mark: number; recurrence_months: number | null; due_days: number; version: number; status: string; updated_at: Date };

/** Marks answers against the questions. Returns the percentage and, for each question, whether it was right. */
export function scoreQuiz(quiz: QuizQuestion[], answers: number[]): { score: number; results: { correct: boolean; why: string }[] } {
  if (!quiz.length) return { score: 100, results: [] };
  const results = quiz.map((q, i) => ({ correct: answers[i] === q.correct, why: q.why ?? "" }));
  return { score: Math.round((results.filter((r) => r.correct).length / quiz.length) * 100), results };
}

function cleanQuiz(quiz: QuizQuestion[] | undefined): QuizQuestion[] | undefined {
  if (!quiz) return undefined;
  return quiz.slice(0, 20).map((q, n) => {
    const options = q.options.map((o) => o.trim().slice(0, 200)).filter(Boolean).slice(0, 5);
    if (!q.q.trim()) throw new BadRequestError(`Question ${n + 1} needs some text.`);
    if (options.length < 2) throw new BadRequestError(`Question ${n + 1} needs at least two answers.`);
    if (!Number.isInteger(q.correct) || q.correct < 0 || q.correct >= options.length) throw new BadRequestError(`Question ${n + 1}: choose which answer is right.`);
    return { q: q.q.trim().slice(0, 300), options, correct: q.correct, why: (q.why ?? "").trim().slice(0, 300) };
  });
}

export interface TrainingOptions { email?: EmailSender; publicWebUrl?: string; warn?: (msg: string, err?: unknown) => void }

/** Policies and training for the team: assigns them to everyone, collects the sign-off (and quiz result), and keeps the evidence. */
export class TrainingService {
  private readonly o: TrainingOptions;
  constructor(private readonly db: Db, private readonly audit: AuditService, options: TrainingOptions = {}) { this.o = options; }
  private tx<T>(orgId: string, a: Actor, fn: (tx: TenantTx) => Promise<T>) { return withTenant(this.db, { organizationId: orgId, userId: a.userId }, fn); }
  private log(tx: TenantTx, orgId: string, a: Actor, action: string, id: string, metadata: Record<string, unknown> = {}) {
    return this.audit.record(tx, { organizationId: orgId, actorUserId: a.userId, actorType: a.userId ? "user" : "system", requestId: a.requestId ?? null, sourceIp: a.ip ?? null, action, resourceType: "training_item", resourceId: id, metadata });
  }

  /** Makes sure everyone active in the organization has the current version of each active item as a to-do (new people, new versions, yearly repeats). */
  private async sync(tx: TenantTx, orgId: string, now = new Date()) {
    await tx.$executeRaw`
      INSERT INTO training_assignments (id, organization_id, item_id, user_id, item_version, assigned_at, due_at)
      SELECT gen_random_uuid(), i.organization_id, i.id, m.user_id, i.version, ${now}, ${now}::timestamptz + make_interval(days => i.due_days)
      FROM training_items i JOIN memberships m ON m.organization_id = i.organization_id AND m.status::text = 'active'
      WHERE i.organization_id = ${orgId}::uuid AND i.status = 'ACTIVE'
        AND NOT EXISTS (SELECT 1 FROM training_assignments a WHERE a.item_id = i.id AND a.user_id = m.user_id)`;
    await tx.$executeRaw`
      INSERT INTO training_assignments (id, organization_id, item_id, user_id, item_version, assigned_at, due_at)
      SELECT gen_random_uuid(), l.organization_id, i.id, l.user_id, i.version, ${now}, ${now}::timestamptz + make_interval(days => i.due_days)
      FROM (SELECT DISTINCT ON (item_id, user_id) * FROM training_assignments WHERE organization_id = ${orgId}::uuid ORDER BY item_id, user_id, assigned_at DESC) l
      JOIN training_items i ON i.id = l.item_id AND i.status = 'ACTIVE'
      JOIN memberships m ON m.organization_id = l.organization_id AND m.user_id = l.user_id AND m.status::text = 'active'
      WHERE l.completed_at IS NOT NULL
        AND (l.item_version < i.version OR (i.recurrence_months IS NOT NULL AND l.completed_at < ${now}::timestamptz - make_interval(months => i.recurrence_months)))`;
    await tx.$executeRaw`
      UPDATE training_assignments a SET item_version = i.version, due_at = ${now}::timestamptz + make_interval(days => i.due_days), reminded_at = NULL
      FROM training_items i WHERE a.item_id = i.id AND a.organization_id = ${orgId}::uuid AND a.completed_at IS NULL AND a.item_version < i.version`;
  }

  // ------------------------------------------------------------------------------------------------ for everyone
  /** My to-do list and what I have already signed. Correct answers are never sent. */
  async mine(ctx: OrgContext, a: Actor) {
    return this.tx(ctx.orgId, a, async (tx) => {
      await this.sync(tx, ctx.orgId);
      const rows = await tx.$queryRaw<{ id: string; item_id: string; kind: string; title: string; summary: string; body: string; link_url: string; quiz: QuizQuestion[]; pass_mark: number; item_version: number; due_at: Date; assigned_at: Date; completed_at: Date | null; score: number | null }[]>`
        SELECT a.id, a.item_id, i.kind, i.title, i.summary, i.body, i.link_url, i.quiz, i.pass_mark, a.item_version, a.due_at, a.assigned_at, a.completed_at, a.score
        FROM training_assignments a JOIN training_items i ON i.id = a.item_id
        WHERE a.organization_id = ${ctx.orgId}::uuid AND a.user_id = ${a.userId}::uuid AND (a.completed_at IS NULL OR a.completed_at > now() - interval '2 years')
        ORDER BY (a.completed_at IS NOT NULL), a.due_at LIMIT 300`;
      const now = Date.now();
      return {
        data: rows.map((r) => ({
          id: r.id, itemId: r.item_id, kind: r.kind, title: r.title, summary: r.summary, body: r.completed_at ? "" : r.body, linkUrl: r.link_url, version: r.item_version,
          questions: r.completed_at ? [] : (r.quiz ?? []).map((q) => ({ q: q.q, options: q.options })), passMark: r.pass_mark,
          dueAt: r.due_at, assignedAt: r.assigned_at, completedAt: r.completed_at, score: r.score, overdue: !r.completed_at && r.due_at.getTime() < now,
        })),
        open: rows.filter((r) => !r.completed_at).length, overdue: rows.filter((r) => !r.completed_at && r.due_at.getTime() < now).length,
      };
    });
  }

  /** I confirm I have read it (and, if there is a quiz, answer it). A wrong quiz does not count and can be retried. */
  async complete(ctx: OrgContext, a: Actor, assignmentId: string, input: { confirm: boolean; answers?: number[] }) {
    if (!input.confirm) throw new BadRequestError("Tick the box to confirm you have read and understood it.");
    return this.tx(ctx.orgId, a, async (tx) => {
      const [r] = await tx.$queryRaw<{ id: string; item_id: string; title: string; quiz: QuizQuestion[]; pass_mark: number; item_version: number; version: number }[]>`
        SELECT a.id, a.item_id, i.title, i.quiz, i.pass_mark, a.item_version, i.version FROM training_assignments a JOIN training_items i ON i.id = a.item_id
        WHERE a.id = ${assignmentId}::uuid AND a.organization_id = ${ctx.orgId}::uuid AND a.user_id = ${a.userId}::uuid AND a.completed_at IS NULL FOR UPDATE OF a`;
      if (!r) throw new NotFoundError("This item is not waiting for you. Refresh the page.");
      const quiz = r.quiz ?? [];
      if (quiz.length && (input.answers?.length ?? 0) !== quiz.length) throw new BadRequestError("Answer every question.");
      const { score, results } = scoreQuiz(quiz, input.answers ?? []);
      const passed = score >= r.pass_mark;
      if (passed) {
        await tx.$executeRaw`UPDATE training_assignments SET completed_at = now(), score = ${quiz.length ? score : null}, item_version = ${r.version} WHERE id = ${assignmentId}::uuid`;
        await this.log(tx, ctx.orgId, a, "training.completed", r.item_id, { title: r.title, version: r.version, score: quiz.length ? score : null });
      } else await this.log(tx, ctx.orgId, a, "training.quiz_failed", r.item_id, { title: r.title, score });
      return { passed, score: quiz.length ? score : null, results: passed ? results.map((x) => ({ correct: x.correct, why: "" })) : results.map((x) => ({ correct: x.correct, why: x.correct ? "" : x.why })), passMark: r.pass_mark };
    });
  }

  // ------------------------------------------------------------------------------------------------ for managers
  async items(ctx: OrgContext, a: Actor) {
    return this.tx(ctx.orgId, a, async (tx) => {
      await this.sync(tx, ctx.orgId);
      const rows = await tx.$queryRaw<(ItemRow & { assigned: number; done: number; overdue: number })[]>`
        SELECT i.id, i.kind, i.title, i.summary, i.body, i.link_url, i.quiz, i.pass_mark, i.recurrence_months, i.due_days, i.version, i.status, i.updated_at,
               count(a.id) FILTER (WHERE a.id IS NOT NULL AND (a.completed_at IS NULL OR a.item_version = i.version))::int AS assigned,
               count(a.id) FILTER (WHERE a.completed_at IS NOT NULL AND a.item_version = i.version)::int AS done,
               count(a.id) FILTER (WHERE a.completed_at IS NULL AND a.due_at < now())::int AS overdue
        FROM training_items i
        LEFT JOIN LATERAL (SELECT DISTINCT ON (user_id) * FROM training_assignments x WHERE x.item_id = i.id ORDER BY x.user_id, x.assigned_at DESC) a ON true
        WHERE i.organization_id = ${ctx.orgId}::uuid GROUP BY i.id ORDER BY (i.status = 'ARCHIVED'), i.kind, lower(i.title) LIMIT ${MAX_ITEMS}`;
      const active = rows.filter((r) => r.status === "ACTIVE");
      const assigned = active.reduce((n, r) => n + r.assigned, 0), done = active.reduce((n, r) => n + r.done, 0);
      return {
        data: rows.map((r) => ({
          id: r.id, kind: r.kind, title: r.title, summary: r.summary, body: r.body, linkUrl: r.link_url, quiz: r.quiz ?? [], passMark: r.pass_mark, recurrenceMonths: r.recurrence_months, dueDays: r.due_days,
          version: r.version, status: r.status, updatedAt: r.updated_at, assigned: r.assigned, done: r.done, overdue: r.overdue,
        })),
        summary: { items: active.length, assigned, done, overdue: active.reduce((n, r) => n + r.overdue, 0), percent: assigned ? Math.round((done / assigned) * 100) : null },
      };
    });
  }

  async create(ctx: OrgContext, a: Actor, input: ItemInput) {
    if (!input.title?.trim()) throw new BadRequestError("Give it a title.");
    if (!input.kind) throw new BadRequestError("Choose policy or training.");
    if (!input.body?.trim() && !input.linkUrl?.trim()) throw new BadRequestError("Add the text people must read, or a link to it.");
    const quiz = cleanQuiz(input.quiz) ?? [];
    return this.tx(ctx.orgId, a, async (tx) => {
      const [c] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM training_items WHERE organization_id = ${ctx.orgId}::uuid`;
      if ((c?.n ?? 0) >= MAX_ITEMS) throw new ConflictError(`You can have up to ${MAX_ITEMS} policies and trainings.`);
      const id = uuidv7();
      await this.insert(tx, ctx.orgId, a, id, { ...input, quiz });
      await this.log(tx, ctx.orgId, a, "training.item_created", id, { title: input.title });
      await this.sync(tx, ctx.orgId);
      return { id };
    });
  }
  private insert(tx: TenantTx, orgId: string, a: Actor, id: string, i: ItemInput & { quiz: QuizQuestion[] }) {
    return tx.$executeRaw`
      INSERT INTO training_items (id, organization_id, kind, title, summary, body, link_url, quiz, pass_mark, recurrence_months, due_days, created_by)
      VALUES (${id}::uuid, ${orgId}::uuid, ${i.kind}, ${i.title!.trim().slice(0, 160)}, ${(i.summary ?? "").trim().slice(0, 500)}, ${(i.body ?? "").slice(0, 40000)}, ${(i.linkUrl ?? "").trim().slice(0, 500)},
              ${JSON.stringify(i.quiz)}::jsonb, ${i.passMark ?? 80}, ${i.recurrenceMonths ?? null}, ${i.dueDays ?? 14}, ${a.userId}::uuid)`;
  }

  async update(ctx: OrgContext, a: Actor, id: string, input: ItemInput) {
    const quiz = cleanQuiz(input.quiz);
    return this.tx(ctx.orgId, a, async (tx) => {
      const [cur] = await tx.$queryRaw<ItemRow[]>`SELECT * FROM training_items WHERE id = ${id}::uuid AND organization_id = ${ctx.orgId}::uuid FOR UPDATE`;
      if (!cur) throw new NotFoundError("Not found.");
      const has = (k: keyof ItemInput) => input[k] !== undefined;
      await tx.$executeRaw`
        UPDATE training_items SET kind = ${input.kind ?? cur.kind}, title = ${has("title") ? input.title!.trim().slice(0, 160) || cur.title : cur.title}, summary = ${has("summary") ? input.summary!.trim().slice(0, 500) : cur.summary},
          body = ${has("body") ? input.body!.slice(0, 40000) : cur.body}, link_url = ${has("linkUrl") ? input.linkUrl!.trim().slice(0, 500) : cur.link_url}, quiz = ${JSON.stringify(quiz ?? cur.quiz ?? [])}::jsonb,
          pass_mark = ${input.passMark ?? cur.pass_mark}, recurrence_months = ${has("recurrenceMonths") ? input.recurrenceMonths ?? null : cur.recurrence_months}, due_days = ${input.dueDays ?? cur.due_days},
          status = ${input.status ?? cur.status}, version = version + ${input.newVersion ? 1 : 0}, updated_at = now() WHERE id = ${id}::uuid`;
      await this.log(tx, ctx.orgId, a, input.newVersion ? "training.new_version" : "training.item_updated", id, { title: cur.title, version: cur.version + (input.newVersion ? 1 : 0) });
      await this.sync(tx, ctx.orgId);
      return { id };
    });
  }

  async remove(ctx: OrgContext, a: Actor, id: string) {
    await this.tx(ctx.orgId, a, async (tx) => {
      const n = await tx.$executeRaw`DELETE FROM training_items WHERE id = ${id}::uuid AND organization_id = ${ctx.orgId}::uuid`;
      if (!n) throw new NotFoundError("Not found.");
      await this.log(tx, ctx.orgId, a, "training.item_deleted", id);
    });
  }

  /** Adds the starter policies and training that are not there yet (matched by title). */
  async addStarters(ctx: OrgContext, a: Actor) {
    return this.tx(ctx.orgId, a, async (tx) => {
      const have = new Set((await tx.$queryRaw<{ t: string }[]>`SELECT lower(title) AS t FROM training_items WHERE organization_id = ${ctx.orgId}::uuid`).map((r) => r.t));
      let added = 0;
      for (const s of STARTERS) {
        if (have.has(s.title.toLowerCase())) continue;
        const id = uuidv7();
        await this.insert(tx, ctx.orgId, a, id, { kind: s.kind, title: s.title, summary: s.summary, body: s.body, quiz: s.quiz, passMark: s.passMark, recurrenceMonths: s.recurrenceMonths, dueDays: s.dueDays });
        await this.log(tx, ctx.orgId, a, "training.item_created", id, { title: s.title, starter: true });
        added++;
      }
      await this.sync(tx, ctx.orgId);
      return { added };
    });
  }

  /** Who has signed one item and who has not. */
  async people(ctx: OrgContext, a: Actor, id: string) {
    return this.tx(ctx.orgId, a, async (tx) => {
      await this.sync(tx, ctx.orgId);
      const [it] = await tx.$queryRaw<{ title: string; version: number }[]>`SELECT title, version FROM training_items WHERE id = ${id}::uuid AND organization_id = ${ctx.orgId}::uuid`;
      if (!it) throw new NotFoundError("Not found.");
      const rows = await tx.$queryRaw<{ user_id: string; name: string | null; email: string; due_at: Date; completed_at: Date | null; score: number | null; item_version: number; last_done: Date | null }[]>`
        SELECT u.id AS user_id, u.display_name AS name, u.email::text AS email, a.due_at, a.completed_at, a.score, a.item_version,
               (SELECT max(x.completed_at) FROM training_assignments x WHERE x.item_id = ${id}::uuid AND x.user_id = u.id) AS last_done
        FROM memberships m JOIN users u ON u.id = m.user_id
        LEFT JOIN LATERAL (SELECT * FROM training_assignments x WHERE x.item_id = ${id}::uuid AND x.user_id = u.id ORDER BY x.assigned_at DESC LIMIT 1) a ON true
        WHERE m.organization_id = ${ctx.orgId}::uuid AND m.status::text = 'active' ORDER BY (a.completed_at IS NOT NULL), lower(coalesce(u.display_name, u.email::text)) LIMIT 1000`;
      const now = Date.now();
      return { title: it.title, version: it.version, data: rows.map((r) => ({ userId: r.user_id, name: r.name ?? r.email, email: r.email, dueAt: r.due_at, completedAt: r.completed_at, score: r.score, lastDone: r.last_done,
        status: r.completed_at ? "DONE" : r.due_at && r.due_at.getTime() < now ? "OVERDUE" : "WAITING" })) };
    });
  }

  /** Emails everyone who has not signed an item yet (managers press the button; the worker does it automatically near the due date). */
  async remindNow(ctx: OrgContext, a: Actor, id: string) {
    if (!this.o.email) throw new BadRequestError("Email is not set up, so reminders cannot be sent.");
    const data = await this.tx(ctx.orgId, a, async (tx) => {
      await this.sync(tx, ctx.orgId);
      const rows = await tx.$queryRaw<{ aid: string; title: string; due_at: Date; email: string; name: string | null }[]>`
        SELECT a.id AS aid, i.title, a.due_at, u.email::text AS email, u.display_name AS name FROM training_assignments a JOIN training_items i ON i.id = a.item_id JOIN users u ON u.id = a.user_id
        WHERE a.item_id = ${id}::uuid AND a.organization_id = ${ctx.orgId}::uuid AND a.completed_at IS NULL LIMIT 1000`;
      const [org] = await tx.$queryRaw<{ name: string }[]>`SELECT name FROM organizations WHERE id = ${ctx.orgId}::uuid`;
      return { rows, org: org?.name ?? "your organization" };
    });
    const sent = await this.sendGrouped(ctx.orgId, data.org, data.rows.map((r) => ({ id: r.aid, email: r.email, name: r.name ?? "", title: r.title, due: r.due_at })), new Date());
    if (sent.ids.length) await this.tx(ctx.orgId, SYSTEM, (tx) => tx.$executeRaw`UPDATE training_assignments SET reminded_at = now() WHERE organization_id = ${ctx.orgId}::uuid AND id = ANY(${sent.ids}::uuid[])`);
    return { people: data.rows.length, emails: sent.emails };
  }

  private async sendGrouped(orgId: string, orgName: string, items: { id: string; email: string; name: string; title: string; due: Date }[], now: Date) {
    const per = new Map<string, { name: string; list: typeof items }>();
    for (const i of items) { const e = per.get(i.email) ?? { name: i.name, list: [] }; e.list.push(i); per.set(i.email, e); }
    const link = this.o.publicWebUrl ? `${this.o.publicWebUrl.replace(/\/+$/, "")}/o/${orgId}/training` : "";
    let emails = 0; const ids: string[] = [];
    for (const [email, { name, list }] of per) {
      const late = list.filter((x) => x.due < now).length;
      const subject = late ? `${late} policy or training sign-off${late === 1 ? " is" : "s are"} overdue` : `${list.length} policy or training sign-off${list.length === 1 ? " is" : "s are"} due soon`;
      const body = [`Please complete the following at ${orgName}:`, "", ...list.slice(0, 15).map((x) => `- ${x.title} (${x.due < now ? "was due" : "due"} ${day(x.due)})`), list.length > 15 ? `And ${list.length - 15} more.` : "", "", link ? `Open your list: ${link}` : ""].filter((l, i, arr) => l !== "" || arr[i - 1] !== "").join("\n");
      try { await this.o.email!.send({ template: "breach_notice", to: email, data: { name, orgName, subject, body } }); emails++; ids.push(...list.map((x) => x.id)); } catch { /* try again next run */ }
    }
    return { emails, ids };
  }

  /** Called by the background worker: reminds people whose sign-off is due within two days or late (at most every three days). */
  async remind(now = new Date()): Promise<{ organizations: number; emails: number }> {
    if (!this.o.email) return { organizations: 0, emails: 0 };
    const orgs = await this.db.$queryRaw<{ organization_id: string }[]>`SELECT organization_id FROM training_due_organization_ids(${now})`;
    let emails = 0;
    for (const { organization_id: orgId } of orgs) {
      try {
        const ctx = await this.tx(orgId, SYSTEM, async (tx) => {
          const rows = await tx.$queryRaw<{ aid: string; title: string; due_at: Date; email: string; name: string | null }[]>`
            SELECT a.id AS aid, i.title, a.due_at, u.email::text AS email, u.display_name AS name FROM training_assignments a JOIN training_items i ON i.id = a.item_id AND i.status = 'ACTIVE' JOIN users u ON u.id = a.user_id
            WHERE a.organization_id = ${orgId}::uuid AND a.completed_at IS NULL AND a.due_at < ${now}::timestamptz + interval '2 days' AND (a.reminded_at IS NULL OR a.reminded_at < ${now}::timestamptz - interval '3 days') LIMIT 2000`;
          const [org] = await tx.$queryRaw<{ name: string }[]>`SELECT name FROM organizations WHERE id = ${orgId}::uuid`;
          return { rows, org: org?.name ?? "your organization" };
        });
        const sent = await this.sendGrouped(orgId, ctx.org, ctx.rows.map((r) => ({ id: r.aid, email: r.email, name: r.name ?? "", title: r.title, due: r.due_at })), now);
        emails += sent.emails;
        if (sent.ids.length) await this.tx(orgId, SYSTEM, (tx) => tx.$executeRaw`UPDATE training_assignments SET reminded_at = ${now} WHERE organization_id = ${orgId}::uuid AND id = ANY(${sent.ids}::uuid[])`);
      } catch (e) { this.o.warn?.("training reminders failed", e); }
    }
    return { organizations: orgs.length, emails };
  }

  /** The sign-off log: who signed which version when. This is the evidence for an auditor. */
  async logCsv(ctx: OrgContext, a: Actor): Promise<string> {
    const rows = await this.tx(ctx.orgId, a, (tx) => tx.$queryRaw<{ title: string; kind: string; item_version: number; name: string | null; email: string; assigned_at: Date; due_at: Date; completed_at: Date | null; score: number | null }[]>`
      SELECT i.title, i.kind, a.item_version, u.display_name AS name, u.email::text AS email, a.assigned_at, a.due_at, a.completed_at, a.score
      FROM training_assignments a JOIN training_items i ON i.id = a.item_id JOIN users u ON u.id = a.user_id
      WHERE a.organization_id = ${ctx.orgId}::uuid ORDER BY lower(i.title), lower(u.email::text), a.assigned_at DESC LIMIT 20000`);
    const cell = (v: unknown) => { const s = String(v ?? ""); return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };
    return [["Policy or training", "Type", "Version", "Person", "Email", "Assigned", "Due", "Signed on", "Quiz score %", "Status"],
      ...rows.map((r) => [r.title, r.kind === "POLICY" ? "Policy" : "Training", r.item_version, r.name ?? "", r.email, day(r.assigned_at), day(r.due_at), r.completed_at ? r.completed_at.toISOString().replace("T", " ").slice(0, 16) + " UTC" : "", r.score ?? "",
        r.completed_at ? "Signed" : r.due_at.getTime() < Date.now() ? "Overdue" : "Waiting"])].map((r) => r.map(cell).join(",")).join("\r\n");
  }
}

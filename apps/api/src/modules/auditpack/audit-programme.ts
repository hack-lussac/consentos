/** Rules for audit findings and their corrective actions. Pure, so they can be tested without a database. */
export type FindingStatus = "OPEN" | "IN_PROGRESS" | "FIXED" | "VERIFIED" | "WAIVED";

const NEXT: Record<FindingStatus, FindingStatus[]> = {
  OPEN: ["IN_PROGRESS", "FIXED", "WAIVED"],
  IN_PROGRESS: ["OPEN", "FIXED", "WAIVED"],
  FIXED: ["IN_PROGRESS", "VERIFIED"],
  VERIFIED: [],
  WAIVED: ["OPEN"],
};
export const canMove = (from: FindingStatus, to: FindingStatus) => from === to || NEXT[from].includes(to);

const text = (s: string | null | undefined) => (s ?? "").trim();

/** What is missing before a finding may move to a new status. Null means fine. */
export function moveProblem(from: FindingStatus, to: FindingStatus, f: { correctiveAction?: string | null; verificationNote?: string | null; waiverNote?: string | null }): string | null {
  if (!canMove(from, to)) return from === "VERIFIED" ? "A verified finding is closed. Raise a new finding instead." : `A finding cannot go from ${from.toLowerCase().replace("_", " ")} to ${to.toLowerCase().replace("_", " ")}.`;
  if (to === "FIXED" && text(f.correctiveAction).length < 10) return "Describe the corrective action that fixed it (at least 10 characters).";
  if (to === "VERIFIED" && text(f.verificationNote).length < 10) return "Say how you checked the fix (at least 10 characters).";
  if (to === "WAIVED" && text(f.waiverNote).length < 10) return "Say why this finding is waived (at least 10 characters).";
  return null;
}

export interface FindingLike { status: FindingStatus; dueAt: Date | null; fixedAt: Date | null; severity: "LOW" | "MEDIUM" | "HIGH" }
const DAY = 86_400_000;
/** Still to be fixed, and past its due date. */
export const isOverdue = (f: FindingLike, now: Date) => (f.status === "OPEN" || f.status === "IN_PROGRESS") && !!f.dueAt && f.dueAt.getTime() < now.getTime();
/** Fixed, but nobody has checked the fix for two weeks. */
export const awaitsCheck = (f: FindingLike, now: Date) => f.status === "FIXED" && !!f.fixedAt && now.getTime() - f.fixedAt.getTime() > 14 * DAY;

export function summarise(rows: FindingLike[], now: Date) {
  const s = { total: rows.length, open: 0, inProgress: 0, fixed: 0, verified: 0, waived: 0, overdue: 0, awaitingCheck: 0, highOpen: 0 };
  for (const f of rows) {
    if (f.status === "OPEN") s.open++; else if (f.status === "IN_PROGRESS") s.inProgress++; else if (f.status === "FIXED") s.fixed++; else if (f.status === "VERIFIED") s.verified++; else s.waived++;
    if (isOverdue(f, now)) s.overdue++;
    if (awaitsCheck(f, now)) s.awaitingCheck++;
    if ((f.status === "OPEN" || f.status === "IN_PROGRESS") && f.severity === "HIGH") s.highOpen++;
  }
  return s;
}

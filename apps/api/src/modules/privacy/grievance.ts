/** The rules behind the grievance queue. Pure, so they are easy to test. */
export const DAY = 86_400_000;
export const CATEGORIES = ["Consent", "Access or correction", "Erasure", "Marketing messages", "Security or breach", "Children's data", "Staff conduct", "Other"] as const;
export const OUTCOMES = ["NONE", "UPHELD", "PARTLY_UPHELD", "NOT_UPHELD"] as const;
export type Outcome = (typeof OUTCOMES)[number];
export type Band = "OVERDUE" | "DUE_SOON" | "ON_TRACK" | "NO_DEADLINE" | "CLOSED";
const CLOSED = new Set(["COMPLETED", "REJECTED", "CANCELLED"]);
export const isClosed = (status: string) => CLOSED.has(status);

/** Where a grievance stands against its deadline. Counts whole days; "due soon" means a week or less. */
export function bandOf(i: { status: string; dueAt: Date | null; now: Date }): { band: Band; daysLeft: number | null } {
  if (isClosed(i.status)) return { band: "CLOSED", daysLeft: null };
  if (!i.dueAt) return { band: "NO_DEADLINE", daysLeft: null };
  const daysLeft = Math.ceil((i.dueAt.getTime() - i.now.getTime()) / DAY);
  return { band: daysLeft < 0 ? "OVERDUE" : daysLeft <= 7 ? "DUE_SOON" : "ON_TRACK", daysLeft };
}

const RANK: Record<Band, number> = { OVERDUE: 0, DUE_SOON: 1, ON_TRACK: 2, NO_DEADLINE: 3, CLOSED: 4 };
/** Most urgent first: overdue, then least time left; closed ones last, newest first. */
export function byUrgency<T extends { band: Band; daysLeft: number | null; createdAt: Date | string }>(a: T, b: T): number {
  if (a.band !== b.band) return RANK[a.band] - RANK[b.band];
  if (a.band === "CLOSED") return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  return (a.daysLeft ?? 9999) - (b.daysLeft ?? 9999);
}

export interface DetailInput { category: string; outcome: Outcome; outcomeNote: string; boardEscalatedAt: string | null; boardReference: string }
/** Why a change to the details cannot be saved, in plain words, or null when it is fine. */
export function detailProblem(i: DetailInput, status: string, now: Date): string | null {
  if (i.category && !(CATEGORIES as readonly string[]).includes(i.category)) return "Pick one of the listed categories.";
  if (i.outcome !== "NONE" && !isClosed(status)) return "Close the request first (complete or reject it), then record how the grievance was decided.";
  if ((i.outcome === "PARTLY_UPHELD" || i.outcome === "NOT_UPHELD") && i.outcomeNote.trim().length < 10) return "Say in a sentence or two why the grievance was not fully upheld. The person is entitled to the reason.";
  if (i.boardEscalatedAt && new Date(`${i.boardEscalatedAt}T00:00:00Z`).getTime() > now.getTime() + DAY) return "The Board referral date cannot be in the future.";
  if (i.boardReference && !i.boardEscalatedAt) return "Add the date the matter was referred to the Board, or clear the reference.";
  return null;
}

export interface Row { band: Band; status: string; createdAt: Date | string; completedAt: Date | string | null; acknowledgedAt: Date | string | null; outcome: Outcome; boardEscalatedAt: string | null }
export interface Summary { open: number; overdue: number; dueSoon: number; notAcknowledged: number; closed: number; avgDaysToClose: number | null; upheldPercent: number | null; escalated: number }
export function summarise(rows: Row[]): Summary {
  const open = rows.filter((r) => r.band !== "CLOSED");
  const closed = rows.filter((r) => r.band === "CLOSED");
  const done = closed.filter((r) => r.completedAt && r.status !== "CANCELLED");
  const days = done.map((r) => (new Date(r.completedAt!).getTime() - new Date(r.createdAt).getTime()) / DAY);
  const decided = rows.filter((r) => r.outcome !== "NONE");
  const upheld = decided.filter((r) => r.outcome !== "NOT_UPHELD").length;
  return {
    open: open.length, overdue: open.filter((r) => r.band === "OVERDUE").length, dueSoon: open.filter((r) => r.band === "DUE_SOON").length,
    notAcknowledged: open.filter((r) => !r.acknowledgedAt).length, closed: closed.length,
    avgDaysToClose: days.length ? Math.round((days.reduce((s, d) => s + d, 0) / days.length) * 10) / 10 : null,
    upheldPercent: decided.length ? Math.round((upheld / decided.length) * 100) : null, escalated: rows.filter((r) => r.boardEscalatedAt).length,
  };
}

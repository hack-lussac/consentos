/** Who accepted a risk, when and why. Pure rules, so they can be tested without a database. */
export type RiskStatus = "OPEN" | "IN_TREATMENT" | "ACCEPTED" | "CLOSED";

export interface Acceptance { acceptedBy: string | null; acceptedAt: Date | null; note: string | null }

/** An accepted risk needs a reason in the person's own words. */
export function acceptanceProblem(status: RiskStatus, note: string | null | undefined): string | null {
  if (status !== "ACCEPTED") return null;
  return (note ?? "").trim().length >= 10 ? null : "Say why this risk is accepted (at least 10 characters).";
}

/**
 * The acceptance record after a save. A new acceptance, or a changed reason, is signed off by the person saving now.
 * Leaving the accepted state clears it (the history keeps what happened).
 */
export function nextAcceptance(
  previous: { status: RiskStatus; acceptedBy: string | null; acceptedAt: Date | null; note: string | null } | null,
  input: { status: RiskStatus; note: string | null | undefined },
  userId: string,
  now: Date,
): Acceptance {
  if (input.status !== "ACCEPTED") return { acceptedBy: null, acceptedAt: null, note: null };
  const note = (input.note ?? "").trim().slice(0, 2000);
  const unchanged = previous?.status === "ACCEPTED" && previous.acceptedBy && previous.acceptedAt && (previous.note ?? "") === note;
  if (unchanged) return { acceptedBy: previous.acceptedBy, acceptedAt: previous.acceptedAt, note };
  return { acceptedBy: userId, acceptedAt: now, note };
}

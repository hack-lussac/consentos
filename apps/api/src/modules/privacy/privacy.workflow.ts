export const PRIVACY_REQUEST_TRANSITIONS: Readonly<Record<string, readonly string[]>> = {
  SUBMITTED: ["IDENTITY_VERIFICATION", "UNDER_REVIEW", "CANCELLED"],
  IDENTITY_VERIFICATION: ["UNDER_REVIEW", "AWAITING_INFORMATION", "REJECTED", "CANCELLED"],
  UNDER_REVIEW: ["IN_PROGRESS", "AWAITING_INFORMATION", "APPROVAL_PENDING", "REJECTED", "CANCELLED"],
  IN_PROGRESS: ["AWAITING_INFORMATION", "APPROVAL_PENDING", "COMPLETED", "REJECTED", "CANCELLED"],
  AWAITING_INFORMATION: ["IDENTITY_VERIFICATION", "UNDER_REVIEW", "IN_PROGRESS", "CANCELLED"],
  APPROVAL_PENDING: ["IN_PROGRESS", "COMPLETED", "REJECTED"],
  COMPLETED: [], REJECTED: [], CANCELLED: [],
};
export function canTransitionPrivacyRequest(from: string, to: string): boolean {
  return from === to || Boolean(PRIVACY_REQUEST_TRANSITIONS[from]?.includes(to));
}

export function canProceedAfterIdentityVerification(
  verificationRequired: boolean,
  hasVerifiedDecision: boolean,
): boolean {
  return !verificationRequired || hasVerifiedDecision;
}


export interface LatestIdentityVerificationAttempt {
  decision: string | null;
  expiresAt: Date | string | null;
}

/** Only the latest attempt can authorize privacy-request processing. */
export function isLatestIdentityVerificationValid(
  attempt: LatestIdentityVerificationAttempt | null,
  now: Date = new Date(),
): boolean {
  if (!attempt || attempt.decision !== "VERIFIED") return false;
  if (attempt.expiresAt === null) return true;

  const expiresAt = attempt.expiresAt instanceof Date
    ? attempt.expiresAt
    : new Date(attempt.expiresAt);

  return Number.isFinite(expiresAt.getTime()) &&
    expiresAt.getTime() > now.getTime();
}

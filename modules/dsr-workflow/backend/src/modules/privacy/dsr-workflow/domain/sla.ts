import { DayType, Errors, SlaStatus } from './types.js';

const DAY_MS = 86_400_000;

export interface SlaPolicyRules {
  responseDays: number;
  dayType: DayType;
  atRiskThresholdPct: number;
  allowClockPause: boolean;
  maxExtensions: number;
  maxExtensionDays: number;
  reminderOffsetDays: number[];
  holidays: string[]; // YYYY-MM-DD (UTC calendar dates)
  weekendDays?: number[]; // 0=Sun … 6=Sat, default [0, 6]
}

const toIsoDate = (d: Date) => d.toISOString().slice(0, 10);
const startOfUtcDay = (d: Date) =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
const endOfUtcDay = (d: Date) => new Date(startOfUtcDay(d).getTime() + DAY_MS - 1);

function isCountedDay(day: Date, rules: Pick<SlaPolicyRules, 'dayType' | 'holidays' | 'weekendDays'>) {
  if (rules.dayType === 'CALENDAR') return true;
  const weekend = rules.weekendDays ?? [0, 6];
  if (weekend.includes(day.getUTCDay())) return false;
  return !rules.holidays.includes(toIsoDate(day));
}

/**
 * Adds `days` counted days to `from`. Counting starts the day after `from`
 * and the deadline is the END of the final counted day (UTC).
 * Day-counting conventions are policy-driven; no single legal rule is assumed.
 */
export function addCountedDays(
  from: Date,
  days: number,
  rules: Pick<SlaPolicyRules, 'dayType' | 'holidays' | 'weekendDays'>,
): Date {
  if (!Number.isInteger(days) || days < 0) throw Errors.validation('days must be a non-negative integer');
  if (days === 0) return endOfUtcDay(from);
  let cursor = startOfUtcDay(from);
  let counted = 0;
  let guard = 0;
  while (counted < days) {
    cursor = new Date(cursor.getTime() + DAY_MS);
    if (isCountedDay(cursor, rules)) counted++;
    if (++guard > 3660) throw Errors.validation('SLA calculation exceeded 10 years; check holiday config');
  }
  return endOfUtcDay(cursor);
}

export function calculateDueDate(startedAt: Date, rules: SlaPolicyRules): Date {
  return addCountedDays(startedAt, rules.responseDays, rules);
}

export interface SlaClock {
  slaStartedAt: Date;
  dueAt: Date;
  pausedAt: Date | null;
  completedAt: Date | null;
}

export interface SlaEvaluation {
  status: SlaStatus;
  remainingMs: number;
  elapsedPct: number;
  overdueMs: number;
}

export function evaluateSla(clock: SlaClock, atRiskThresholdPct: number, now: Date): SlaEvaluation {
  const total = Math.max(1, clock.dueAt.getTime() - clock.slaStartedAt.getTime());
  const ref = clock.completedAt ?? clock.pausedAt ?? now;
  const elapsed = ref.getTime() - clock.slaStartedAt.getTime();
  const elapsedPct = Math.max(0, Math.round((elapsed / total) * 100));
  const remainingMs = clock.dueAt.getTime() - ref.getTime();
  const overdueMs = Math.max(0, -remainingMs);

  let status: SlaStatus;
  if (clock.completedAt) status = clock.completedAt <= clock.dueAt ? 'MET' : 'BREACHED';
  else if (clock.pausedAt) status = 'PAUSED';
  else if (now > clock.dueAt) status = 'OVERDUE';
  else if (elapsedPct >= atRiskThresholdPct) status = 'AT_RISK';
  else status = 'ON_TRACK';

  return { status, remainingMs, elapsedPct, overdueMs };
}

/** Shifts the deadline by the paused duration when the clock resumes. */
export function resumeClock(
  clock: { dueAt: Date; pausedAt: Date | null; pausedTotalSeconds: number },
  resumedAt: Date,
): { dueAt: Date; pausedTotalSeconds: number } {
  if (!clock.pausedAt) throw Errors.conflict('SLA clock is not paused');
  const pausedMs = Math.max(0, resumedAt.getTime() - clock.pausedAt.getTime());
  return {
    dueAt: new Date(clock.dueAt.getTime() + pausedMs),
    pausedTotalSeconds: clock.pausedTotalSeconds + Math.round(pausedMs / 1000),
  };
}

export function validateExtensionRequest(
  rules: Pick<SlaPolicyRules, 'maxExtensions' | 'maxExtensionDays'>,
  approvedExtensionDays: number[],
  pendingCount: number,
  requestedDays: number,
): void {
  if (rules.maxExtensions === 0 || rules.maxExtensionDays === 0)
    throw Errors.validation('The SLA policy for this request does not allow extensions');
  if (pendingCount > 0) throw Errors.conflict('An extension request is already pending');
  if (approvedExtensionDays.length >= rules.maxExtensions)
    throw Errors.validation(`Maximum of ${rules.maxExtensions} extension(s) already used`);
  const used = approvedExtensionDays.reduce((a, b) => a + b, 0);
  if (!Number.isInteger(requestedDays) || requestedDays <= 0)
    throw Errors.validation('Extension days must be a positive integer');
  if (used + requestedDays > rules.maxExtensionDays)
    throw Errors.validation(
      `Extension exceeds policy limit: ${used} of ${rules.maxExtensionDays} days already used`,
    );
}

/** Future reminder times, e.g. offsets [7,3,1] → 7, 3 and 1 days before due. */
export function computeReminderTimes(dueAt: Date, offsetDays: number[], now: Date): Date[] {
  return [...new Set(offsetDays)]
    .filter((d) => Number.isInteger(d) && d > 0)
    .map((d) => new Date(dueAt.getTime() - d * DAY_MS))
    .filter((t) => t > now)
    .sort((a, b) => a.getTime() - b.getTime());
}

/** 0 = none, 1 = at risk, 2 = overdue, 3 = overdue by more than 7 days. */
export function escalationLevelFor(evaluation: SlaEvaluation): number {
  if (evaluation.status === 'OVERDUE') return evaluation.overdueMs > 7 * DAY_MS ? 3 : 2;
  if (evaluation.status === 'AT_RISK') return 1;
  return 0;
}

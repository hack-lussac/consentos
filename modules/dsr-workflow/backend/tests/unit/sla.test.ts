import { describe, expect, it } from 'vitest';
import { addCountedDays, calculateDueDate, computeReminderTimes, escalationLevelFor, evaluateSla, resumeClock, SlaPolicyRules, validateExtensionRequest } from '../../src/modules/privacy/dsr-workflow/domain/sla';

const base: SlaPolicyRules = {
  responseDays: 30, dayType: 'CALENDAR', atRiskThresholdPct: 80, allowClockPause: true,
  maxExtensions: 1, maxExtensionDays: 60, reminderOffsetDays: [7, 3, 1], holidays: [],
};
const d = (s: string) => new Date(s);

describe('due date calculation', () => {
  it('counts calendar days from the day after receipt, deadline at end of day UTC', () => {
    expect(calculateDueDate(d('2026-01-01T10:00:00Z'), base).toISOString()).toBe('2026-01-31T23:59:59.999Z');
  });
  it('supports different policies — no universal deadline', () => {
    expect(calculateDueDate(d('2026-01-01T10:00:00Z'), { ...base, responseDays: 45 }).toISOString().slice(0, 10)).toBe('2026-02-15');
    expect(calculateDueDate(d('2026-01-01T10:00:00Z'), { ...base, responseDays: 7 }).toISOString().slice(0, 10)).toBe('2026-01-08');
  });
  it('skips weekends for business days', () => {
    // Fri 2026-01-02 + 3 business days → Mon 5, Tue 6, Wed 7
    expect(addCountedDays(d('2026-01-02T09:00:00Z'), 3, { dayType: 'BUSINESS', holidays: [] }).toISOString().slice(0, 10)).toBe('2026-01-07');
  });
  it('skips configured holidays', () => {
    expect(addCountedDays(d('2026-01-02T09:00:00Z'), 3, { dayType: 'BUSINESS', holidays: ['2026-01-06'] }).toISOString().slice(0, 10)).toBe('2026-01-08');
  });
  it('rejects negative day counts', () => {
    expect(() => addCountedDays(d('2026-01-01'), -1, base)).toThrow();
  });
});

describe('SLA status & overdue identification', () => {
  const clock = { slaStartedAt: d('2026-01-01T00:00:00Z'), dueAt: d('2026-01-11T00:00:00Z'), pausedAt: null, completedAt: null };
  it('ON_TRACK early', () => expect(evaluateSla(clock, 80, d('2026-01-03T00:00:00Z')).status).toBe('ON_TRACK'));
  it('AT_RISK past threshold', () => expect(evaluateSla(clock, 80, d('2026-01-09T12:00:00Z')).status).toBe('AT_RISK'));
  it('OVERDUE after due date', () => {
    const e = evaluateSla(clock, 80, d('2026-01-12T00:00:00Z'));
    expect(e.status).toBe('OVERDUE');
    expect(e.overdueMs).toBe(86_400_000);
  });
  it('PAUSED when clock paused', () => expect(evaluateSla({ ...clock, pausedAt: d('2026-01-05') }, 80, d('2026-02-01')).status).toBe('PAUSED'));
  it('MET / BREACHED when completed', () => {
    expect(evaluateSla({ ...clock, completedAt: d('2026-01-10') }, 80, d('2026-03-01')).status).toBe('MET');
    expect(evaluateSla({ ...clock, completedAt: d('2026-01-12') }, 80, d('2026-03-01')).status).toBe('BREACHED');
  });
  it('escalation levels', () => {
    expect(escalationLevelFor(evaluateSla(clock, 80, d('2026-01-09T12:00:00Z')))).toBe(1);
    expect(escalationLevelFor(evaluateSla(clock, 80, d('2026-01-12T00:00:00Z')))).toBe(2);
    expect(escalationLevelFor(evaluateSla(clock, 80, d('2026-01-20T00:00:00Z')))).toBe(3);
  });
});

describe('pause/resume', () => {
  it('extends due date by paused duration', () => {
    const r = resumeClock({ dueAt: d('2026-01-11T00:00:00Z'), pausedAt: d('2026-01-05T00:00:00Z'), pausedTotalSeconds: 0 }, d('2026-01-07T00:00:00Z'));
    expect(r.dueAt.toISOString()).toBe('2026-01-13T00:00:00.000Z');
    expect(r.pausedTotalSeconds).toBe(172800);
  });
  it('throws if not paused', () => expect(() => resumeClock({ dueAt: d('2026-01-11'), pausedAt: null, pausedTotalSeconds: 0 }, d('2026-01-07'))).toThrow());
});

describe('extensions', () => {
  it('allows within limits', () => expect(() => validateExtensionRequest(base, [], 0, 30)).not.toThrow());
  it('blocks when policy disallows', () => expect(() => validateExtensionRequest({ maxExtensions: 0, maxExtensionDays: 0 }, [], 0, 5)).toThrow(/does not allow/));
  it('blocks exceeding count', () => expect(() => validateExtensionRequest(base, [10], 0, 5)).toThrow(/Maximum/));
  it('blocks exceeding days', () => expect(() => validateExtensionRequest({ ...base, maxExtensions: 3 }, [50], 0, 20)).toThrow(/limit/));
  it('blocks while one is pending', () => expect(() => validateExtensionRequest(base, [], 1, 5)).toThrow(/pending/));
});

describe('reminders', () => {
  it('schedules only future reminders, sorted', () => {
    const t = computeReminderTimes(d('2026-01-31T00:00:00Z'), [1, 7, 3, 3], d('2026-01-26T00:00:00Z'));
    expect(t.map((x) => x.toISOString().slice(0, 10))).toEqual(['2026-01-28', '2026-01-30']);
  });
});

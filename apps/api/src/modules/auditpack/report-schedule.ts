/** The rules behind scheduled reports. Pure, so they are easy to test. */
export const FREQUENCIES = ["WEEKLY", "MONTHLY", "QUARTERLY"] as const;
export type Frequency = (typeof FREQUENCIES)[number];
export const PERIODS = ["3m", "6m", "12m"] as const;
export type ReportPeriod = (typeof PERIODS)[number];
/** Reports go out at 04:00 UTC, which is 09:30 in India. */
export const SEND_HOUR_UTC = 4;
export const KEEP_PDFS = 12;
export const MAX_EXTRA_EMAILS = 5;
export const MAX_USERS = 25;

export interface ScheduleInput { name: string; frequency: Frequency; runDay: number; period: ReportPeriod; recipientUsers: string[]; extraEmails: string[]; enabled: boolean }

const EMAIL = /^[^\s@<>()[\]\\,;:"]{1,64}@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,24}$/i;
export const isEmail = (s: string) => s.length <= 254 && EMAIL.test(s);

/** Why a schedule cannot be saved, in plain words, or null. */
export function scheduleProblem(i: ScheduleInput): string | null {
  if (i.name.trim().length < 2) return "Give the schedule a name.";
  if (i.frequency === "WEEKLY" && !(Number.isInteger(i.runDay) && i.runDay >= 0 && i.runDay <= 6)) return "Pick a day of the week.";
  if (i.frequency !== "WEEKLY" && !(Number.isInteger(i.runDay) && i.runDay >= 1 && i.runDay <= 28)) return "Pick a day of the month between 1 and 28.";
  if (!i.recipientUsers.length && !i.extraEmails.length) return "Choose at least one person to send it to.";
  if (i.recipientUsers.length > MAX_USERS) return `Choose at most ${MAX_USERS} people.`;
  if (i.extraEmails.length > MAX_EXTRA_EMAILS) return `Add at most ${MAX_EXTRA_EMAILS} outside email addresses.`;
  const bad = i.extraEmails.find((e) => !isEmail(e));
  if (bad) return `"${bad.slice(0, 60)}" is not a valid email address.`;
  return null;
}

/** Splits pasted addresses on commas, spaces and new lines, lower-cased, without repeats. */
export const parseEmails = (text: string): string[] => [...new Set(text.split(/[\s,;]+/).map((s) => s.trim().toLowerCase()).filter(Boolean))];

/**
 * The next time a schedule is due after `after`. Weekly: that day of the week (0 = Sunday). Monthly: that day of the month (1 to 28, so every
 * month has it). Quarterly: that day in January, April, July and October.
 */
export function nextRunAt(frequency: Frequency, runDay: number, after: Date): Date {
  const at = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d, SEND_HOUR_UTC, 0, 0));
  const y = after.getUTCFullYear(), m = after.getUTCMonth(), d = after.getUTCDate();
  if (frequency === "WEEKLY") {
    for (let add = 0; add <= 7; add++) { const c = at(y, m, d + add); if (c.getUTCDay() === runDay && c.getTime() > after.getTime()) return c; }
  }
  const months = frequency === "MONTHLY" ? [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] : [0, 3, 6, 9];
  for (let k = 0; k < 30; k++) {
    const idx = m + k;
    const mm = ((idx % 12) + 12) % 12, yy = y + Math.floor(idx / 12);
    if (!months.includes(mm)) continue;
    const c = at(yy, mm, runDay);
    if (c.getTime() > after.getTime()) return c;
  }
  return at(y + 1, 0, 1);
}

export function runStatus(sent: number, failed: number): "OK" | "PARTIAL" | "FAILED" {
  if (sent > 0 && failed === 0) return "OK";
  return sent > 0 ? "PARTIAL" : "FAILED";
}

export const fileNameFor = (org: string, when: Date) => `board-pack-${org.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "organization"}-${when.toISOString().slice(0, 10)}.pdf`;

export const FREQUENCY_LABEL: Record<Frequency, string> = { WEEKLY: "Every week", MONTHLY: "Every month", QUARTERLY: "Every quarter (Jan, Apr, Jul, Oct)" };
export function describe(frequency: Frequency, runDay: number): string {
  const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  return frequency === "WEEKLY" ? `Every ${days[runDay] ?? "week"}` : frequency === "MONTHLY" ? `On day ${runDay} of every month` : `On day ${runDay} of January, April, July and October`;
}

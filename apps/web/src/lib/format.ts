/**
 * One way to show dates everywhere in the app: "9 Dec 2026", and "9 Dec 2026, 10:12 am" with a time.
 * The day-month-year order with a short month name can't be misread in India or abroad.
 */
const DATE: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" };
const TIME: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit" };

const asDate = (v: string | number | Date | null | undefined): Date | null => {
  if (v === null || v === undefined || v === "") return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** "9 Dec 2026" (empty text for a missing or invalid date). */
export function fmtDate(v: string | number | Date | null | undefined, opts: { utc?: boolean } = {}): string {
  const d = asDate(v);
  return d ? d.toLocaleDateString("en-IN", { ...DATE, ...(opts.utc ? { timeZone: "UTC" } : {}) }) : "";
}

/** "9 Dec 2026, 10:12 am" */
export function fmtDateTime(v: string | number | Date | null | undefined): string {
  const d = asDate(v);
  return d ? `${d.toLocaleDateString("en-IN", DATE)}, ${d.toLocaleTimeString("en-IN", TIME)}` : "";
}

/** "10:12 am" */
export function fmtTime(v: string | number | Date | null | undefined): string {
  const d = asDate(v);
  return d ? d.toLocaleTimeString("en-IN", TIME) : "";
}

/**
 * Cookie lifetimes come from websites in many shapes ("Session", "1 year", or an HTTP date such as
 * "Sun, 06 Dec 2026 07:00:00 GMT"). Dates are shown like every other date; anything else as it is.
 */
export function durationText(v: string | null | undefined): string {
  if (!v) return "";
  if (/\d{4}/.test(v) && /(GMT|UTC|Z$|\d{4}-\d{2}-\d{2})/.test(v)) {
    const d = asDate(v);
    if (d) return `Until ${fmtDate(d)}`;
  }
  return v;
}

/** Percentages from a handful of visitors mislead; below this many, say so instead. */
export const MIN_SAMPLE = 20;

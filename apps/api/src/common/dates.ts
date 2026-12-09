/** "9 Dec 2026": the one date style for text people read (emails, notices, to-dos), in UTC so servers agree. */
export function humanDate(d: Date | string | number): string {
  const v = d instanceof Date ? d : new Date(d);
  return Number.isNaN(v.getTime()) ? "" : v.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

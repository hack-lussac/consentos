import { BadRequestError } from "../../common/errors.js";

export const MAX_ALERT_EMAILS = 5;
const SHAPE = /^[^\s@<>(),;:"\\]+@[^\s@<>(),;:"\\]+\.[^\s@<>(),;:"\\]{2,}$/;

/** Cleans the list a person typed: trims, lower-cases, drops repeats and blanks, and refuses anything that is not a plain address. */
export function cleanAlertEmails(input: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of input) {
    const e = raw.trim().toLowerCase();
    if (!e) continue;
    if (e.length > 254 || !SHAPE.test(e)) throw new BadRequestError(`"${raw.trim().slice(0, 60).replace(/[\r\n\0]/g, " ")}" is not a valid email address.`);
    if (!out.includes(e)) out.push(e);
  }
  if (out.length > MAX_ALERT_EMAILS) throw new BadRequestError(`You can add up to ${MAX_ALERT_EMAILS} alert emails.`);
  return out;
}

/** People first, then the extra alert addresses that are not already in the list. */
export function withAlertEmails<T extends { email: string; name: string }>(people: readonly T[], extras: readonly string[]): { email: string; name: string }[] {
  const seen = new Set(people.map((p) => p.email.toLowerCase()));
  const more = extras.filter((e) => !seen.has(e.toLowerCase())).map((email) => ({ email, name: "" }));
  return [...people, ...more];
}

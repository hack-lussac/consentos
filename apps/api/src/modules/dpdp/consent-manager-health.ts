/** Plain-language state of one Consent Manager connection. Pure, so it is easy to test. */
export interface HealthInput {
  status: "ACTIVE" | "PAUSED"; receivedCount: number; createdAt: Date; lastEventAt: Date | null; purposeMapSize: number; hasCallback: boolean;
  rejected7: number; lastRejectedError: string | null; failedOut: number; lastFailedError: string | null; pendingOut: number;
}
export interface Health { state: "OK" | "ATTENTION" | "PAUSED" | "NEW"; problems: string[]; notes: string[] }

export function cmHealth(i: HealthInput, now = new Date()): Health {
  const problems: string[] = []; const notes: string[] = [];
  if (i.status === "PAUSED") return { state: "PAUSED", problems: ["This connection is paused. Events from the Consent Manager are refused until you resume it."], notes };
  if (i.rejected7 > 0) problems.push(`${i.rejected7} event${i.rejected7 === 1 ? " was" : "s were"} rejected in the last 7 days.${i.lastRejectedError ? ` Latest reason: ${i.lastRejectedError}` : ""}`);
  if (i.failedOut > 0) problems.push(`${i.failedOut} message${i.failedOut === 1 ? "" : "s"} to the callback address failed for good.${i.lastFailedError ? ` Latest reason: ${i.lastFailedError}` : ""}`);
  if (i.pendingOut > 0) notes.push(`${i.pendingOut} message${i.pendingOut === 1 ? " is" : "s are"} waiting to be delivered or retried.`);
  if (i.purposeMapSize === 0) notes.push("No purpose mapping. The Consent Manager's purpose ids must then be exactly your purpose keys.");
  if (!i.hasCallback) notes.push("No callback address. People's changes made on your site are not sent to the Consent Manager.");
  if (i.receivedCount === 0) {
    notes.push(now.getTime() - i.createdAt.getTime() > 86_400_000 ? "No event has arrived yet. Send a test from the Consent Manager, or check the signature steps in the guide." : "No event has arrived yet.");
    return { state: problems.length ? "ATTENTION" : "NEW", problems, notes };
  }
  if (i.lastEventAt && now.getTime() - i.lastEventAt.getTime() > 30 * 86_400_000) notes.push("No event for over 30 days.");
  return { state: problems.length ? "ATTENTION" : "OK", problems, notes };
}

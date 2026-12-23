/** The small decisions behind scheduled backups. Pure, so they are easy to test. */
export const HOUR = 3_600_000;
export const BACKUP_PREFIX = "antimora-";

export interface BackupSettings { enabled: boolean; dir: string; keep: number; hourUtc: number; restoreTest: boolean; s3: S3Target | null }
export interface S3Target { bucket: string; prefix: string; endpoint: string | null; region: string; accessKeyId: string; secretAccessKey: string }

const num = (v: string | undefined, d: number, lo: number, hi: number) => { const n = Number(v); return Number.isFinite(n) && v !== undefined && v !== "" ? Math.min(Math.max(Math.round(n), lo), hi) : d; };

/** Reads the settings from environment variables. Backups stay off unless BACKUP_ENABLED=1. */
export function settingsFrom(env: Record<string, string | undefined>): BackupSettings {
  const bucket = (env.BACKUP_S3_BUCKET ?? "").trim();
  const s3 = bucket && env.BACKUP_S3_ACCESS_KEY_ID && env.BACKUP_S3_SECRET_ACCESS_KEY ? {
    bucket, prefix: (env.BACKUP_S3_PREFIX ?? "antimora-backups").replace(/^\/+|\/+$/g, ""), endpoint: (env.BACKUP_S3_ENDPOINT ?? "").trim() || null,
    region: (env.BACKUP_S3_REGION ?? "auto").trim() || "auto", accessKeyId: env.BACKUP_S3_ACCESS_KEY_ID, secretAccessKey: env.BACKUP_S3_SECRET_ACCESS_KEY,
  } : null;
  return { enabled: env.BACKUP_ENABLED === "1", dir: (env.BACKUP_DIR ?? "").trim() || "backups", keep: num(env.BACKUP_KEEP, 14, 1, 365), hourUtc: num(env.BACKUP_HOUR_UTC, 21, 0, 23), restoreTest: env.BACKUP_RESTORE_TEST !== "0", s3 };
}

/** A backup is due once the scheduled hour (UTC) has come and there is none from the last 20 hours. */
export function backupDue(lastOkAt: Date | null, now: Date, hourUtc: number): boolean {
  if (lastOkAt && now.getTime() - lastOkAt.getTime() < 20 * HOUR) return false;
  return !lastOkAt || now.getUTCHours() >= hourUtc || now.getTime() - lastOkAt.getTime() > 30 * HOUR;
}

export const backupFileName = (now: Date) => `${BACKUP_PREFIX}${now.toISOString().replace(/[-:]/g, "").replace(/\..*$/, "").replace("T", "-")}.dump`;

/** The backups to delete so that only the newest `keep` stay. File names sort by time. */
export function toPrune(names: string[], keep: number): string[] {
  return names.filter((n) => n.startsWith(BACKUP_PREFIX) && n.endsWith(".dump")).sort().reverse().slice(keep);
}

export interface Count { table: string; n: number }
/** Compares row counts of the live database with a restored copy. A table may only have grown in the live database since the backup. */
export function compareCounts(live: Count[], restored: Count[]): { ok: boolean; problems: string[] } {
  const r = new Map(restored.map((c) => [c.table, c.n]));
  const problems: string[] = [];
  for (const c of live) {
    const got = r.get(c.table);
    if (got === undefined) problems.push(`${c.table}: missing in the restored copy`);
    else if (got > c.n) problems.push(`${c.table}: the restored copy has more rows (${got}) than the live database (${c.n})`);
    else if (c.n - got > Math.max(50, Math.ceil(c.n * 0.05))) problems.push(`${c.table}: the restored copy has ${got} rows, the live database has ${c.n}`);
  }
  return { ok: problems.length === 0, problems };
}

/** The plain-language state shown in the health list. */
export function backupHealth(i: { enabled: boolean; now: Date; lastOkAt: Date | null; lastAt: Date | null; lastOk: boolean | null; detail: string }): { level: "OK" | "WARN" | "PROBLEM"; text: string } {
  if (!i.enabled) return { level: "WARN", text: "Scheduled backups are off. Set BACKUP_ENABLED=1 on the worker (it needs pg_dump) so a backup is made every night. See deploy/BACKUPS.md." };
  if (!i.lastOkAt) return { level: i.lastAt ? "PROBLEM" : "WARN", text: i.lastAt ? `The last backup failed: ${i.detail}` : "Backups are on but none has run yet. The first one runs at the scheduled hour." };
  const hours = Math.round((i.now.getTime() - i.lastOkAt.getTime()) / HOUR);
  if (hours > 36) return { level: "PROBLEM", text: `The last good backup was ${hours} hours ago.${i.lastOk === false ? ` The latest attempt failed: ${i.detail}` : ""}` };
  if (i.lastOk === false) return { level: "WARN", text: `The latest attempt failed (${i.detail}). The last good backup was ${hours <= 1 ? "less than an hour" : `${hours} hours`} ago.` };
  return { level: "OK", text: `Last good backup ${hours <= 1 ? "less than an hour" : `${hours} hours`} ago. ${i.detail}` };
}

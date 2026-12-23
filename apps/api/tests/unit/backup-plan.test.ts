import { describe, expect, it } from "vitest";
import { backupDue, backupFileName, backupHealth, compareCounts, settingsFrom, toPrune } from "../../src/modules/backups/backup-plan.js";
import { healthOf } from "../../src/modules/automation/automation.service.js";

const at = (s: string) => new Date(s);
describe("backup settings", () => {
  it("is off by default and clamps numbers", () => {
    expect(settingsFrom({}).enabled).toBe(false);
    const s = settingsFrom({ BACKUP_ENABLED: "1", BACKUP_KEEP: "9999", BACKUP_HOUR_UTC: "x" });
    expect(s).toMatchObject({ enabled: true, keep: 365, hourUtc: 21, restoreTest: true, dir: "backups", s3: null });
  });
  it("needs a bucket and both keys for storage", () => {
    expect(settingsFrom({ BACKUP_S3_BUCKET: "b" }).s3).toBeNull();
    const s = settingsFrom({ BACKUP_S3_BUCKET: "b", BACKUP_S3_ACCESS_KEY_ID: "id", BACKUP_S3_SECRET_ACCESS_KEY: "k", BACKUP_S3_PREFIX: "/x/" }).s3;
    expect(s).toMatchObject({ bucket: "b", prefix: "x", region: "auto", endpoint: null });
  });
  it("can switch the restore test off", () => expect(settingsFrom({ BACKUP_RESTORE_TEST: "0" }).restoreTest).toBe(false));
});
describe("backupDue", () => {
  it("runs at the hour when none exists", () => {
    expect(backupDue(null, at("2026-12-23T05:00:00Z"), 21)).toBe(true);
  });
  it("waits for the hour after a recent backup", () => {
    expect(backupDue(at("2026-12-22T21:10:00Z"), at("2026-12-23T10:00:00Z"), 21)).toBe(false);
    expect(backupDue(at("2026-12-22T21:10:00Z"), at("2026-12-23T21:05:00Z"), 21)).toBe(true);
  });
  it("catches up when more than 30 hours passed", () => {
    expect(backupDue(at("2026-12-21T21:10:00Z"), at("2026-12-23T08:00:00Z"), 21)).toBe(true);
  });
});
describe("file names and pruning", () => {
  it("names files by UTC time so they sort", () => expect(backupFileName(at("2026-12-23T21:05:09.123Z"))).toBe("antimora-20261223-210509.dump"));
  it("keeps only the newest and ignores other files", () => {
    const names = ["antimora-20261201-000000.dump", "antimora-20261203-000000.dump", "antimora-20261202-000000.dump", "notes.txt", "antimora-20261203-000000.dump.sha256"];
    expect(toPrune(names, 2)).toEqual(["antimora-20261201-000000.dump"]);
    expect(toPrune(names, 5)).toEqual([]);
  });
});
describe("compareCounts", () => {
  it("passes when the copy is a little behind", () => expect(compareCounts([{ table: "users", n: 100 }], [{ table: "users", n: 98 }]).ok).toBe(true));
  it("fails on a missing table, extra rows or a big gap", () => {
    expect(compareCounts([{ table: "users", n: 3 }], []).problems[0]).toContain("missing");
    expect(compareCounts([{ table: "users", n: 3 }], [{ table: "users", n: 9 }]).ok).toBe(false);
    expect(compareCounts([{ table: "users", n: 5000 }], [{ table: "users", n: 100 }]).ok).toBe(false);
  });
  it("catches an empty restore of a small table", () => expect(compareCounts([{ table: "users", n: 100 }], [{ table: "users", n: 0 }]).ok).toBe(false));
});
describe("backupHealth", () => {
  const now = at("2026-12-23T12:00:00Z");
  const base = { enabled: true, now, lastOkAt: null, lastAt: null, lastOk: null, detail: "" } as const;
  it("warns when off or not yet run", () => {
    expect(backupHealth({ ...base, enabled: false }).level).toBe("WARN");
    expect(backupHealth(base).level).toBe("WARN");
  });
  it("is a problem when the first attempt failed or the last good one is old", () => {
    expect(backupHealth({ ...base, lastAt: now, lastOk: false, detail: "pg_dump is not installed" })).toMatchObject({ level: "PROBLEM" });
    expect(backupHealth({ ...base, lastOkAt: at("2026-12-21T12:00:00Z"), lastAt: now, lastOk: true, detail: "x" }).level).toBe("PROBLEM");
  });
  it("is ok after a recent good backup and warns after one failure", () => {
    expect(backupHealth({ ...base, lastOkAt: at("2026-12-23T00:00:00Z"), lastAt: at("2026-12-23T00:00:00Z"), lastOk: true, detail: "9 tables" }).level).toBe("OK");
    expect(backupHealth({ ...base, lastOkAt: at("2026-12-22T21:00:00Z"), lastAt: now, lastOk: false, detail: "bucket" }).level).toBe("WARN");
  });
  it("shows up in the system health list only when given", () => {
    const i = { now, dbOk: true, workerAt: now, emailTransport: "resend", publicWebUrl: "https://a.example", publicApiUrl: "https://b.example", scan: { stuck: 0, failing: 0 } };
    expect(healthOf(i).some((c) => c.key === "backup")).toBe(false);
    expect(healthOf({ ...i, backup: { ...base, enabled: false } }).find((c) => c.key === "backup")?.label).toBe("Backups");
  });
});

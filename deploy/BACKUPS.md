# Scheduled backups

ANTIMORA can make a backup of its database every night, check that the backup really restores, and copy it to storage you own.
It runs inside the existing background worker. Nothing new to deploy.

## Turn it on

Set these on the service that runs the worker (on Render, the same web service):

| Setting | What it does |
| --- | --- |
| `BACKUP_ENABLED=1` | Switches nightly backups on. Off by default. |
| `DATABASE_MIGRATION_URL` | Already set for deploys. The backup uses it because it needs to read every table. |
| `BACKUP_HOUR_UTC` | Hour (0-23, UTC) when the backup runs. Default 21, which is 02:30 in India. |
| `BACKUP_KEEP` | How many backups to keep on the server. Default 14. |
| `BACKUP_DIR` | Folder for the files. Default `backups`. |
| `BACKUP_RESTORE_TEST=0` | Skips the restore check (on by default). |

## Where the backups go (read this)

Render's free plan has no permanent disk. A file written there disappears on the next deploy or restart. So **set a storage bucket**,
or the backup only proves that backing up works and is not a real safety net. Any S3-compatible storage works (Cloudflare R2,
Backblaze B2, AWS S3, MinIO):

| Setting | Example |
| --- | --- |
| `BACKUP_S3_BUCKET` | `my-antimora-backups` |
| `BACKUP_S3_ENDPOINT` | `https://<account>.r2.cloudflarestorage.com` (leave empty for AWS S3) |
| `BACKUP_S3_REGION` | `auto` for R2, `ap-south-1` for AWS Mumbai |
| `BACKUP_S3_ACCESS_KEY_ID` and `BACKUP_S3_SECRET_ACCESS_KEY` | A key that can only write to that bucket |
| `BACKUP_S3_PREFIX` | Folder inside the bucket. Default `antimora-backups`. |

ANTIMORA only adds files to the bucket. It does not delete old ones there, so set a lifecycle rule on the bucket (for example
delete after 30 days). The backup contains personal data: keep the bucket private and the key narrow.

## The restore check

After each backup the worker restores it into a temporary database on the same server, compares row counts with the live
database, and drops the temporary database. If your database user cannot create databases, the check is skipped and the
Backups line says so. Do a full restore into a fresh database now and then with `scripts/restore.sh`.

## Where you see it

Organization > Automation > System health has a **Backups** line:

- OK: last good backup under 36 hours ago.
- Warning: backups off, none yet, or the latest attempt failed but the previous one is recent.
- Problem: no good backup for over 36 hours, or the first attempt failed. A problem is emailed to `ALERT_EMAIL` (once a day).

## Requirements

`pg_dump` and `pg_restore` must be installed where the worker runs. The Render image in this repository installs version 17.
If you build your own image, install `postgresql-client` there.

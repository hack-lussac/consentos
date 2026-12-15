# Backups and restore

Your customers' consent records are your evidence. Back them up, and prove at least once that a backup can be restored.

## Take a backup

```
cd /home/kali/Downloads/ConsentOS
bash scripts/backup.sh
```

- It uses `DATABASE_MIGRATION_URL` from `.env`. For your online database, put that database's address in the environment for the run:
  `DATABASE_MIGRATION_URL='postgres://…' bash scripts/backup.sh` (the external address from Render's database page).
- It writes `backups/antimora-<date>.dump` plus a checksum and a count of the main tables, opens the file to check it isn't empty, and keeps the newest 14.
- The first time, the database needs migration `202612290001_backup_read` (the update installs it). It only lets the owner role read tables; the app role is untouched.
- The file contains personal data. Keep it on an encrypted disk or a private bucket. The `backups/` folder is never committed to git.
- Run it daily with cron: `0 2 * * * cd /home/kali/Downloads/ConsentOS && bash scripts/backup.sh >> logs/backup.log 2>&1`

## Prove a restore works (do this once, then every few months)

1. Make a new, empty database on a server that has the two roles (`consentos_owner`, `consentos_app`).
2. `TARGET_DATABASE_URL='postgres://owner:…@host/newdb' bash scripts/restore.sh backups/antimora-<date>.dump`
3. The script checks the checksum, refuses a database that already has ANTIMORA tables (or the live one), restores, then prints the row counts next to the counts at backup time.
4. To go live on the restored copy, point `DATABASE_URL` and `DATABASE_MIGRATION_URL` at it and restart the API.

## Also

- Render's free database does not keep backups for you. A paid Render database has point-in-time recovery; until then this script is your backup.
- Check the system any time with `node scripts/smoke.mjs` (see the top of that file for options).

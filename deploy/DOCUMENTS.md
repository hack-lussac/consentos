# Document library

Documents live in **Compliance > Documents**, and the same list appears on each vendor (Documents tab) and on each privacy request record.

- **Upload:** PDF, Word (.docx), Excel (.xlsx), PNG or JPG, text and CSV, up to 10 MB. Anyone with `compliance:manage` can upload; `compliance:read` can view and download.
- **Safety check before saving:** every file goes through the built-in checks (test virus signature, macros, embedded programs, risky PDFs, zip bombs). If `CLAMAV_HOST` is set (see ANTIVIRUS.md) it is also scanned by ClamAV. Each version records which engine looked at it. Without ClamAV this is not a full virus scanner.
- **Versions:** replacing a file adds a new version; older versions stay and can be downloaded. Documents are archived, never deleted. Every file's SHA-256 is stored and checked on download.
- **Expiry reminders:** set an expiry date and a reminder window (default 30 days). The existing reminder worker (`worker:privacy-reminders`, started by `run.sh`) emails the person who uploaded it and everyone with `compliance:manage`: once inside the window, once inside 7 days, once when it expires, then weekly until a new version with a new date is uploaded or the document is archived. Emails need `EMAIL_TRANSPORT=resend`; otherwise they print to the log.
- **Storage:** files are stored in the database (encrypted at rest by the host, included in the nightly backup). With many large files, plan database size accordingly.
- **Audit:** create, new version, edit, archive, restore and download are written to the audit log.

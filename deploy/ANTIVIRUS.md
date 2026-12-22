# Antivirus for uploaded files

ANTIMORA always runs built-in checks on uploads (macros, scripts, hidden programs, zip bombs, the standard test string).
Those are not a virus scanner. For a real scan, run a ClamAV server and point the API at it.

Every upload route uses it: vendor evidence (staff and the vendor portal), breach evidence, request evidence and records files.
The Vendor risk page shows whether the scanner is connected.

## Settings (API server)

| Variable | Meaning |
|---|---|
| `CLAMAV_HOST` | Address of the ClamAV server. Setting it turns scanning on. |
| `CLAMAV_PORT` | Optional. Default 3310. |
| `CLAMAV_REQUIRED` | Optional. `1` refuses uploads when the scanner is down. Without it, files are accepted after the built-in checks only, and the file's record says so. |

## On your own computer

```
docker compose --profile antivirus up -d clamav
```

Wait a few minutes for the first signature download, then set `CLAMAV_HOST=127.0.0.1` in `.env` and restart the API.
It needs about 2 GB of memory.

## Online (Render)

The free API plan has 512 MB, which is too small for ClamAV. Run ClamAV as its own **private service** on a plan with at least 2 GB of memory
(this costs money), using the Docker image `clamav/clamav:1.4`, and listen on port 3310. Then add to the API service:

```
CLAMAV_HOST=<the private service's internal host name>
CLAMAV_REQUIRED=1
```

Keep the scanner private. Do not expose port 3310 to the internet: clamd has no password.

## What a scan can and cannot do

ClamAV finds known malware by signature. It does not find new malware or a file that is only dangerous when a person acts on it.
Keep its signatures current (the official image updates them itself). Files stay as downloads only; nothing is opened on the server.

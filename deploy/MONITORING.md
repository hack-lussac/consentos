# Monitoring and error alerts

ANTIMORA watches itself in three ways. Set up the free outside checker too, because a server that is completely down cannot tell you.

## 1. Outside uptime check (do this one)

Use a free service such as UptimeRobot or Better Stack. Add an HTTP monitor:

- URL: `https://<your-api>/health/deep`
- Check every 5 minutes
- Alert by email or phone

`/health/deep` answers 200 only when the API, its database and Redis work and the background worker has reported in during the last 30 minutes. Otherwise it answers 503 and names the part that failed (never any details or secrets).

Render's free plan puts the API to sleep when nobody uses it, so the first check after a quiet spell can be slow. If the checker reports a false alarm on a timeout, raise its timeout to 30 seconds.

## 2. Server error alerts

Every server error (HTTP 5xx) is counted by route, with ids removed and no message or personal data. When there are 5 or more in 10 minutes, ANTIMORA emails `ALERT_EMAIL`, at most once an hour. The email says which routes failed. The full details are in the API logs on Render (search for "request failed").

Set `ALERT_EMAIL` on the API service (and on the worker, which already uses it for its daily check). Real email must be on (a Resend or Brevo key).

## 3. The health page

Organization > Automation shows a "Server errors" line: a warning for a few recent errors, a problem for many, and OK when it has been quiet for half an hour. The worker, database, email, scans and backups are on the same page. The worker also emails `ALERT_EMAIL` once a day about real problems.

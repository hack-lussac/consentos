# Automatic cookie scan alerts

The cookie scan worker (`cookie-scan-worker-main.ts`) runs each due schedule. It emails the people with `website:manage`:

- when a scan finds changes worth attention (new trackers, new violations, policy drift), and
- once when scans start failing (site unreachable, address not allowed, scanner error).

The failure email is not repeated while scans keep failing. After a scan works again, a new failure sends a new email.
The Cookies page shows the last error under the schedule.

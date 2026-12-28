# Alert emails

Automation page, "Alert emails" box. A company can add up to 5 extra addresses. They receive, in addition to the people who manage compliance:
- the weekly summary
- the monthly report
- support-access notices (when platform staff ask to open the workspace)

Who can change it: people who can change organization settings. Each change is written to the activity log (count only, not the addresses).
"Send test" mails one saved address (one test every 30 seconds per company).
Note: addresses are not verified by a link. Only add addresses you control or trust with the company's summary figures.
The platform-wide alerts (server errors, daily self-check) still go to ALERT_EMAIL on the server.
Needs the database update: pnpm --filter @consentos/api db:migrate:env

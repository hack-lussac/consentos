# Email when support asks for access

When ANTIMORA platform staff ask to open a company's workspace, each of that company's administrators
(people who can approve it, permission `organization:update`, up to 10) gets one email with the access level,
the reason given and a link to the Access page. Nothing is opened until an administrator approves.

- Needs real email: `EMAIL_TRANSPORT=resend`, `RESEND_API_KEY`, `EMAIL_FROM`. With `console` the email only appears in the server log.
- The staff member who asked is never emailed.
- If sending fails, the request still goes through and shows on the Access page.

Verified: the email function against a real database (right people, reason, link, level, failures swallowed).
Not verified: the full request route as platform staff (it needs a platform role and two-step sign-in), and a real email arriving.

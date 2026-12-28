# Consent Manager connections

A registered Consent Manager can send people's consent decisions to ANTIMORA and read them back.
Open **Consent Managers** in the DPDP area, then use these buttons on each connection.

- **Guide**: the endpoint, the signing steps and copy-paste examples in curl, Node.js and Python.
- **Test > Check event**: runs an event through the same checks as a real one and shows what would be recorded. Nothing is recorded. Leave the box empty to use a sample built from your purpose mapping.
- **Test > Send test message**: sends one signed `test.ping` to the callback address. It carries no person and changes no consent. One message per 10 seconds per connection.
- **Status badge**: Working, Needs attention, Paused, or Waiting for first event. Problems (refused events in the last 7 days, callbacks that failed for good) are listed first, then notes (retries pending, no purposes mapped, no callback, no events yet, 30 days of silence).

## Signing (both directions use the same method)

HMAC-SHA256 with the connection secret, hex, sent as `v1=<hex>`.

- Events (POST `/public/v1/consent-managers/<id>/events`): sign `<timestamp>.<exact body>`. Headers `X-Antimora-Timestamp` (seconds) and `X-Antimora-Signature`.
- Status (GET `/public/v1/consent-managers/<id>/status?kind=user&ref=...`): sign `<timestamp>.GET <path and query exactly as sent>`.
- The timestamp must be within 5 minutes of ours. Reusing an event `id` records nothing twice.

Answers: 200 recorded (`applied` or `duplicate`), 401 bad or old signature, 409 paused, 422 event refused, 429 too many requests.

The secret is shown once, when the connection is created or renewed. Keep it in an environment variable (`SECRET`), never in a web page or app.

## Verified

The three examples in the Guide were run against a running API and each recorded a consent; a wrong secret gave 401; the signed status read returned the consent. Not verified: a real Consent Manager's own system, and the screens in a browser.

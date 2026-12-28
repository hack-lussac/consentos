# QR consent (offline consent)

For a shop counter, a paper form or an event stand. Open **Consent records > QR consent**, pick a website, name the code,
and download the image to print. A person scans it, sees that website's purposes, chooses, and gets a signed receipt.

- The choice goes into the website's normal consent log (hash-chained, signed receipt), marked `qr`. It shows in Records and in the Proof report.
- Essential purposes cannot be refused. Unticked purposes are recorded as declined.
- With an email or member number the choice is kept under `qr:<what they typed>` and can be found and changed later. It is **not verified**. Without one it is kept under a random code that only the receipt carries.
- Switch a code off at any time; its page stops at once. Codes are never deleted. A disabled website or company also stops its codes. Up to 100 active codes per company.
- Public address of a code: `/qr/<code>` on your web app. The page calls `/public/v1/qr/<code>` (read) and `/public/v1/qr/<code>/consents` (answer), limited per code and per address.
- Needs migration `202612310028_consent_qr` (adds the value `qr` to the consent method list and one table). Run `pnpm --filter @consentos/api db:migrate:env` after install.

Verified: API tests (create, scan, answer, receipt, count, switch off, other company refused), a live run against a running API.
Not verified: the two screens in a browser, scanning a printed code with a real phone.

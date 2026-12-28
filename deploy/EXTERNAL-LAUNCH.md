# Things only you can do (outside the code)

These need your accounts, money or a decision by another company. Nothing here can be done from inside ANTIMORA.

## 1. Proof for customers
- **Penetration test.** Hire an independent tester (CERT-In empanelled auditors are accepted by most Indian buyers). Give them a staging copy with test data, never the live database. Ask for a report with a retest letter. Put the summary in Documents and tick it for the Trust Center.
- **Security page.** Publish your Trust Center (Compliance > Trust Center). Add the penetration test summary, your sub-processor list and a security contact.
- **Status page.** Use a hosted service (for example Better Stack, Instatus, UptimeRobot). Point its monitor at `https://<your-api>/health/deep`. Link the status page from the Trust Center "About" text.

## 2. Google certified CMP status
Google requires a certified CMP, integrated with the IAB TCF, for publishers serving ads in the EEA, UK and Switzerland. Source: Google's consent management requirements page.
- Get an **IAB Europe CMP ID** (IAB Tech Lab / IAB Europe registration, paid). ANTIMORA already supports TCF; the ID goes in the website's IAB settings.
- Apply through Google's **CMP Partner Program**. In 2025 Google added requirements for WordPress and Shopify plugin support, a Consent Mode diagnostic tool and app support for the top tier (source: Usercentrics summary). ANTIMORA has Consent Mode v2, a WordPress plugin, Shopify consent passing, and mobile SDKs; it does **not** yet have a Consent Mode diagnostic page.
- Expect Google's review, not an instant approval. Check Google's current application page before paying anything.

## 3. Store listings (optional)
- WordPress.org plugin directory: submit `deploy/wordpress-plugin/` (needs a free wordpress.org account; a human review follows).
- Shopify App Store: needs a Shopify Partner account and an app built with their tooling. The snippet route works today without it.
- Zoho Marketplace: needs a Zoho developer account.

## 4. Already on your list from before
Make the GitHub repository private and rotate every secret; Razorpay live keys; Resend email; ClamAV; a backup bucket; `ALERT_EMAIL` on Render; an uptime pinger.

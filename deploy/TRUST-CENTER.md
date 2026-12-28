# Trust Center

A public page per company at `/trust/<slug>` where customers can see how their data is protected.

## Set up
1. Open **Compliance → Trust Center** and write a headline and a short description.
2. Add a privacy contact and the officer name.
3. Pick the website whose privacy request form visitors should reach.
4. Tick the documents (from **Documents**) and vendors you want to show.
5. Tick "Show my Trust Center to the public" and save.

## What the public sees
Only what you ticked: the text, contact, a "Make a privacy request" link, vendor name / service / country, and document downloads. No personal data and no internal notes.

## Automatic safety
- Expired and archived documents disappear from the page and cannot be downloaded.
- Offboarded vendors disappear.
- A suspended or switched-off company returns "not available".
- Public downloads are rate limited and every change is written to the audit log (`trust_center.updated`).

## Important
Anyone with the link can download a ticked document. Do not tick anything confidential.

## Undo
Switch it off in the page (immediate), or run `--undo` on the installer. To drop the data too: `DROP TABLE trust_center_documents, trust_center_vendors, trust_centers;`

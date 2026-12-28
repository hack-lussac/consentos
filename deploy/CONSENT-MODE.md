# Google Consent Mode check

Websites > open a website > **Check Google Consent Mode**.

It loads one page of the website (the first registered address, or a page you type that is on a registered address) and reads the HTML. No scripts are run. It checks:

| Check | Meaning |
|---|---|
| Our snippet is on the page | The ANTIMORA snippet for this website is in the HTML. |
| Loads before Google's tags | A Google tag above the snippet can set cookies before the visitor chooses (Fix). |
| Runs straight away | The snippet must not be async, defer or a module (Fix). |
| No second set of defaults | Another script that sets Consent Mode defaults can disagree with ours (Check). |
| This address is registered | The snippet refuses to run on an address that is not registered (Check). |
| Google tags found | Information: which Google ids the page uses. |

It also shows which Google signal follows which category.

## Limits
- A tag added later by Tag Manager does not show in the HTML, so it can't be ordered by this check.
- Private and local addresses are never fetched. At most 10 checks a minute per company.
- Needs the `website:read` permission. Nothing is changed or stored.

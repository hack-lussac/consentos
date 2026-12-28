=== ANTIMORA Consent ===
Contributors: antimora
Tags: cookies, consent, privacy, gdpr, dpdp
Requires at least: 5.8
Tested up to: 6.7
Requires PHP: 7.4
Stable tag: 1.1.0
License: GPLv2 or later

Adds the ANTIMORA cookie consent banner to your site. Paste one address and you are done.

== Description ==
The banner, the holding back of trackers until the visitor agrees, the record of every choice and the cookie list all come from your ANTIMORA account. This plugin only puts the loader first in the page head and gives you two shortcodes. If the WP Consent API plugin is active, the visitor's choices are passed on to the plugins that use it.

* [antimora_cookie_policy] lists your cookies on your cookie policy page.
* [antimora_cookie_settings text="Cookie settings"] adds a link that reopens the choices.

== Installation ==
1. Upload the plugin and activate it.
2. Go to Settings > ANTIMORA Consent.
3. Paste the loader address from ANTIMORA (Websites > your website). Save.

== Changelog ==
= 1.1.0 =
Works with the WP Consent API: when that plugin is active, the visitor's choices are passed to plugins that read it.

= 1.0.0 =
First release.

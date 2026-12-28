# Shopify, WordPress and Zoho

## Shopify
Paste the snippet into `layout/theme.liquid` (Settings guide under Websites). From this update the visitor's choice is also sent to Shopify's Customer Privacy API:
analytics -> analytics, advertising -> marketing, functional -> preferences. Shopify's pixels and apps then follow it. This is done by the snippet; nothing to configure. It is sent on every page load for returning visitors and again whenever the choice changes. It is never sent for a visitor who has not chosen yet (unless the region's rules apply the default for them), and a child's analytics and advertising stay off.

## WordPress
Plugin 1.1.0 (`/downloads/antimora-consent-1.1.zip`; source in `deploy/wordpress-plugin/`). It declares itself to the WP Consent API plugin. When that plugin is active, the visitor's choice is passed to it (`preferences`, `statistics`, `statistics-anonymous`, `marketing`), so plugins that read it, such as Google Site Kit and WooCommerce, respect it. The older zip still works.

## Zoho Sites
Paste the snippet in Configurations > Code > Header Code. Guide added under Websites.

## What is not here
There is no listing in the Shopify App Store, the WordPress.org directory or the Zoho Marketplace. Those need your own developer accounts and a review by each company; see the launch checklist.

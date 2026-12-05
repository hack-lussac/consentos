/**
 * Built-in classification for well-known cookies. Used to pre-classify scanned cookies so that only
 * unknown ones need manual review. Matches are suggestions (classification_source = 'auto'); a manual
 * classification is never overwritten.
 */
export type CookieCategory = "NECESSARY" | "FUNCTIONAL" | "ANALYTICS" | "ADVERTISING" | "UNCLASSIFIED";

export interface CookieClassification {
  category: Exclude<CookieCategory, "UNCLASSIFIED">;
  provider: string;
  purpose: string;
}

type Rule = CookieClassification & { name: RegExp };
type DomainRule = CookieClassification & { domain: RegExp };

const N = "NECESSARY", F = "FUNCTIONAL", A = "ANALYTICS", AD = "ADVERTISING";
const rule = (name: RegExp, category: Rule["category"], provider: string, purpose: string): Rule => ({ name, category, provider, purpose });

/** Ordered: the first match wins. Name patterns are anchored. */
const NAME_RULES: Rule[] = [
  // ---- consent managers (storing the visitor's choice is necessary)
  rule(/^consentos_consent$/, N, "ConsentOS", "Stores the visitor's cookie and consent choices."),
  rule(/^(OptanonConsent|OptanonAlertBoxClosed|eupubconsent-v2)$/, N, "OneTrust", "Stores the visitor's cookie consent choices."),
  rule(/^CookieConsent$/, N, "Cookiebot", "Stores the visitor's cookie consent choices."),
  rule(/^cookieyes-consent$/, N, "CookieYes", "Stores the visitor's cookie consent choices."),
  rule(/^(didomi_token|euconsent-v2)$/, N, "Consent management platform", "Stores the visitor's consent choices (IAB TCF)."),

  // ---- security, load balancing, sessions
  rule(/^(__cf_bm|cf_clearance|__cfruid|_cfuvid|__cflb)$/, N, "Cloudflare", "Bot protection and load balancing."),
  rule(/^(AWSALB|AWSALBCORS|AWSALBTG|AWSALBTGCORS|AWSELB)$/, N, "Amazon Web Services", "Load balancer session affinity."),
  rule(/^(PHPSESSID|JSESSIONID|ASP\.NET_SessionId|ASPSESSIONID[A-Z]+|connect\.sid|laravel_session|ci_session|sessionid|session_id|SESS[0-9a-f]+|_session_id)$/i, N, "Website", "Keeps the visitor's session while they browse."),
  rule(/^(XSRF-TOKEN|csrftoken|_csrf|csrf_token|__RequestVerificationToken.*)$/i, N, "Website", "Protects forms against cross-site request forgery."),
  rule(/^__Host-/, N, "Website", "Security-hardened session or preference cookie."),
  rule(/^(wordpress_logged_in_.*|wordpress_sec_.*|wordpress_test_cookie)$/, N, "WordPress", "Keeps signed-in users authenticated."),
  rule(/^(woocommerce_cart_hash|woocommerce_items_in_cart|wp_woocommerce_session_.*)$/, N, "WooCommerce", "Remembers the shopping cart."),
  rule(/^(cart|cart_id|cart_sig|_shopify_s|_shopify_y|secure_customer_sig|_secure_session_id|cart_currency)$/, N, "E-commerce platform", "Remembers the cart and checkout session."),
  rule(/^(__stripe_mid|__stripe_sid)$/, N, "Stripe", "Fraud prevention for payments."),
  rule(/^(_GRECAPTCHA|rc::[a-z])$/, N, "Google reCAPTCHA", "Bot and spam protection."),

  // ---- functional
  rule(/^(wp-settings-.*|wp-settings-time-.*)$/, F, "WordPress", "Remembers dashboard preferences."),
  rule(/^(pll_language|lang|language|locale|i18n_redirected|NEXT_LOCALE|lang_pref)$/i, F, "Website", "Remembers the preferred language."),
  rule(/^(intercom-id-.*|intercom-session-.*|intercom-device-id-.*)$/, F, "Intercom", "Live chat support."),
  rule(/^(__zlcmid|__zlcprivacy)$/, F, "Zendesk Chat", "Live chat support."),
  rule(/^(crisp-client.*)$/, F, "Crisp", "Live chat support."),
  rule(/^(TawkConnectionTime|twk_uuid_.*|tawkUUID)$/, F, "Tawk.to", "Live chat support."),
  rule(/^(__tld__|recently_viewed)$/, F, "Website", "Remembers site preferences."),

  // ---- analytics
  rule(/^(_ga|_ga_[A-Z0-9]+|_gid|_gat|_gat_.*|_dc_gtm_.*|__utm[abcztv])$/, A, "Google Analytics", "Distinguishes visitors and sessions for usage statistics."),
  rule(/^(_hjSessionUser_.*|_hjSession_.*|_hjid|_hjIncludedInSessionSample.*|_hjIncludedInPageviewSample|_hjAbsoluteSessionInProgress|_hjFirstSeen|_hjTLDTest|_hjRecordingEnabled|_hjRecordingLastActivity|_hjUserAttributesHash|_hjCachedUserAttributes|_hjLocalStorageTest|_hjSessionStorageTest)$/, A, "Hotjar", "Session recordings, heatmaps and usage statistics."),
  rule(/^(_clck|_clsk)$/, A, "Microsoft Clarity", "Session recordings and usage statistics."),
  rule(/^(ajs_anonymous_id|ajs_user_id|ajs_group_id)$/, A, "Segment", "Collects usage analytics."),
  rule(/^(mp_.*_mixpanel|mp_optout)$/, A, "Mixpanel", "Product usage analytics."),
  rule(/^(amplitude_id.*|AMP_[A-Za-z0-9_]+|AMP_MKTG_[A-Za-z0-9_]+)$/, A, "Amplitude", "Product usage analytics."),
  rule(/^(_pk_id\..*|_pk_ses\..*|_pk_ref\..*|_pk_cvar\..*|MATOMO_SESSID)$/, A, "Matomo", "Usage statistics."),
  rule(/^(__hstc|hubspotutk|__hssc|__hssrc|messagesUtk)$/, A, "HubSpot", "Visitor tracking for marketing analytics."),
  rule(/^(_vwo_uuid.*|_vis_opt_.*|_vwo_ds|_vwo_sn)$/, A, "VWO", "A/B testing and usage analytics."),
  rule(/^(optimizelyEndUserId|optimizelySession|optimizelyBuckets)$/, A, "Optimizely", "A/B testing."),
  rule(/^(_lr_.*)$/, A, "LogRocket", "Session replay and usage analytics."),
  rule(/^(_fs_.*|fs_uid)$/, A, "FullStory", "Session replay and usage analytics."),
  rule(/^(_hp2_id\..*|_hp2_ses_props\..*)$/, A, "Heap", "Product usage analytics."),
  rule(/^(_sp_id\..*|_sp_ses\..*)$/, A, "Snowplow", "Usage analytics."),

  // ---- advertising
  rule(/^(_gcl_au|_gcl_aw|_gcl_dc|_gcl_gb|_gcl_gs|_gac_.*|_gac_gb_.*)$/, AD, "Google Ads", "Measures ad conversions."),
  rule(/^(IDE|test_cookie|DSID|ANID|__gads|__gpi|__gpi_optout|FPGCLAW|FPAU)$/, AD, "Google (DoubleClick)", "Serves and measures personalised ads."),
  rule(/^(_fbp|_fbc)$/, AD, "Meta", "Measures and targets ads on Meta platforms."),
  rule(/^(_ttp|_tt_enable_cookie|tt_sessionId|tt_pixel_session_index|ttwid)$/, AD, "TikTok", "Measures and targets ads on TikTok."),
  rule(/^(_uetsid|_uetvid|_uetmsclkid|MUID|MSPTC|ANONCHK)$/, AD, "Microsoft Advertising", "Measures and targets ads on Bing."),
  rule(/^(li_fat_id|li_sugr|bcookie|lidc|UserMatchHistory|AnalyticsSyncHistory|bscookie|li_gc|lms_ads|lms_analytics)$/, AD, "LinkedIn", "Measures and targets ads on LinkedIn."),
  rule(/^(_pin_unauth|_pinterest_ct_ua|_pinterest_sess|_routing_id|_epik|_derived_epik)$/, AD, "Pinterest", "Measures and targets ads on Pinterest."),
  rule(/^(_rdt_uuid|_rdt_cid)$/, AD, "Reddit", "Measures and targets ads on Reddit."),
  rule(/^(_scid|_scid_r|_sctr|sc_at)$/, AD, "Snap", "Measures and targets ads on Snapchat."),
  rule(/^(personalization_id|guest_id|guest_id_ads|guest_id_marketing|muc_ads)$/, AD, "X (Twitter)", "Measures and targets ads on X."),
  rule(/^(VISITOR_INFO1_LIVE|VISITOR_PRIVACY_METADATA|YSC|__Secure-YEC)$/, AD, "YouTube", "Embedded video tracking and ad personalisation."),
  rule(/^(_criteo.*|cto_bundle|cto_bidid)$/, AD, "Criteo", "Retargeting ads."),
  rule(/^(_tq_id\..*|taboola_.*|t_gid|t_pt_gid)$/, AD, "Taboola", "Content recommendation ads."),
  rule(/^(_ob_.*|obuid)$/, AD, "Outbrain", "Content recommendation ads."),
  rule(/^(_kuid_|KADUSERCOOKIE)$/, AD, "Salesforce DMP", "Audience targeting."),
];

/** Third-party domains whose cookies are classified by owner when the name is not recognised. */
const DOMAIN_RULES: DomainRule[] = [
  { domain: /(^|\.)doubleclick\.net$/, category: AD, provider: "Google (DoubleClick)", purpose: "Serves and measures personalised ads." },
  { domain: /(^|\.)(googleadservices|googlesyndication)\.com$/, category: AD, provider: "Google Ads", purpose: "Serves and measures ads." },
  { domain: /(^|\.)(facebook|instagram)\.com$/, category: AD, provider: "Meta", purpose: "Measures and targets ads on Meta platforms." },
  { domain: /(^|\.)linkedin\.com$/, category: AD, provider: "LinkedIn", purpose: "Measures and targets ads on LinkedIn." },
  { domain: /(^|\.)(bing|bat\.bing)\.com$/, category: AD, provider: "Microsoft Advertising", purpose: "Measures and targets ads on Bing." },
  { domain: /(^|\.)(tiktok|tiktokw)\.(com|us)$/, category: AD, provider: "TikTok", purpose: "Measures and targets ads on TikTok." },
  { domain: /(^|\.)(twitter|x|ads-twitter)\.com$/, category: AD, provider: "X (Twitter)", purpose: "Measures and targets ads on X." },
  { domain: /(^|\.)(youtube|youtube-nocookie)\.com$/, category: AD, provider: "YouTube", purpose: "Embedded video tracking and ad personalisation." },
  { domain: /(^|\.)pinterest\.com$/, category: AD, provider: "Pinterest", purpose: "Measures and targets ads on Pinterest." },
  { domain: /(^|\.)(criteo\.com|criteo\.net)$/, category: AD, provider: "Criteo", purpose: "Retargeting ads." },
  { domain: /(^|\.)(adnxs|rubiconproject|pubmatic|openx|casalemedia|taboola|outbrain|adsrvr|demdex|everesttech|bidswitch|smartadserver|yahoo)\.(com|net)$/, category: AD, provider: "Ad network", purpose: "Ad delivery and audience targeting." },
  { domain: /(^|\.)clarity\.ms$/, category: A, provider: "Microsoft Clarity", purpose: "Session recordings and usage statistics." },
  { domain: /(^|\.)hotjar\.(com|io)$/, category: A, provider: "Hotjar", purpose: "Session recordings, heatmaps and usage statistics." },
  { domain: /(^|\.)(hubspot|hs-analytics|hsforms)\.(com|net)$/, category: A, provider: "HubSpot", purpose: "Visitor tracking for marketing analytics." },
  { domain: /(^|\.)stripe\.(com|network)$/, category: N, provider: "Stripe", purpose: "Fraud prevention for payments." },
];

import { lookupCookieDatabase, COOKIE_DB_SIZE } from "./cookie-database.js";

export function classifyCookie(name: string, domain: string): CookieClassification | null {
  const n = name.trim();
  const d = domain.trim().toLowerCase().replace(/^\./, "");
  for (const r of NAME_RULES) if (r.name.test(n)) return { category: r.category, provider: r.provider, purpose: r.purpose };
  for (const r of DOMAIN_RULES) if (r.domain.test(d)) return { category: r.category, provider: r.provider, purpose: r.purpose };
  // Then the Open Cookie Database (thousands of known cookies); the rules above always win.
  const known = lookupCookieDatabase(n, d);
  return known ? { category: known.category, provider: known.provider, purpose: known.purpose } : null;
}

/** Number of built-in rules (shown in the UI as "N known cookie patterns"). */
export const KNOWN_COOKIE_RULE_COUNT = NAME_RULES.length + DOMAIN_RULES.length + COOKIE_DB_SIZE;

/** Name patterns of known optional cookies (for the snippet's cookie cleanup before the first scan). */
export function knownCookiePatterns(): { category: "FUNCTIONAL" | "ANALYTICS" | "ADVERTISING"; source: string; flags: string }[] {
  const out: { category: "FUNCTIONAL" | "ANALYTICS" | "ADVERTISING"; source: string; flags: string }[] = [];
  for (const r of NAME_RULES) {
    if (r.category === "FUNCTIONAL" || r.category === "ANALYTICS" || r.category === "ADVERTISING") {
      out.push({ category: r.category, source: r.name.source, flags: r.name.flags.replace(/[gy]/g, "") });
    }
  }
  return out;
}

/**
 * Known tracking services, matched by host (the service's own domains) and by script/endpoint path
 * (catches tags that a site self-hosts or proxies through its own domain).
 * Category follows the cookie categories: ANALYTICS or ADVERTISING need consent; FUNCTIONAL may.
 */
export type TrackerCategory = "FUNCTIONAL" | "ANALYTICS" | "ADVERTISING";
export interface Tracker { vendor: string; category: TrackerCategory }

const HOSTS: [string, string, TrackerCategory][] = [
  // analytics
  ["google-analytics.com", "Google Analytics", "ANALYTICS"], ["analytics.google.com", "Google Analytics", "ANALYTICS"],
  ["googletagmanager.com", "Google Tag Manager", "ANALYTICS"], ["clarity.ms", "Microsoft Clarity", "ANALYTICS"],
  ["hotjar.com", "Hotjar", "ANALYTICS"], ["hotjar.io", "Hotjar", "ANALYTICS"], ["mixpanel.com", "Mixpanel", "ANALYTICS"],
  ["amplitude.com", "Amplitude", "ANALYTICS"], ["segment.com", "Segment", "ANALYTICS"], ["segment.io", "Segment", "ANALYTICS"],
  ["heap.io", "Heap", "ANALYTICS"], ["heapanalytics.com", "Heap", "ANALYTICS"], ["fullstory.com", "FullStory", "ANALYTICS"],
  ["mouseflow.com", "Mouseflow", "ANALYTICS"], ["crazyegg.com", "Crazy Egg", "ANALYTICS"], ["matomo.cloud", "Matomo", "ANALYTICS"],
  ["mc.yandex.ru", "Yandex Metrica", "ANALYTICS"], ["mc.yandex.com", "Yandex Metrica", "ANALYTICS"], ["newrelic.com", "New Relic", "ANALYTICS"],
  ["nr-data.net", "New Relic", "ANALYTICS"], ["quantserve.com", "Quantcast", "ANALYTICS"], ["scorecardresearch.com", "Comscore", "ANALYTICS"],
  ["posthog.com", "PostHog", "ANALYTICS"], ["smartlook.com", "Smartlook", "ANALYTICS"], ["webengage.com", "WebEngage", "ANALYTICS"],
  ["moengage.com", "MoEngage", "ANALYTICS"], ["clevertap.com", "CleverTap", "ANALYTICS"], ["wzrkt.com", "CleverTap", "ANALYTICS"],
  ["vwo.com", "VWO", "ANALYTICS"], ["visualwebsiteoptimizer.com", "VWO", "ANALYTICS"], ["optimizely.com", "Optimizely", "ANALYTICS"],
  // advertising
  ["doubleclick.net", "Google Ads (DoubleClick)", "ADVERTISING"], ["googleadservices.com", "Google Ads", "ADVERTISING"],
  ["googlesyndication.com", "Google AdSense", "ADVERTISING"], ["adservice.google.com", "Google Ads", "ADVERTISING"],
  ["connect.facebook.net", "Meta Pixel", "ADVERTISING"], ["facebook.com/tr", "Meta Pixel", "ADVERTISING"],
  ["ads.linkedin.com", "LinkedIn Insight", "ADVERTISING"], ["px.ads.linkedin.com", "LinkedIn Insight", "ADVERTISING"], ["snap.licdn.com", "LinkedIn Insight", "ADVERTISING"],
  ["analytics.tiktok.com", "TikTok Pixel", "ADVERTISING"], ["ads-twitter.com", "X (Twitter) Ads", "ADVERTISING"], ["static.ads-twitter.com", "X (Twitter) Ads", "ADVERTISING"],
  ["t.co", "X (Twitter) Ads", "ADVERTISING"], ["bat.bing.com", "Microsoft Advertising", "ADVERTISING"], ["criteo.com", "Criteo", "ADVERTISING"],
  ["criteo.net", "Criteo", "ADVERTISING"], ["taboola.com", "Taboola", "ADVERTISING"], ["outbrain.com", "Outbrain", "ADVERTISING"],
  ["adnxs.com", "Xandr", "ADVERTISING"], ["rubiconproject.com", "Magnite", "ADVERTISING"], ["pubmatic.com", "PubMatic", "ADVERTISING"],
  ["amazon-adsystem.com", "Amazon Ads", "ADVERTISING"], ["ct.pinterest.com", "Pinterest Tag", "ADVERTISING"], ["s.pinimg.com", "Pinterest Tag", "ADVERTISING"],
  ["sc-static.net", "Snap Pixel", "ADVERTISING"], ["tr.snapchat.com", "Snap Pixel", "ADVERTISING"], ["quora.com/_/ad", "Quora Pixel", "ADVERTISING"],
  ["adsrvr.org", "The Trade Desk", "ADVERTISING"], ["demdex.net", "Adobe Audience Manager", "ADVERTISING"], ["everesttech.net", "Adobe Advertising", "ADVERTISING"],
  ["bluekai.com", "Oracle BlueKai", "ADVERTISING"], ["mathtag.com", "MediaMath", "ADVERTISING"], ["casalemedia.com", "Index Exchange", "ADVERTISING"],
  ["openx.net", "OpenX", "ADVERTISING"], ["yahoo.com/ads", "Yahoo Ads", "ADVERTISING"], ["sharethrough.com", "Sharethrough", "ADVERTISING"],
  ["inmobi.com", "InMobi", "ADVERTISING"], ["affise.com", "Affise", "ADVERTISING"], ["vizury.com", "Vizury", "ADVERTISING"],
  ["hubspot.com", "HubSpot", "ADVERTISING"], ["hs-analytics.net", "HubSpot", "ADVERTISING"], ["hsforms.net", "HubSpot", "FUNCTIONAL"],
  // functional (may still need consent depending on use)
  ["intercom.io", "Intercom", "FUNCTIONAL"], ["intercomcdn.com", "Intercom", "FUNCTIONAL"], ["zdassets.com", "Zendesk", "FUNCTIONAL"],
  ["tawk.to", "tawk.to", "FUNCTIONAL"], ["crisp.chat", "Crisp", "FUNCTIONAL"], ["freshchat.com", "Freshchat", "FUNCTIONAL"],
  ["youtube.com", "YouTube", "FUNCTIONAL"], ["ytimg.com", "YouTube", "FUNCTIONAL"], ["vimeo.com", "Vimeo", "FUNCTIONAL"],
  ["maps.googleapis.com", "Google Maps", "FUNCTIONAL"], ["recaptcha.net", "Google reCAPTCHA", "FUNCTIONAL"],
];

/** Paths that identify a tracker even on the site's own domain (self-hosted or proxied tags). */
const PATHS: [RegExp, string, TrackerCategory][] = [
  [/\/gtag\/js\b/, "Google tag (gtag.js)", "ANALYTICS"], [/\/gtm\.js\b/, "Google Tag Manager", "ANALYTICS"],
  [/\/(analytics|ga)\.js$/, "Google Analytics", "ANALYTICS"], [/\/g\/collect\b|\/j\/collect\b|\/collect\?v=\d/, "Google Analytics", "ANALYTICS"],
  [/\/fbevents\.js\b/, "Meta Pixel", "ADVERTISING"], [/\/tr\/?\?id=\d|\/tr\?ev=/, "Meta Pixel", "ADVERTISING"],
  [/\/hotjar-\d+\.js/, "Hotjar", "ANALYTICS"], [/\/clarity\.js\b|\/tag\/[a-z0-9]{8,}$/, "Microsoft Clarity", "ANALYTICS"],
  [/\/insight\.min\.js\b/, "LinkedIn Insight", "ADVERTISING"], [/\/uwt\.js\b/, "X (Twitter) Ads", "ADVERTISING"],
  [/\/pixel\/events\.js\b|\/i18n\/pixel\//, "TikTok Pixel", "ADVERTISING"], [/\/bat\.js\b/, "Microsoft Advertising", "ADVERTISING"],
  [/\/matomo\.(js|php)\b|\/piwik\.(js|php)\b/, "Matomo", "ANALYTICS"], [/\/mixpanel[-.\w]*\.js\b/, "Mixpanel", "ANALYTICS"],
];

export const TRACKER_RULE_COUNT = HOSTS.length + PATHS.length;

/** Identifies a tracker from a request URL, or null. */
export function matchTracker(rawUrl: string): Tracker | null {
  let url: URL;
  try { url = new URL(rawUrl); } catch { return null; }
  const host = url.hostname.toLowerCase();
  const hostPath = `${host}${url.pathname}`;
  for (const [pattern, vendor, category] of HOSTS) {
    if (pattern.includes("/")) { if (hostPath.startsWith(pattern) || hostPath.includes(`.${pattern}`)) return { vendor, category }; }
    else if (host === pattern || host.endsWith(`.${pattern}`)) return { vendor, category };
  }
  const pathAndQuery = `${url.pathname}${url.search}`;
  for (const [re, vendor, category] of PATHS) if (re.test(pathAndQuery)) return { vendor, category };
  return null;
}

/** Storage keys that belong to known trackers (localStorage / sessionStorage / IndexedDB names). */
const STORAGE: [RegExp, string, TrackerCategory][] = [
  [/^_ga|^_gid|^_gcl_|^__ga|^ga:/, "Google Analytics / Ads", "ANALYTICS"], [/^_hj/, "Hotjar", "ANALYTICS"],
  [/^_clck|^_clsk|^clarity/i, "Microsoft Clarity", "ANALYTICS"], [/^amp_|^amplitude/i, "Amplitude", "ANALYTICS"],
  [/^mp_|^mixpanel/i, "Mixpanel", "ANALYTICS"], [/^ajs_|^segment/i, "Segment", "ANALYTICS"], [/^ph_|^posthog/i, "PostHog", "ANALYTICS"],
  [/^_fbp|^_fbc|^fbq/i, "Meta Pixel", "ADVERTISING"], [/^_ttp|^tt_|^tiktok/i, "TikTok Pixel", "ADVERTISING"],
  [/^li_|^lidc|^_linkedin/i, "LinkedIn", "ADVERTISING"], [/^_uet/i, "Microsoft Advertising", "ADVERTISING"],
  [/^_pin_|^_pinterest/i, "Pinterest", "ADVERTISING"], [/^criteo|^cto_/i, "Criteo", "ADVERTISING"],
  [/^intercom/i, "Intercom", "FUNCTIONAL"], [/^wzrk|^clevertap/i, "CleverTap", "ANALYTICS"], [/^moe_|^moengage/i, "MoEngage", "ANALYTICS"],
];

export function matchStorageKey(key: string): Tracker | null {
  for (const [re, vendor, category] of STORAGE) if (re.test(key)) return { vendor, category };
  return null;
}

export const CONSENT_NEEDED = new Set<string>(["ANALYTICS", "ADVERTISING"]);

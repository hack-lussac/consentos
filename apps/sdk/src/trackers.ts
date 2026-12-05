/**
 * Known third-party trackers and embeds, by where they load from. Used by the automatic blocker in the
 * one-line ConsentOS snippet: a matching <script> or <iframe> waits until its category is allowed.
 * A rule matches on host (the host itself or any subdomain) and, when given, a path fragment. Path-only
 * rules catch first-party / server-side tagging setups that keep the vendor's file names.
 */
export type TrackerCategory = "FUNCTIONAL" | "ANALYTICS" | "ADVERTISING";
export interface TrackerRule { category: TrackerCategory; vendor: string; host?: string; path?: string }

const A: TrackerCategory = "ANALYTICS", AD: TrackerCategory = "ADVERTISING", F: TrackerCategory = "FUNCTIONAL";
const t = (category: TrackerCategory, vendor: string, host?: string, path?: string): TrackerRule => ({ category, vendor, host, path });

export const TRACKER_RULES: TrackerRule[] = [
  // ---- analytics
  t(A, "Google Analytics", "google-analytics.com"),
  t(A, "Google Analytics", "analytics.google.com"),
  t(A, "Google tag (gtag.js)", "googletagmanager.com", "/gtag/js"),
  t(A, "Google tag (gtag.js)", undefined, "/gtag/js"),
  t(A, "Hotjar", "hotjar.com"),
  t(A, "Microsoft Clarity", "clarity.ms"),
  t(A, "Mixpanel", "mxpnl.com"),
  t(A, "Mixpanel", "mixpanel.com"),
  t(A, "Segment", "cdn.segment.com"),
  t(A, "Amplitude", "amplitude.com"),
  t(A, "Heap", "heapanalytics.com"),
  t(A, "FullStory", "fullstory.com"),
  t(A, "Mouseflow", "mouseflow.com"),
  t(A, "Crazy Egg", "crazyegg.com"),
  t(A, "Yandex Metrica", "mc.yandex.ru"),
  t(A, "HubSpot analytics", "hs-analytics.net"),
  t(A, "HubSpot", "hs-scripts.com"),
  t(A, "Matomo", undefined, "/matomo.js"),
  t(A, "Matomo", undefined, "/piwik.js"),
  // ---- advertising
  t(AD, "Meta Pixel", "connect.facebook.net"),
  t(AD, "Meta Pixel", undefined, "/fbevents.js"),
  t(AD, "Google Ads", "googleadservices.com"),
  t(AD, "Google Ads", "googlesyndication.com"),
  t(AD, "Google (DoubleClick)", "doubleclick.net"),
  t(AD, "LinkedIn Insight", "snap.licdn.com"),
  t(AD, "LinkedIn Ads", "ads.linkedin.com"),
  t(AD, "TikTok Pixel", "analytics.tiktok.com"),
  t(AD, "X (Twitter) Ads", "static.ads-twitter.com"),
  t(AD, "X (Twitter) Ads", "ads-twitter.com"),
  t(AD, "Microsoft Advertising", "bat.bing.com"),
  t(AD, "Pinterest Tag", "s.pinimg.com"),
  t(AD, "Pinterest Tag", "ct.pinterest.com"),
  t(AD, "Snap Pixel", "sc-static.net"),
  t(AD, "Criteo", "criteo.com"),
  t(AD, "Criteo", "criteo.net"),
  t(AD, "Taboola", "taboola.com"),
  t(AD, "Outbrain", "outbrain.com"),
  t(AD, "AdRoll", "adroll.com"),
  t(AD, "Quantcast", "quantserve.com"),
  t(AD, "Amazon Ads", "amazon-adsystem.com"),
  // ---- embeds and widgets that set cookies (loaded on "Preferences")
  t(F, "YouTube", "youtube.com", "/embed"),
  t(F, "YouTube", "youtube-nocookie.com", "/embed"),
  t(F, "Vimeo", "player.vimeo.com"),
  t(F, "Google Maps", "google.com", "/maps"),
  t(F, "Google Maps", "maps.google.com"),
  t(F, "OpenStreetMap", "openstreetmap.org", "/export/embed"),
  t(F, "Spotify", "open.spotify.com", "/embed"),
  t(F, "X (Twitter) embeds", "platform.twitter.com"),
  t(F, "Intercom", "widget.intercom.io"),
  t(F, "Intercom", "js.intercomcdn.com"),
  t(F, "Zendesk", "static.zdassets.com"),
  t(F, "Tawk.to", "embed.tawk.to"),
  t(F, "Disqus", "disqus.com"),
];

/** The rule for a URL, or null. Only http(s) URLs are considered. */
export function matchTracker(url: string, rules: TrackerRule[] = TRACKER_RULES): TrackerRule | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.toLowerCase();
  const path = u.pathname.toLowerCase();
  for (const r of rules) {
    if (r.host && host !== r.host && !host.endsWith(`.${r.host}`)) continue;
    if (r.path && !path.includes(r.path)) continue;
    if (!r.host && !r.path) continue;
    return r;
  }
  return null;
}

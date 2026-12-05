/*! ConsentOS snippet. Place this script first in <head>. */
(function () {
"use strict";
if (window.__consentosLoaded) return;
window.__consentosLoaded = true;
var settings = {"websiteKey":"cos_pk_01a2401f3f6f734cae0fb65e3c93c637_01a240a61aa87288954a03bbaa3a04c0_qFjpteniobf92rhD","categoryPurposeMap":{"ANALYTICS":"analytics","ADVERTISING":"advertising","FUNCTIONAL":"preferences"},"googleConsentMode":true,"cookiePatterns":[{"category":"FUNCTIONAL","source":"^(wp-settings-.*|wp-settings-time-.*)$","flags":""},{"category":"FUNCTIONAL","source":"^(pll_language|lang|language|locale|i18n_redirected|NEXT_LOCALE|lang_pref)$","flags":"i"},{"category":"FUNCTIONAL","source":"^(intercom-id-.*|intercom-session-.*|intercom-device-id-.*)$","flags":""},{"category":"FUNCTIONAL","source":"^(__zlcmid|__zlcprivacy)$","flags":""},{"category":"FUNCTIONAL","source":"^(crisp-client.*)$","flags":""},{"category":"FUNCTIONAL","source":"^(TawkConnectionTime|twk_uuid_.*|tawkUUID)$","flags":""},{"category":"FUNCTIONAL","source":"^(__tld__|recently_viewed)$","flags":""},{"category":"ANALYTICS","source":"^(_ga|_ga_[A-Z0-9]+|_gid|_gat|_gat_.*|_dc_gtm_.*|__utm[abcztv])$","flags":""},{"category":"ANALYTICS","source":"^(_hjSessionUser_.*|_hjSession_.*|_hjid|_hjIncludedInSessionSample.*|_hjIncludedInPageviewSample|_hjAbsoluteSessionInProgress|_hjFirstSeen|_hjTLDTest|_hjRecordingEnabled|_hjRecordingLastActivity|_hjUserAttributesHash|_hjCachedUserAttributes|_hjLocalStorageTest|_hjSessionStorageTest)$","flags":""},{"category":"ANALYTICS","source":"^(_clck|_clsk)$","flags":""},{"category":"ANALYTICS","source":"^(ajs_anonymous_id|ajs_user_id|ajs_group_id)$","flags":""},{"category":"ANALYTICS","source":"^(mp_.*_mixpanel|mp_optout)$","flags":""},{"category":"ANALYTICS","source":"^(amplitude_id.*|AMP_[A-Za-z0-9_]+|AMP_MKTG_[A-Za-z0-9_]+)$","flags":""},{"category":"ANALYTICS","source":"^(_pk_id\\..*|_pk_ses\\..*|_pk_ref\\..*|_pk_cvar\\..*|MATOMO_SESSID)$","flags":""},{"category":"ANALYTICS","source":"^(__hstc|hubspotutk|__hssc|__hssrc|messagesUtk)$","flags":""},{"category":"ANALYTICS","source":"^(_vwo_uuid.*|_vis_opt_.*|_vwo_ds|_vwo_sn)$","flags":""},{"category":"ANALYTICS","source":"^(optimizelyEndUserId|optimizelySession|optimizelyBuckets)$","flags":""},{"category":"ANALYTICS","source":"^(_lr_.*)$","flags":""},{"category":"ANALYTICS","source":"^(_fs_.*|fs_uid)$","flags":""},{"category":"ANALYTICS","source":"^(_hp2_id\\..*|_hp2_ses_props\\..*)$","flags":""},{"category":"ANALYTICS","source":"^(_sp_id\\..*|_sp_ses\\..*)$","flags":""},{"category":"ADVERTISING","source":"^(_gcl_au|_gcl_aw|_gcl_dc|_gcl_gb|_gcl_gs|_gac_.*|_gac_gb_.*)$","flags":""},{"category":"ADVERTISING","source":"^(IDE|test_cookie|DSID|ANID|__gads|__gpi|__gpi_optout|FPGCLAW|FPAU)$","flags":""},{"category":"ADVERTISING","source":"^(_fbp|_fbc)$","flags":""},{"category":"ADVERTISING","source":"^(_ttp|_tt_enable_cookie|tt_sessionId|tt_pixel_session_index|ttwid)$","flags":""},{"category":"ADVERTISING","source":"^(_uetsid|_uetvid|_uetmsclkid|MUID|MSPTC|ANONCHK)$","flags":""},{"category":"ADVERTISING","source":"^(li_fat_id|li_sugr|bcookie|lidc|UserMatchHistory|AnalyticsSyncHistory|bscookie|li_gc|lms_ads|lms_analytics)$","flags":""},{"category":"ADVERTISING","source":"^(_pin_unauth|_pinterest_ct_ua|_pinterest_sess|_routing_id|_epik|_derived_epik)$","flags":""},{"category":"ADVERTISING","source":"^(_rdt_uuid|_rdt_cid)$","flags":""},{"category":"ADVERTISING","source":"^(_scid|_scid_r|_sctr|sc_at)$","flags":""},{"category":"ADVERTISING","source":"^(personalization_id|guest_id|guest_id_ads|guest_id_marketing|muc_ads)$","flags":""},{"category":"ADVERTISING","source":"^(VISITOR_INFO1_LIVE|VISITOR_PRIVACY_METADATA|YSC|__Secure-YEC)$","flags":""},{"category":"ADVERTISING","source":"^(_criteo.*|cto_bundle|cto_bidid)$","flags":""},{"category":"ADVERTISING","source":"^(_tq_id\\..*|taboola_.*|t_gid|t_pt_gid)$","flags":""},{"category":"ADVERTISING","source":"^(_ob_.*|obuid)$","flags":""},{"category":"ADVERTISING","source":"^(_kuid_|KADUSERCOOKIE)$","flags":""}],"privacyUrl":null,"banner":{"design":{"font":"system","layout":"box"}},"iab":null,"noticePath":null};
// ---- trackers.js
const A = "ANALYTICS", AD = "ADVERTISING", F = "FUNCTIONAL";
const t = (category, vendor, host, path) => ({ category, vendor, host, path });
const TRACKER_RULES = [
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
function matchTracker(url, rules = TRACKER_RULES) {
    let u;
    try {
        u = new URL(url);
    }
    catch {
        return null;
    }
    if (u.protocol !== "https:" && u.protocol !== "http:")
        return null;
    const host = u.hostname.toLowerCase();
    const path = u.pathname.toLowerCase();
    for (const r of rules) {
        if (r.host && host !== r.host && !host.endsWith(`.${r.host}`))
            continue;
        if (r.path && !path.includes(r.path))
            continue;
        if (!r.host && !r.path)
            continue;
        return r;
    }
    return null;
}

// ---- auto-block.js

const BLOCKED_TYPE = "javascript/blocked";
const setAttr = Element.prototype.setAttribute;
function installAutoBlocker(initial) {
    let allowed = { ...initial };
    const heldScripts = [];
    const isAllowed = (c) => allowed[c] === true;
    const abs = (src) => { try {
        return new URL(src, document.baseURI).href;
    }
    catch {
        return "";
    } };
    const siteManaged = (el) => el.hasAttribute("data-consentos-category") || el.hasAttribute("data-consentos-ignore");
    const scriptProto = HTMLScriptElement.prototype;
    const srcDesc = Object.getOwnPropertyDescriptor(scriptProto, "src");
    const typeDesc = Object.getOwnPropertyDescriptor(scriptProto, "type");
    const createElement = document.createElement;
    const hold = (script, category) => {
        if (script.dataset.consentosBlocked)
            return;
        script.dataset.consentosBlocked = category;
        const type = script.getAttribute("type");
        if (type && type !== BLOCKED_TYPE)
            script.dataset.consentosType = type;
        setAttr.call(script, "type", BLOCKED_TYPE);
        // Older Firefox versions ran parser-inserted scripts despite the type change; this event stops them there.
        script.addEventListener("beforescriptexecute", (e) => { if (script.getAttribute("type") === BLOCKED_TYPE)
            e.preventDefault(); }, { once: true });
        heldScripts.push(script);
    };
    const checkScript = (s) => {
        if (siteManaged(s) || s.dataset.consentosBlocked || s.dataset.consentosReleased)
            return;
        const src = s.getAttribute("src");
        if (!src)
            return;
        const rule = matchTracker(abs(src));
        if (rule && !isAllowed(rule.category))
            hold(s, rule.category);
    };
    const checkFrame = (f) => {
        if (siteManaged(f))
            return;
        const src = f.getAttribute("src");
        if (!src || src === "about:blank")
            return;
        const rule = matchTracker(abs(src));
        if (!rule || isAllowed(rule.category))
            return;
        // Hand the embed to the SDK's placeholder handling: it shows "Allow \u2026 and load" and loads on consent.
        f.dataset.consentosSrc = abs(src);
        f.dataset.consentosCategory = rule.category;
        f.dataset.consentosAuto = rule.vendor;
        setAttr.call(f, "src", "about:blank");
    };
    const visit = (node) => {
        if (node.nodeType !== 1)
            return;
        const el = node;
        if (el.tagName === "SCRIPT")
            checkScript(el);
        else if (el.tagName === "IFRAME")
            checkFrame(el);
        else if (el.firstElementChild)
            el.querySelectorAll("script[src], iframe[src]").forEach(visit);
    };
    const observer = new MutationObserver((records) => { for (const r of records)
        r.addedNodes.forEach(visit); });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    // Scripts created by other scripts (tag loaders such as the Meta Pixel snippet).
    const guard = (el) => {
        Object.defineProperties(el, {
            src: {
                configurable: true,
                get() { return srcDesc.get.call(el); },
                set(value) {
                    if (!siteManaged(el) && !el.dataset.consentosReleased) {
                        const rule = matchTracker(abs(String(value)));
                        if (rule && !isAllowed(rule.category))
                            hold(el, rule.category);
                    }
                    srcDesc.set.call(el, value);
                },
            },
            type: {
                configurable: true,
                get() { return typeDesc.get.call(el); },
                set(value) {
                    if (el.dataset.consentosBlocked && !el.dataset.consentosReleased) {
                        el.dataset.consentosType = String(value);
                        return;
                    }
                    typeDesc.set.call(el, value);
                },
            },
        });
        el.setAttribute = function (name, value) {
            const n = String(name).toLowerCase();
            if (n === "src") {
                el.src = value;
                return;
            }
            if (n === "type") {
                el.type = value;
                return;
            }
            setAttr.call(el, name, value);
        };
    };
    document.createElement = function (tagName, options) {
        const el = createElement.call(this, tagName, options);
        if (String(tagName).toLowerCase() === "script")
            guard(el);
        return el;
    };
    const release = (next) => {
        allowed = { ...next };
        for (const script of [...heldScripts]) {
            const category = script.dataset.consentosBlocked;
            if (!isAllowed(category))
                continue;
            heldScripts.splice(heldScripts.indexOf(script), 1);
            const fresh = createElement.call(document, "script");
            for (const attr of Array.from(script.attributes)) {
                if (attr.name === "type" || attr.name.startsWith("data-consentos"))
                    continue;
                setAttr.call(fresh, attr.name, attr.value);
            }
            const type = script.dataset.consentosType;
            if (type)
                setAttr.call(fresh, "type", type);
            fresh.dataset.consentosReleased = category;
            fresh.onload = script.onload;
            fresh.onerror = script.onerror;
            if (script.parentNode)
                script.parentNode.replaceChild(fresh, script);
            else
                (document.head ?? document.documentElement).appendChild(fresh);
        }
    };
    return {
        release,
        held: () => heldScripts.map((s) => ({ category: s.dataset.consentosBlocked, src: s.getAttribute("src") ?? "" })),
        stop: () => { observer.disconnect(); document.createElement = createElement; },
    };
}
/** Tracking scripts already in the page before the snippet ran (they could not be held back). */
function countLateTrackers(self) {
    let n = 0;
    document.querySelectorAll("script[src]").forEach((s) => {
        if (s === self || s.hasAttribute("data-consentos-category") || s.hasAttribute("data-consentos-ignore"))
            return;
        try {
            if (matchTracker(new URL(s.getAttribute("src"), document.baseURI).href))
                n++;
        }
        catch { /* ignore */ }
    });
    return n;
}

// ---- consent-mode.js
const v = (granted) => (granted ? "granted" : "denied");
/** Everything optional is denied until the visitor decides; security storage is always allowed. */
function consentModeDefaults(waitForUpdateMs = 500) {
    return { ...consentModeUpdate({ FUNCTIONAL: false, ANALYTICS: false, ADVERTISING: false }), wait_for_update: waitForUpdateMs };
}
function consentModeUpdate(categories) {
    return {
        ad_storage: v(categories.ADVERTISING),
        ad_user_data: v(categories.ADVERTISING),
        ad_personalization: v(categories.ADVERTISING),
        analytics_storage: v(categories.ANALYTICS),
        functionality_storage: v(categories.FUNCTIONAL),
        personalization_storage: v(categories.FUNCTIONAL),
        security_storage: "granted",
    };
}
/** Sends a consent command through gtag, creating the standard dataLayer shim when gtag is not loaded yet. */
function sendConsentMode(win, command, state) {
    win.dataLayer = win.dataLayer ?? [];
    if (typeof win.gtag !== "function") {
        const layer = win.dataLayer;
        // gtag must push the `arguments` object itself, not an array copy.
        win.gtag = function gtag() {
            // eslint-disable-next-line prefer-rest-params
            layer.push(arguments);
        };
    }
    win.gtag("consent", command, state);
}

// ---- cookie-cleanup.js
/** Helpers to delete cookies of categories the visitor has not allowed. */
/** Parent domains a cookie may have been set on, from the full host down to the registrable-looking domain. */
function domainCandidates(hostname, cookieDomain) {
    const host = hostname.toLowerCase().replace(/\.$/, "");
    const out = new Set();
    if (!/^[\d.]+$/.test(host) && !host.includes(":")) {
        const labels = host.split(".");
        for (let i = 0; i <= labels.length - 2; i++)
            out.add(labels.slice(i).join("."));
    }
    const listed = cookieDomain?.toLowerCase().replace(/^\./, "");
    if (listed && (host === listed || host.endsWith(`.${listed}`)))
        out.add(listed);
    return [...out];
}
/** document.cookie assignments that expire `name` on every plausible domain and path. */
function cookieDeletionStrings(name, opts) {
    if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(name))
        return []; // not a valid cookie name token
    const paths = new Set(["/"]);
    if (opts.cookiePath && opts.cookiePath.startsWith("/"))
        paths.add(opts.cookiePath);
    if (opts.currentPath && opts.currentPath.startsWith("/")) {
        const parts = opts.currentPath.split("/").filter(Boolean);
        for (let i = 1; i <= parts.length; i++)
            paths.add(`/${parts.slice(0, i).join("/")}`);
    }
    const secure = opts.secure || name.startsWith("__Secure-") || name.startsWith("__Host-") ? "; Secure" : "";
    const base = `${name}=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
    const out = [];
    for (const path of paths) {
        out.push(`${base}; Path=${path}${secure}`);
        if (name.startsWith("__Host-"))
            continue; // host-only by definition
        for (const domain of domainCandidates(opts.hostname, opts.cookieDomain))
            out.push(`${base}; Path=${path}; Domain=${domain}${secure}`);
    }
    return out;
}
/** Names of cookies currently readable by JavaScript (HttpOnly cookies cannot be seen or deleted). */
function presentCookieNames(cookieHeader) {
    const names = new Set();
    for (const part of cookieHeader.split(";")) {
        const name = part.split("=")[0]?.trim();
        if (name)
            names.add(name);
    }
    return names;
}

// ---- banner.js
/** Picks A or B once per test and remembers it in this browser. "A" when no test runs. */
function pickVariant(settings) {
    const ab = settings?.ab;
    if (!ab || !ab.enabled || !ab.id)
        return { variant: "A", test: "" };
    const key = "consentos:ab";
    try {
        const saved = localStorage.getItem(key);
        if (saved && saved.startsWith(`${ab.id}:`))
            return { variant: saved.endsWith(":B") ? "B" : "A", test: ab.id };
    }
    catch { /* storage blocked: pick for this page only */ }
    const share = Math.max(0, Math.min(100, Number(ab.split) || 0));
    const bytes = new Uint8Array(2);
    crypto.getRandomValues(bytes);
    const variant = ((bytes[0] << 8) | bytes[1]) % 10000 < share * 100 ? "B" : "A";
    try {
        localStorage.setItem(key, `${ab.id}:${variant}`);
    }
    catch { /* not remembered */ }
    return { variant, test: ab.id };
}
/** Settings as seen by a visitor in version B: B's design and wording on top of A's. */
function withVariant(settings, variant) {
    const b = settings?.ab?.b;
    if (variant !== "B" || !settings || !b)
        return settings;
    const texts = { ...(settings.texts ?? {}) };
    for (const [lang, t] of Object.entries(b.texts ?? {}))
        texts[lang] = { ...(texts[lang] ?? {}), ...t };
    return { ...settings, design: { ...(settings.design ?? {}), ...(b.design ?? {}) }, texts };
}
const REGIONS = ["IN", "EU", "UK", "US-CA", "US", "OTHER"];
const DEFAULT_DESIGN = {
    layout: "box", background: "#101827", text: "#ffffff", accent: "#2563eb", accentText: "#ffffff", border: "#334155", radius: 16, font: "system",
};
const DEFAULT_RULES = {
    IN: { mode: "OPT_IN", showReject: true, honorGpc: true },
    EU: { mode: "OPT_IN", showReject: true, honorGpc: true },
    UK: { mode: "OPT_IN", showReject: true, honorGpc: true },
    // Opt-out is allowed in the US but is a deliberate choice: the default asks first everywhere (the behaviour before rules existed).
    "US-CA": { mode: "OPT_IN", showReject: true, honorGpc: true },
    US: { mode: "OPT_IN", showReject: true, honorGpc: true },
    OTHER: { mode: "OPT_IN", showReject: true, honorGpc: true },
};
/** Built-in wording. "{site}" is replaced with the website name. Translations should be reviewed before go-live. */
const BUILTIN_TEXTS = {
    en: { title: "{site} uses cookies", body: "Necessary cookies keep the site working. With your permission we also use optional cookies for features, analytics and advertising.", reconsent: "Our cookie information has changed since you last chose. Please review your choice.", accept: "Accept all", reject: "Reject all", customize: "Customize", save: "Save preferences", preferences: "Cookie preferences", privacy: "Privacy policy", optOutBody: "We use cookies for features, analytics and advertising. You can opt out of the sale or sharing of your personal information at any time.", doNotSell: "Do not sell or share my personal information", noticeBody: "This site uses cookies to work and to improve your experience.", ok: "OK", language: "Language" },
    hi: { title: "{site} \u0915\u0941\u0915\u0940\u091c\u093c \u0915\u093e \u0909\u092a\u092f\u094b\u0917 \u0915\u0930\u0924\u093e \u0939\u0948", body: "\u0906\u0935\u0936\u094d\u092f\u0915 \u0915\u0941\u0915\u0940\u091c\u093c \u0938\u093e\u0907\u091f \u0915\u094b \u091a\u0932\u093e\u0924\u0940 \u0939\u0948\u0902\u0964 \u0906\u092a\u0915\u0940 \u0905\u0928\u0941\u092e\u0924\u093f \u0938\u0947 \u0939\u092e \u0938\u0941\u0935\u093f\u0927\u093e\u0913\u0902, \u0935\u093f\u0936\u094d\u0932\u0947\u0937\u0923 \u0914\u0930 \u0935\u093f\u091c\u094d\u091e\u093e\u092a\u0928 \u0915\u0947 \u0932\u093f\u090f \u0935\u0948\u0915\u0932\u094d\u092a\u093f\u0915 \u0915\u0941\u0915\u0940\u091c\u093c \u0915\u093e \u092d\u0940 \u0909\u092a\u092f\u094b\u0917 \u0915\u0930\u0924\u0947 \u0939\u0948\u0902\u0964", reconsent: "\u0906\u092a\u0915\u0940 \u092a\u093f\u091b\u0932\u0940 \u092a\u0938\u0902\u0926 \u0915\u0947 \u092c\u093e\u0926 \u0939\u092e\u093e\u0930\u0940 \u0915\u0941\u0915\u0940 \u091c\u093e\u0928\u0915\u093e\u0930\u0940 \u092c\u0926\u0932 \u0917\u0908 \u0939\u0948\u0964 \u0915\u0943\u092a\u092f\u093e \u0905\u092a\u0928\u0940 \u092a\u0938\u0902\u0926 \u092b\u093f\u0930 \u0938\u0947 \u0926\u0947\u0916\u0947\u0902\u0964", accept: "\u0938\u092d\u0940 \u0938\u094d\u0935\u0940\u0915\u093e\u0930 \u0915\u0930\u0947\u0902", reject: "\u0938\u092d\u0940 \u0905\u0938\u094d\u0935\u0940\u0915\u093e\u0930 \u0915\u0930\u0947\u0902", customize: "\u0905\u0928\u0941\u0915\u0942\u0932\u093f\u0924 \u0915\u0930\u0947\u0902", save: "\u092a\u0938\u0902\u0926 \u0938\u0939\u0947\u091c\u0947\u0902", preferences: "\u0915\u0941\u0915\u0940 \u092a\u094d\u0930\u093e\u0925\u092e\u093f\u0915\u0924\u093e\u090f\u0901", privacy: "\u0917\u094b\u092a\u0928\u0940\u092f\u0924\u093e \u0928\u0940\u0924\u093f", optOutBody: "\u0939\u092e \u0938\u0941\u0935\u093f\u0927\u093e\u0913\u0902, \u0935\u093f\u0936\u094d\u0932\u0947\u0937\u0923 \u0914\u0930 \u0935\u093f\u091c\u094d\u091e\u093e\u092a\u0928 \u0915\u0947 \u0932\u093f\u090f \u0915\u0941\u0915\u0940\u091c\u093c \u0915\u093e \u0909\u092a\u092f\u094b\u0917 \u0915\u0930\u0924\u0947 \u0939\u0948\u0902\u0964 \u0906\u092a \u0915\u092d\u0940 \u092d\u0940 \u0905\u092a\u0928\u0940 \u0935\u094d\u092f\u0915\u094d\u0924\u093f\u0917\u0924 \u091c\u093e\u0928\u0915\u093e\u0930\u0940 \u0915\u0940 \u092c\u093f\u0915\u094d\u0930\u0940 \u092f\u093e \u0938\u093e\u091d\u093e\u0915\u0930\u0923 \u0938\u0947 \u092c\u093e\u0939\u0930 \u0939\u094b \u0938\u0915\u0924\u0947 \u0939\u0948\u0902\u0964", doNotSell: "\u092e\u0947\u0930\u0940 \u0935\u094d\u092f\u0915\u094d\u0924\u093f\u0917\u0924 \u091c\u093e\u0928\u0915\u093e\u0930\u0940 \u0928 \u092c\u0947\u091a\u0947\u0902 \u0914\u0930 \u0928 \u0938\u093e\u091d\u093e \u0915\u0930\u0947\u0902", noticeBody: "\u092f\u0939 \u0938\u093e\u0907\u091f \u0915\u093e\u092e \u0915\u0930\u0928\u0947 \u0914\u0930 \u0906\u092a\u0915\u093e \u0905\u0928\u0941\u092d\u0935 \u092c\u0947\u0939\u0924\u0930 \u092c\u0928\u093e\u0928\u0947 \u0915\u0947 \u0932\u093f\u090f \u0915\u0941\u0915\u0940\u091c\u093c \u0915\u093e \u0909\u092a\u092f\u094b\u0917 \u0915\u0930\u0924\u0940 \u0939\u0948\u0964", ok: "\u0920\u0940\u0915 \u0939\u0948", language: "\u092d\u093e\u0937\u093e" },
    bn: { title: "{site} \u0995\u09c1\u0995\u09bf \u09ac\u09cd\u09af\u09ac\u09b9\u09be\u09b0 \u0995\u09b0\u09c7", body: "\u09aa\u09cd\u09b0\u09af\u09bc\u09cb\u099c\u09a8\u09c0\u09af\u09bc \u0995\u09c1\u0995\u09bf \u09b8\u09be\u0987\u099f\u099f\u09bf \u099a\u09be\u09b2\u09c1 \u09b0\u09be\u0996\u09c7\u0964 \u0986\u09aa\u09a8\u09be\u09b0 \u0985\u09a8\u09c1\u09ae\u09a4\u09bf \u09a8\u09bf\u09af\u09bc\u09c7 \u0986\u09ae\u09b0\u09be \u09ac\u09c8\u09b6\u09bf\u09b7\u09cd\u099f\u09cd\u09af, \u09ac\u09bf\u09b6\u09cd\u09b2\u09c7\u09b7\u09a3 \u0993 \u09ac\u09bf\u099c\u09cd\u099e\u09be\u09aa\u09a8\u09c7\u09b0 \u099c\u09a8\u09cd\u09af \u0990\u099a\u09cd\u099b\u09bf\u0995 \u0995\u09c1\u0995\u09bf\u0993 \u09ac\u09cd\u09af\u09ac\u09b9\u09be\u09b0 \u0995\u09b0\u09bf\u0964", reconsent: "\u0986\u09aa\u09a8\u09be\u09b0 \u09b6\u09c7\u09b7 \u09aa\u099b\u09a8\u09cd\u09a6\u09c7\u09b0 \u09aa\u09b0 \u0986\u09ae\u09be\u09a6\u09c7\u09b0 \u0995\u09c1\u0995\u09bf \u09a4\u09a5\u09cd\u09af \u09ac\u09a6\u09b2\u09c7\u099b\u09c7\u0964 \u0985\u09a8\u09c1\u0997\u09cd\u09b0\u09b9 \u0995\u09b0\u09c7 \u0986\u09aa\u09a8\u09be\u09b0 \u09aa\u099b\u09a8\u09cd\u09a6 \u0986\u09ac\u09be\u09b0 \u09a6\u09c7\u0996\u09c1\u09a8\u0964", accept: "\u09b8\u09ac \u0997\u09cd\u09b0\u09b9\u09a3 \u0995\u09b0\u09c1\u09a8", reject: "\u09b8\u09ac \u09aa\u09cd\u09b0\u09a4\u09cd\u09af\u09be\u0996\u09cd\u09af\u09be\u09a8 \u0995\u09b0\u09c1\u09a8", customize: "\u0995\u09be\u09b8\u09cd\u099f\u09ae\u09be\u0987\u099c \u0995\u09b0\u09c1\u09a8", save: "\u09aa\u099b\u09a8\u09cd\u09a6 \u09b8\u0982\u09b0\u0995\u09cd\u09b7\u09a3 \u0995\u09b0\u09c1\u09a8", preferences: "\u0995\u09c1\u0995\u09bf \u09aa\u099b\u09a8\u09cd\u09a6\u09b8\u09ae\u09c2\u09b9", privacy: "\u0997\u09cb\u09aa\u09a8\u09c0\u09af\u09bc\u09a4\u09be \u09a8\u09c0\u09a4\u09bf", optOutBody: "\u0986\u09ae\u09b0\u09be \u09ac\u09c8\u09b6\u09bf\u09b7\u09cd\u099f\u09cd\u09af, \u09ac\u09bf\u09b6\u09cd\u09b2\u09c7\u09b7\u09a3 \u0993 \u09ac\u09bf\u099c\u09cd\u099e\u09be\u09aa\u09a8\u09c7\u09b0 \u099c\u09a8\u09cd\u09af \u0995\u09c1\u0995\u09bf \u09ac\u09cd\u09af\u09ac\u09b9\u09be\u09b0 \u0995\u09b0\u09bf\u0964 \u0986\u09aa\u09a8\u09bf \u09af\u09c7\u0995\u09cb\u09a8\u09cb \u09b8\u09ae\u09af\u09bc \u0986\u09aa\u09a8\u09be\u09b0 \u09ac\u09cd\u09af\u0995\u09cd\u09a4\u09bf\u0997\u09a4 \u09a4\u09a5\u09cd\u09af \u09ac\u09bf\u0995\u09cd\u09b0\u09bf \u09ac\u09be \u09b6\u09c7\u09af\u09bc\u09be\u09b0 \u0995\u09b0\u09be \u09a5\u09c7\u0995\u09c7 \u09ac\u09c7\u09b0\u09bf\u09af\u09bc\u09c7 \u0986\u09b8\u09a4\u09c7 \u09aa\u09be\u09b0\u09c7\u09a8\u0964", doNotSell: "\u0986\u09ae\u09be\u09b0 \u09ac\u09cd\u09af\u0995\u09cd\u09a4\u09bf\u0997\u09a4 \u09a4\u09a5\u09cd\u09af \u09ac\u09bf\u0995\u09cd\u09b0\u09bf \u09ac\u09be \u09b6\u09c7\u09af\u09bc\u09be\u09b0 \u0995\u09b0\u09ac\u09c7\u09a8 \u09a8\u09be", noticeBody: "\u098f\u0987 \u09b8\u09be\u0987\u099f\u099f\u09bf \u0995\u09be\u099c \u0995\u09b0\u09a4\u09c7 \u098f\u09ac\u0982 \u0986\u09aa\u09a8\u09be\u09b0 \u0985\u09ad\u09bf\u099c\u09cd\u099e\u09a4\u09be \u0989\u09a8\u09cd\u09a8\u09a4 \u0995\u09b0\u09a4\u09c7 \u0995\u09c1\u0995\u09bf \u09ac\u09cd\u09af\u09ac\u09b9\u09be\u09b0 \u0995\u09b0\u09c7\u0964", ok: "\u09a0\u09bf\u0995 \u0986\u099b\u09c7", language: "\u09ad\u09be\u09b7\u09be" },
    ta: { title: "{site} \u0b95\u0bc1\u0b95\u0bcd\u0b95\u0bc0\u0b95\u0bb3\u0bc8\u0baa\u0bcd \u0baa\u0baf\u0ba9\u0bcd\u0baa\u0b9f\u0bc1\u0ba4\u0bcd\u0ba4\u0bc1\u0b95\u0bbf\u0bb1\u0ba4\u0bc1", body: "\u0ba4\u0bc7\u0bb5\u0bc8\u0baf\u0bbe\u0ba9 \u0b95\u0bc1\u0b95\u0bcd\u0b95\u0bc0\u0b95\u0bb3\u0bcd \u0ba4\u0bb3\u0ba4\u0bcd\u0ba4\u0bc8 \u0b87\u0baf\u0b99\u0bcd\u0b95 \u0bb5\u0bc8\u0b95\u0bcd\u0b95\u0bbf\u0ba9\u0bcd\u0bb1\u0ba9. \u0b89\u0b99\u0bcd\u0b95\u0bb3\u0bcd \u0b85\u0ba9\u0bc1\u0bae\u0ba4\u0bbf\u0baf\u0bc1\u0b9f\u0ba9\u0bcd \u0b85\u0bae\u0bcd\u0b9a\u0b99\u0bcd\u0b95\u0bb3\u0bcd, \u0baa\u0b95\u0bc1\u0baa\u0bcd\u0baa\u0bbe\u0baf\u0bcd\u0bb5\u0bc1 \u0bae\u0bb1\u0bcd\u0bb1\u0bc1\u0bae\u0bcd \u0bb5\u0bbf\u0bb3\u0bae\u0bcd\u0baa\u0bb0\u0ba4\u0bcd\u0ba4\u0bbf\u0bb1\u0bcd\u0b95\u0bbe\u0b95 \u0bb5\u0bbf\u0bb0\u0bc1\u0baa\u0bcd\u0baa \u0b95\u0bc1\u0b95\u0bcd\u0b95\u0bc0\u0b95\u0bb3\u0bc8\u0baf\u0bc1\u0bae\u0bcd \u0baa\u0baf\u0ba9\u0bcd\u0baa\u0b9f\u0bc1\u0ba4\u0bcd\u0ba4\u0bc1\u0b95\u0bbf\u0bb1\u0bcb\u0bae\u0bcd.", reconsent: "\u0ba8\u0bc0\u0b99\u0bcd\u0b95\u0bb3\u0bcd \u0b95\u0b9f\u0bc8\u0b9a\u0bbf\u0baf\u0bbe\u0b95\u0ba4\u0bcd \u0ba4\u0bc7\u0bb0\u0bcd\u0ba8\u0bcd\u0ba4\u0bc6\u0b9f\u0bc1\u0ba4\u0bcd\u0ba4 \u0baa\u0bbf\u0bb1\u0b95\u0bc1 \u0b8e\u0b99\u0bcd\u0b95\u0bb3\u0bcd \u0b95\u0bc1\u0b95\u0bcd\u0b95\u0bc0 \u0ba4\u0b95\u0bb5\u0bb2\u0bcd \u0bae\u0bbe\u0bb1\u0bbf\u0baf\u0bc1\u0bb3\u0bcd\u0bb3\u0ba4\u0bc1. \u0b89\u0b99\u0bcd\u0b95\u0bb3\u0bcd \u0ba4\u0bc7\u0bb0\u0bcd\u0bb5\u0bc8 \u0bae\u0bc0\u0ba3\u0bcd\u0b9f\u0bc1\u0bae\u0bcd \u0baa\u0bbe\u0bb0\u0bcd\u0b95\u0bcd\u0b95\u0bb5\u0bc1\u0bae\u0bcd.", accept: "\u0b85\u0ba9\u0bc8\u0ba4\u0bcd\u0ba4\u0bc8\u0baf\u0bc1\u0bae\u0bcd \u0b8f\u0bb1\u0bcd\u0b95\u0bb5\u0bc1\u0bae\u0bcd", reject: "\u0b85\u0ba9\u0bc8\u0ba4\u0bcd\u0ba4\u0bc8\u0baf\u0bc1\u0bae\u0bcd \u0ba8\u0bbf\u0bb0\u0bbe\u0b95\u0bb0\u0bbf\u0b95\u0bcd\u0b95\u0bb5\u0bc1\u0bae\u0bcd", customize: "\u0ba4\u0ba9\u0bbf\u0baa\u0bcd\u0baa\u0baf\u0ba9\u0bbe\u0b95\u0bcd\u0b95\u0bb5\u0bc1\u0bae\u0bcd", save: "\u0bb5\u0bbf\u0bb0\u0bc1\u0baa\u0bcd\u0baa\u0b99\u0bcd\u0b95\u0bb3\u0bc8\u0b9a\u0bcd \u0b9a\u0bc7\u0bae\u0bbf\u0b95\u0bcd\u0b95\u0bb5\u0bc1\u0bae\u0bcd", preferences: "\u0b95\u0bc1\u0b95\u0bcd\u0b95\u0bc0 \u0bb5\u0bbf\u0bb0\u0bc1\u0baa\u0bcd\u0baa\u0b99\u0bcd\u0b95\u0bb3\u0bcd", privacy: "\u0ba4\u0ba9\u0bbf\u0baf\u0bc1\u0bb0\u0bbf\u0bae\u0bc8\u0b95\u0bcd \u0b95\u0bca\u0bb3\u0bcd\u0b95\u0bc8", optOutBody: "\u0b85\u0bae\u0bcd\u0b9a\u0b99\u0bcd\u0b95\u0bb3\u0bcd, \u0baa\u0b95\u0bc1\u0baa\u0bcd\u0baa\u0bbe\u0baf\u0bcd\u0bb5\u0bc1 \u0bae\u0bb1\u0bcd\u0bb1\u0bc1\u0bae\u0bcd \u0bb5\u0bbf\u0bb3\u0bae\u0bcd\u0baa\u0bb0\u0ba4\u0bcd\u0ba4\u0bbf\u0bb1\u0bcd\u0b95\u0bbe\u0b95 \u0b95\u0bc1\u0b95\u0bcd\u0b95\u0bc0\u0b95\u0bb3\u0bc8\u0baa\u0bcd \u0baa\u0baf\u0ba9\u0bcd\u0baa\u0b9f\u0bc1\u0ba4\u0bcd\u0ba4\u0bc1\u0b95\u0bbf\u0bb1\u0bcb\u0bae\u0bcd. \u0b89\u0b99\u0bcd\u0b95\u0bb3\u0bcd \u0ba4\u0ba9\u0bbf\u0baa\u0bcd\u0baa\u0b9f\u0bcd\u0b9f \u0ba4\u0b95\u0bb5\u0bb2\u0bc8 \u0bb5\u0bbf\u0bb1\u0bcd\u0baa\u0ba4\u0bbf\u0bb2\u0bbf\u0bb0\u0bc1\u0ba8\u0bcd\u0ba4\u0bc1 \u0b85\u0bb2\u0bcd\u0bb2\u0ba4\u0bc1 \u0baa\u0b95\u0bbf\u0bb0\u0bcd\u0bb5\u0ba4\u0bbf\u0bb2\u0bbf\u0bb0\u0bc1\u0ba8\u0bcd\u0ba4\u0bc1 \u0b8e\u0baa\u0bcd\u0baa\u0bcb\u0ba4\u0bc1 \u0bb5\u0bc7\u0ba3\u0bcd\u0b9f\u0bc1\u0bae\u0bbe\u0ba9\u0bbe\u0bb2\u0bc1\u0bae\u0bcd \u0bb5\u0bbf\u0bb2\u0b95\u0bb2\u0bbe\u0bae\u0bcd.", doNotSell: "\u0b8e\u0ba9\u0ba4\u0bc1 \u0ba4\u0ba9\u0bbf\u0baa\u0bcd\u0baa\u0b9f\u0bcd\u0b9f \u0ba4\u0b95\u0bb5\u0bb2\u0bc8 \u0bb5\u0bbf\u0bb1\u0bcd\u0b95\u0bb5\u0bcb \u0baa\u0b95\u0bbf\u0bb0\u0bb5\u0bcb \u0bb5\u0bc7\u0ba3\u0bcd\u0b9f\u0bbe\u0bae\u0bcd", noticeBody: "\u0b87\u0ba8\u0bcd\u0ba4\u0ba4\u0bcd \u0ba4\u0bb3\u0bae\u0bcd \u0b87\u0baf\u0b99\u0bcd\u0b95\u0bb5\u0bc1\u0bae\u0bcd \u0b89\u0b99\u0bcd\u0b95\u0bb3\u0bcd \u0b85\u0ba9\u0bc1\u0baa\u0bb5\u0ba4\u0bcd\u0ba4\u0bc8 \u0bae\u0bc7\u0bae\u0bcd\u0baa\u0b9f\u0bc1\u0ba4\u0bcd\u0ba4\u0bb5\u0bc1\u0bae\u0bcd \u0b95\u0bc1\u0b95\u0bcd\u0b95\u0bc0\u0b95\u0bb3\u0bc8\u0baa\u0bcd \u0baa\u0baf\u0ba9\u0bcd\u0baa\u0b9f\u0bc1\u0ba4\u0bcd\u0ba4\u0bc1\u0b95\u0bbf\u0bb1\u0ba4\u0bc1.", ok: "\u0b9a\u0bb0\u0bbf", language: "\u0bae\u0bca\u0bb4\u0bbf" },
    te: { title: "{site} \u0c15\u0c41\u0c15\u0c40\u0c32\u0c28\u0c41 \u0c09\u0c2a\u0c2f\u0c4b\u0c17\u0c3f\u0c38\u0c4d\u0c24\u0c41\u0c02\u0c26\u0c3f", body: "\u0c05\u0c35\u0c38\u0c30\u0c2e\u0c48\u0c28 \u0c15\u0c41\u0c15\u0c40\u0c32\u0c41 \u0c38\u0c48\u0c1f\u0c4d\u200c\u0c28\u0c41 \u0c2a\u0c28\u0c3f\u0c1a\u0c47\u0c38\u0c47\u0c32\u0c3e \u0c09\u0c02\u0c1a\u0c41\u0c24\u0c3e\u0c2f\u0c3f. \u0c2e\u0c40 \u0c05\u0c28\u0c41\u0c2e\u0c24\u0c3f\u0c24\u0c4b \u0c2b\u0c40\u0c1a\u0c30\u0c4d\u0c32\u0c41, \u0c35\u0c3f\u0c36\u0c4d\u0c32\u0c47\u0c37\u0c23 \u0c2e\u0c30\u0c3f\u0c2f\u0c41 \u0c2a\u0c4d\u0c30\u0c15\u0c1f\u0c28\u0c32 \u0c15\u0c4b\u0c38\u0c02 \u0c10\u0c1a\u0c4d\u0c1b\u0c3f\u0c15 \u0c15\u0c41\u0c15\u0c40\u0c32\u0c28\u0c41 \u0c15\u0c42\u0c21\u0c3e \u0c09\u0c2a\u0c2f\u0c4b\u0c17\u0c3f\u0c38\u0c4d\u0c24\u0c3e\u0c2e\u0c41.", reconsent: "\u0c2e\u0c40\u0c30\u0c41 \u0c1a\u0c3f\u0c35\u0c30\u0c3f\u0c38\u0c3e\u0c30\u0c3f \u0c0e\u0c02\u0c1a\u0c41\u0c15\u0c41\u0c28\u0c4d\u0c28 \u0c24\u0c30\u0c4d\u0c35\u0c3e\u0c24 \u0c2e\u0c3e \u0c15\u0c41\u0c15\u0c40 \u0c38\u0c2e\u0c3e\u0c1a\u0c3e\u0c30\u0c02 \u0c2e\u0c3e\u0c30\u0c3f\u0c02\u0c26\u0c3f. \u0c26\u0c2f\u0c1a\u0c47\u0c38\u0c3f \u0c2e\u0c40 \u0c0e\u0c02\u0c2a\u0c3f\u0c15\u0c28\u0c41 \u0c2e\u0c33\u0c4d\u0c32\u0c40 \u0c1a\u0c42\u0c21\u0c02\u0c21\u0c3f.", accept: "\u0c05\u0c28\u0c4d\u0c28\u0c40 \u0c05\u0c02\u0c17\u0c40\u0c15\u0c30\u0c3f\u0c02\u0c1a\u0c02\u0c21\u0c3f", reject: "\u0c05\u0c28\u0c4d\u0c28\u0c40 \u0c24\u0c3f\u0c30\u0c38\u0c4d\u0c15\u0c30\u0c3f\u0c02\u0c1a\u0c02\u0c21\u0c3f", customize: "\u0c05\u0c28\u0c41\u0c15\u0c42\u0c32\u0c40\u0c15\u0c30\u0c3f\u0c02\u0c1a\u0c02\u0c21\u0c3f", save: "\u0c2a\u0c4d\u0c30\u0c3e\u0c27\u0c3e\u0c28\u0c4d\u0c2f\u0c24\u0c32\u0c28\u0c41 \u0c38\u0c47\u0c35\u0c4d \u0c1a\u0c47\u0c2f\u0c02\u0c21\u0c3f", preferences: "\u0c15\u0c41\u0c15\u0c40 \u0c2a\u0c4d\u0c30\u0c3e\u0c27\u0c3e\u0c28\u0c4d\u0c2f\u0c24\u0c32\u0c41", privacy: "\u0c17\u0c4b\u0c2a\u0c4d\u0c2f\u0c24\u0c3e \u0c35\u0c3f\u0c27\u0c3e\u0c28\u0c02", optOutBody: "\u0c2b\u0c40\u0c1a\u0c30\u0c4d\u0c32\u0c41, \u0c35\u0c3f\u0c36\u0c4d\u0c32\u0c47\u0c37\u0c23 \u0c2e\u0c30\u0c3f\u0c2f\u0c41 \u0c2a\u0c4d\u0c30\u0c15\u0c1f\u0c28\u0c32 \u0c15\u0c4b\u0c38\u0c02 \u0c2e\u0c47\u0c2e\u0c41 \u0c15\u0c41\u0c15\u0c40\u0c32\u0c28\u0c41 \u0c09\u0c2a\u0c2f\u0c4b\u0c17\u0c3f\u0c38\u0c4d\u0c24\u0c3e\u0c2e\u0c41. \u0c2e\u0c40 \u0c35\u0c4d\u0c2f\u0c15\u0c4d\u0c24\u0c3f\u0c17\u0c24 \u0c38\u0c2e\u0c3e\u0c1a\u0c3e\u0c30\u0c3e\u0c28\u0c4d\u0c28\u0c3f \u0c05\u0c2e\u0c4d\u0c2e\u0c21\u0c02 \u0c32\u0c47\u0c26\u0c3e \u0c2a\u0c02\u0c1a\u0c41\u0c15\u0c4b\u0c35\u0c21\u0c02 \u0c28\u0c41\u0c02\u0c21\u0c3f \u0c2e\u0c40\u0c30\u0c41 \u0c0e\u0c2a\u0c4d\u0c2a\u0c41\u0c21\u0c48\u0c28\u0c3e \u0c35\u0c48\u0c26\u0c4a\u0c32\u0c17\u0c35\u0c1a\u0c4d\u0c1a\u0c41.", doNotSell: "\u0c28\u0c3e \u0c35\u0c4d\u0c2f\u0c15\u0c4d\u0c24\u0c3f\u0c17\u0c24 \u0c38\u0c2e\u0c3e\u0c1a\u0c3e\u0c30\u0c3e\u0c28\u0c4d\u0c28\u0c3f \u0c05\u0c2e\u0c4d\u0c2e\u0c35\u0c26\u0c4d\u0c26\u0c41 \u0c32\u0c47\u0c26\u0c3e \u0c2a\u0c02\u0c1a\u0c41\u0c15\u0c4b\u0c35\u0c26\u0c4d\u0c26\u0c41", noticeBody: "\u0c08 \u0c38\u0c48\u0c1f\u0c4d \u0c2a\u0c28\u0c3f\u0c1a\u0c47\u0c2f\u0c21\u0c3e\u0c28\u0c3f\u0c15\u0c3f \u0c2e\u0c30\u0c3f\u0c2f\u0c41 \u0c2e\u0c40 \u0c05\u0c28\u0c41\u0c2d\u0c35\u0c3e\u0c28\u0c4d\u0c28\u0c3f \u0c2e\u0c46\u0c30\u0c41\u0c17\u0c41\u0c2a\u0c30\u0c1a\u0c21\u0c3e\u0c28\u0c3f\u0c15\u0c3f \u0c15\u0c41\u0c15\u0c40\u0c32\u0c28\u0c41 \u0c09\u0c2a\u0c2f\u0c4b\u0c17\u0c3f\u0c38\u0c4d\u0c24\u0c41\u0c02\u0c26\u0c3f.", ok: "\u0c38\u0c30\u0c47", language: "\u0c2d\u0c3e\u0c37" },
    mr: { title: "{site} \u0915\u0941\u0915\u0940\u091c \u0935\u093e\u092a\u0930\u0924\u0947", body: "\u0906\u0935\u0936\u094d\u092f\u0915 \u0915\u0941\u0915\u0940\u091c \u0938\u093e\u0907\u091f \u091a\u093e\u0932\u0942 \u0920\u0947\u0935\u0924\u093e\u0924. \u0924\u0941\u092e\u091a\u094d\u092f\u093e \u092a\u0930\u0935\u093e\u0928\u0917\u0940\u0928\u0947 \u0906\u092e\u094d\u0939\u0940 \u0935\u0948\u0936\u093f\u0937\u094d\u091f\u094d\u092f\u0947, \u0935\u093f\u0936\u094d\u0932\u0947\u0937\u0923 \u0906\u0923\u093f \u091c\u093e\u0939\u093f\u0930\u093e\u0924\u0940\u0902\u0938\u093e\u0920\u0940 \u092a\u0930\u094d\u092f\u093e\u092f\u0940 \u0915\u0941\u0915\u0940\u091c\u0939\u0940 \u0935\u093e\u092a\u0930\u0924\u094b.", reconsent: "\u0924\u0941\u092e\u091a\u094d\u092f\u093e \u092e\u093e\u0917\u0940\u0932 \u0928\u093f\u0935\u0921\u0940\u0928\u0902\u0924\u0930 \u0906\u092e\u091a\u0940 \u0915\u0941\u0915\u0940 \u092e\u093e\u0939\u093f\u0924\u0940 \u092c\u0926\u0932\u0932\u0940 \u0906\u0939\u0947. \u0915\u0943\u092a\u092f\u093e \u0924\u0941\u092e\u091a\u0940 \u0928\u093f\u0935\u0921 \u092a\u0941\u0928\u094d\u0939\u093e \u092a\u093e\u0939\u093e.", accept: "\u0938\u0930\u094d\u0935 \u0938\u094d\u0935\u0940\u0915\u093e\u0930\u093e", reject: "\u0938\u0930\u094d\u0935 \u0928\u093e\u0915\u093e\u0930\u093e", customize: "\u0938\u093e\u0928\u0941\u0915\u0942\u0932\u093f\u0924 \u0915\u0930\u093e", save: "\u092a\u094d\u0930\u093e\u0927\u093e\u0928\u094d\u092f\u0947 \u091c\u0924\u0928 \u0915\u0930\u093e", preferences: "\u0915\u0941\u0915\u0940 \u092a\u094d\u0930\u093e\u0927\u093e\u0928\u094d\u092f\u0947", privacy: "\u0917\u094b\u092a\u0928\u0940\u092f\u0924\u093e \u0927\u094b\u0930\u0923", optOutBody: "\u0906\u092e\u094d\u0939\u0940 \u0935\u0948\u0936\u093f\u0937\u094d\u091f\u094d\u092f\u0947, \u0935\u093f\u0936\u094d\u0932\u0947\u0937\u0923 \u0906\u0923\u093f \u091c\u093e\u0939\u093f\u0930\u093e\u0924\u0940\u0902\u0938\u093e\u0920\u0940 \u0915\u0941\u0915\u0940\u091c \u0935\u093e\u092a\u0930\u0924\u094b. \u0924\u0941\u092e\u094d\u0939\u0940 \u0915\u0927\u0940\u0939\u0940 \u0924\u0941\u092e\u091a\u094d\u092f\u093e \u0935\u0948\u092f\u0915\u094d\u0924\u093f\u0915 \u092e\u093e\u0939\u093f\u0924\u0940\u091a\u094d\u092f\u093e \u0935\u093f\u0915\u094d\u0930\u0940 \u0915\u093f\u0902\u0935\u093e \u0936\u0947\u0905\u0930\u093f\u0902\u0917\u092e\u0927\u0942\u0928 \u092c\u093e\u0939\u0947\u0930 \u092a\u0921\u0942 \u0936\u0915\u0924\u093e.", doNotSell: "\u092e\u093e\u091d\u0940 \u0935\u0948\u092f\u0915\u094d\u0924\u093f\u0915 \u092e\u093e\u0939\u093f\u0924\u0940 \u0935\u093f\u0915\u0942 \u0915\u093f\u0902\u0935\u093e \u0936\u0947\u0905\u0930 \u0915\u0930\u0942 \u0928\u0915\u093e", noticeBody: "\u0939\u0940 \u0938\u093e\u0907\u091f \u091a\u093e\u0932\u0923\u094d\u092f\u093e\u0938\u093e\u0920\u0940 \u0906\u0923\u093f \u0924\u0941\u092e\u091a\u093e \u0905\u0928\u0941\u092d\u0935 \u0938\u0941\u0927\u093e\u0930\u0923\u094d\u092f\u093e\u0938\u093e\u0920\u0940 \u0915\u0941\u0915\u0940\u091c \u0935\u093e\u092a\u0930\u0924\u0947.", ok: "\u0920\u0940\u0915 \u0906\u0939\u0947", language: "\u092d\u093e\u0937\u093e" },
    gu: { title: "{site} \u0a95\u0ac2\u0a95\u0ac0\u0a9d\u0aa8\u0acb \u0a89\u0aaa\u0aaf\u0acb\u0a97 \u0a95\u0ab0\u0ac7 \u0a9b\u0ac7", body: "\u0a9c\u0ab0\u0ac2\u0ab0\u0ac0 \u0a95\u0ac2\u0a95\u0ac0\u0a9d \u0ab8\u0abe\u0a87\u0a9f\u0aa8\u0ac7 \u0a9a\u0abe\u0ab2\u0ac1 \u0ab0\u0abe\u0a96\u0ac7 \u0a9b\u0ac7. \u0aa4\u0aae\u0abe\u0ab0\u0ac0 \u0aaa\u0ab0\u0ab5\u0abe\u0aa8\u0a97\u0ac0\u0aa5\u0ac0 \u0a85\u0aae\u0ac7 \u0ab8\u0ac1\u0ab5\u0abf\u0aa7\u0abe\u0a93, \u0ab5\u0abf\u0ab6\u0acd\u0ab2\u0ac7\u0ab7\u0aa3 \u0a85\u0aa8\u0ac7 \u0a9c\u0abe\u0ab9\u0ac7\u0ab0\u0abe\u0aa4 \u0aae\u0abe\u0a9f\u0ac7 \u0ab5\u0ac8\u0a95\u0ab2\u0acd\u0aaa\u0abf\u0a95 \u0a95\u0ac2\u0a95\u0ac0\u0a9d\u0aa8\u0acb \u0aaa\u0aa3 \u0a89\u0aaa\u0aaf\u0acb\u0a97 \u0a95\u0ab0\u0ac0\u0a8f \u0a9b\u0ac0\u0a8f.", reconsent: "\u0aa4\u0aae\u0abe\u0ab0\u0ac0 \u0a9b\u0ac7\u0ab2\u0acd\u0ab2\u0ac0 \u0aaa\u0ab8\u0a82\u0aa6\u0a97\u0ac0 \u0aaa\u0a9b\u0ac0 \u0a85\u0aae\u0abe\u0ab0\u0ac0 \u0a95\u0ac2\u0a95\u0ac0 \u0aae\u0abe\u0ab9\u0abf\u0aa4\u0ac0 \u0aac\u0aa6\u0ab2\u0abe\u0a88 \u0a9b\u0ac7. \u0a95\u0ac3\u0aaa\u0abe \u0a95\u0ab0\u0ac0\u0aa8\u0ac7 \u0aa4\u0aae\u0abe\u0ab0\u0ac0 \u0aaa\u0ab8\u0a82\u0aa6\u0a97\u0ac0 \u0aab\u0ab0\u0ac0 \u0a9c\u0ac1\u0a93.", accept: "\u0aac\u0aa7\u0ac1\u0a82 \u0ab8\u0acd\u0ab5\u0ac0\u0a95\u0abe\u0ab0\u0acb", reject: "\u0aac\u0aa7\u0ac1\u0a82 \u0aa8\u0a95\u0abe\u0ab0\u0acb", customize: "\u0a95\u0ab8\u0acd\u0a9f\u0aae\u0abe\u0a87\u0a9d \u0a95\u0ab0\u0acb", save: "\u0aaa\u0ab8\u0a82\u0aa6\u0a97\u0ac0\u0a93 \u0ab8\u0abe\u0a9a\u0ab5\u0acb", preferences: "\u0a95\u0ac2\u0a95\u0ac0 \u0aaa\u0ab8\u0a82\u0aa6\u0a97\u0ac0\u0a93", privacy: "\u0a97\u0acb\u0aaa\u0aa8\u0ac0\u0aaf\u0aa4\u0abe \u0aa8\u0ac0\u0aa4\u0abf", optOutBody: "\u0a85\u0aae\u0ac7 \u0ab8\u0ac1\u0ab5\u0abf\u0aa7\u0abe\u0a93, \u0ab5\u0abf\u0ab6\u0acd\u0ab2\u0ac7\u0ab7\u0aa3 \u0a85\u0aa8\u0ac7 \u0a9c\u0abe\u0ab9\u0ac7\u0ab0\u0abe\u0aa4 \u0aae\u0abe\u0a9f\u0ac7 \u0a95\u0ac2\u0a95\u0ac0\u0a9d\u0aa8\u0acb \u0a89\u0aaa\u0aaf\u0acb\u0a97 \u0a95\u0ab0\u0ac0\u0a8f \u0a9b\u0ac0\u0a8f. \u0aa4\u0aae\u0ac7 \u0a97\u0aae\u0ac7 \u0aa4\u0acd\u0aaf\u0abe\u0ab0\u0ac7 \u0aa4\u0aae\u0abe\u0ab0\u0ac0 \u0ab5\u0acd\u0aaf\u0a95\u0acd\u0aa4\u0abf\u0a97\u0aa4 \u0aae\u0abe\u0ab9\u0abf\u0aa4\u0ac0\u0aa8\u0abe \u0ab5\u0ac7\u0a9a\u0abe\u0aa3 \u0a95\u0ac7 \u0ab6\u0ac7\u0ab0\u0abf\u0a82\u0a97\u0aae\u0abe\u0a82\u0aa5\u0ac0 \u0aac\u0ab9\u0abe\u0ab0 \u0aa8\u0ac0\u0a95\u0ab3\u0ac0 \u0ab6\u0a95\u0acb \u0a9b\u0acb.", doNotSell: "\u0aae\u0abe\u0ab0\u0ac0 \u0ab5\u0acd\u0aaf\u0a95\u0acd\u0aa4\u0abf\u0a97\u0aa4 \u0aae\u0abe\u0ab9\u0abf\u0aa4\u0ac0 \u0ab5\u0ac7\u0a9a\u0ab6\u0acb \u0a95\u0ac7 \u0ab6\u0ac7\u0ab0 \u0a95\u0ab0\u0ab6\u0acb \u0aa8\u0ab9\u0ac0\u0a82", noticeBody: "\u0a86 \u0ab8\u0abe\u0a87\u0a9f \u0a95\u0abe\u0aae \u0a95\u0ab0\u0ab5\u0abe \u0a85\u0aa8\u0ac7 \u0aa4\u0aae\u0abe\u0ab0\u0acb \u0a85\u0aa8\u0ac1\u0aad\u0ab5 \u0ab8\u0ac1\u0aa7\u0abe\u0ab0\u0ab5\u0abe \u0aae\u0abe\u0a9f\u0ac7 \u0a95\u0ac2\u0a95\u0ac0\u0a9d\u0aa8\u0acb \u0a89\u0aaa\u0aaf\u0acb\u0a97 \u0a95\u0ab0\u0ac7 \u0a9b\u0ac7.", ok: "\u0aac\u0ab0\u0abe\u0aac\u0ab0", language: "\u0aad\u0abe\u0ab7\u0abe" },
    kn: { title: "{site} \u0c95\u0cc1\u0c95\u0cc0\u0c97\u0cb3\u0ca8\u0ccd\u0ca8\u0cc1 \u0cac\u0cb3\u0cb8\u0cc1\u0ca4\u0ccd\u0ca4\u0ca6\u0cc6", body: "\u0c85\u0c97\u0ca4\u0ccd\u0caf \u0c95\u0cc1\u0c95\u0cc0\u0c97\u0cb3\u0cc1 \u0cb8\u0cc8\u0c9f\u0ccd \u0c95\u0cbe\u0cb0\u0ccd\u0caf\u0ca8\u0cbf\u0cb0\u0ccd\u0cb5\u0cb9\u0cbf\u0cb8\u0cc1\u0cb5\u0c82\u0ca4\u0cc6 \u0cae\u0cbe\u0ca1\u0cc1\u0ca4\u0ccd\u0ca4\u0cb5\u0cc6. \u0ca8\u0cbf\u0cae\u0ccd\u0cae \u0c85\u0ca8\u0cc1\u0cae\u0ca4\u0cbf\u0caf\u0cca\u0c82\u0ca6\u0cbf\u0c97\u0cc6 \u0cb5\u0cc8\u0cb6\u0cbf\u0cb7\u0ccd\u0c9f\u0ccd\u0caf\u0c97\u0cb3\u0cc1, \u0cb5\u0cbf\u0cb6\u0ccd\u0cb2\u0cc7\u0cb7\u0ca3\u0cc6 \u0cae\u0ca4\u0ccd\u0ca4\u0cc1 \u0c9c\u0cbe\u0cb9\u0cc0\u0cb0\u0cbe\u0ca4\u0cbf\u0c97\u0cbe\u0c97\u0cbf \u0c90\u0c9a\u0ccd\u0c9b\u0cbf\u0c95 \u0c95\u0cc1\u0c95\u0cc0\u0c97\u0cb3\u0ca8\u0ccd\u0ca8\u0cc2 \u0cac\u0cb3\u0cb8\u0cc1\u0ca4\u0ccd\u0ca4\u0cc7\u0cb5\u0cc6.", reconsent: "\u0ca8\u0cc0\u0cb5\u0cc1 \u0c95\u0cca\u0ca8\u0cc6\u0caf \u0cac\u0cbe\u0cb0\u0cbf \u0c86\u0caf\u0ccd\u0c95\u0cc6 \u0cae\u0cbe\u0ca1\u0cbf\u0ca6 \u0ca8\u0c82\u0ca4\u0cb0 \u0ca8\u0cae\u0ccd\u0cae \u0c95\u0cc1\u0c95\u0cc0 \u0cae\u0cbe\u0cb9\u0cbf\u0ca4\u0cbf \u0cac\u0ca6\u0cb2\u0cbe\u0c97\u0cbf\u0ca6\u0cc6. \u0ca6\u0caf\u0cb5\u0cbf\u0c9f\u0ccd\u0c9f\u0cc1 \u0ca8\u0cbf\u0cae\u0ccd\u0cae \u0c86\u0caf\u0ccd\u0c95\u0cc6\u0caf\u0ca8\u0ccd\u0ca8\u0cc1 \u0cae\u0ca4\u0ccd\u0ca4\u0cc6 \u0ca8\u0ccb\u0ca1\u0cbf.", accept: "\u0c8e\u0cb2\u0ccd\u0cb2\u0cb5\u0ca8\u0ccd\u0ca8\u0cc2 \u0cb8\u0ccd\u0cb5\u0cc0\u0c95\u0cb0\u0cbf\u0cb8\u0cbf", reject: "\u0c8e\u0cb2\u0ccd\u0cb2\u0cb5\u0ca8\u0ccd\u0ca8\u0cc2 \u0ca4\u0cbf\u0cb0\u0cb8\u0ccd\u0c95\u0cb0\u0cbf\u0cb8\u0cbf", customize: "\u0c95\u0cb8\u0ccd\u0c9f\u0cae\u0cc8\u0cb8\u0ccd \u0cae\u0cbe\u0ca1\u0cbf", save: "\u0c86\u0ca6\u0ccd\u0caf\u0ca4\u0cc6\u0c97\u0cb3\u0ca8\u0ccd\u0ca8\u0cc1 \u0c89\u0cb3\u0cbf\u0cb8\u0cbf", preferences: "\u0c95\u0cc1\u0c95\u0cc0 \u0c86\u0ca6\u0ccd\u0caf\u0ca4\u0cc6\u0c97\u0cb3\u0cc1", privacy: "\u0c97\u0ccc\u0caa\u0ccd\u0caf\u0ca4\u0cbe \u0ca8\u0cc0\u0ca4\u0cbf", optOutBody: "\u0cb5\u0cc8\u0cb6\u0cbf\u0cb7\u0ccd\u0c9f\u0ccd\u0caf\u0c97\u0cb3\u0cc1, \u0cb5\u0cbf\u0cb6\u0ccd\u0cb2\u0cc7\u0cb7\u0ca3\u0cc6 \u0cae\u0ca4\u0ccd\u0ca4\u0cc1 \u0c9c\u0cbe\u0cb9\u0cc0\u0cb0\u0cbe\u0ca4\u0cbf\u0c97\u0cbe\u0c97\u0cbf \u0ca8\u0cbe\u0cb5\u0cc1 \u0c95\u0cc1\u0c95\u0cc0\u0c97\u0cb3\u0ca8\u0ccd\u0ca8\u0cc1 \u0cac\u0cb3\u0cb8\u0cc1\u0ca4\u0ccd\u0ca4\u0cc7\u0cb5\u0cc6. \u0ca8\u0cbf\u0cae\u0ccd\u0cae \u0cb5\u0cc8\u0caf\u0c95\u0ccd\u0ca4\u0cbf\u0c95 \u0cae\u0cbe\u0cb9\u0cbf\u0ca4\u0cbf\u0caf \u0cae\u0cbe\u0cb0\u0cbe\u0c9f \u0c85\u0ca5\u0cb5\u0cbe \u0cb9\u0c82\u0c9a\u0cbf\u0c95\u0cc6\u0caf\u0cbf\u0c82\u0ca6 \u0ca8\u0cc0\u0cb5\u0cc1 \u0caf\u0cbe\u0cb5\u0cbe\u0c97 \u0cac\u0cc7\u0c95\u0cbe\u0ca6\u0cb0\u0cc2 \u0cb9\u0cca\u0cb0\u0c97\u0cc1\u0cb3\u0cbf\u0caf\u0cac\u0cb9\u0cc1\u0ca6\u0cc1.", doNotSell: "\u0ca8\u0ca8\u0ccd\u0ca8 \u0cb5\u0cc8\u0caf\u0c95\u0ccd\u0ca4\u0cbf\u0c95 \u0cae\u0cbe\u0cb9\u0cbf\u0ca4\u0cbf\u0caf\u0ca8\u0ccd\u0ca8\u0cc1 \u0cae\u0cbe\u0cb0\u0cbe\u0c9f \u0cae\u0cbe\u0ca1\u0cac\u0cc7\u0ca1\u0cbf \u0c85\u0ca5\u0cb5\u0cbe \u0cb9\u0c82\u0c9a\u0cbf\u0c95\u0cca\u0cb3\u0ccd\u0cb3\u0cac\u0cc7\u0ca1\u0cbf", noticeBody: "\u0c88 \u0cb8\u0cc8\u0c9f\u0ccd \u0c95\u0cbe\u0cb0\u0ccd\u0caf\u0ca8\u0cbf\u0cb0\u0ccd\u0cb5\u0cb9\u0cbf\u0cb8\u0cb2\u0cc1 \u0cae\u0ca4\u0ccd\u0ca4\u0cc1 \u0ca8\u0cbf\u0cae\u0ccd\u0cae \u0c85\u0ca8\u0cc1\u0cad\u0cb5\u0cb5\u0ca8\u0ccd\u0ca8\u0cc1 \u0cb8\u0cc1\u0ca7\u0cbe\u0cb0\u0cbf\u0cb8\u0cb2\u0cc1 \u0c95\u0cc1\u0c95\u0cc0\u0c97\u0cb3\u0ca8\u0ccd\u0ca8\u0cc1 \u0cac\u0cb3\u0cb8\u0cc1\u0ca4\u0ccd\u0ca4\u0ca6\u0cc6.", ok: "\u0cb8\u0cb0\u0cbf", language: "\u0cad\u0cbe\u0cb7\u0cc6" },
    ml: { title: "{site} \u0d15\u0d41\u0d15\u0d4d\u0d15\u0d3f\u0d15\u0d7e \u0d09\u0d2a\u0d2f\u0d4b\u0d17\u0d3f\u0d15\u0d4d\u0d15\u0d41\u0d28\u0d4d\u0d28\u0d41", body: "\u0d06\u0d35\u0d36\u0d4d\u0d2f\u0d2e\u0d3e\u0d2f \u0d15\u0d41\u0d15\u0d4d\u0d15\u0d3f\u0d15\u0d7e \u0d38\u0d48\u0d31\u0d4d\u0d31\u0d4d \u0d2a\u0d4d\u0d30\u0d35\u0d7c\u0d24\u0d4d\u0d24\u0d3f\u0d15\u0d4d\u0d15\u0d3e\u0d7b \u0d38\u0d39\u0d3e\u0d2f\u0d3f\u0d15\u0d4d\u0d15\u0d41\u0d28\u0d4d\u0d28\u0d41. \u0d28\u0d3f\u0d19\u0d4d\u0d19\u0d33\u0d41\u0d1f\u0d46 \u0d05\u0d28\u0d41\u0d2e\u0d24\u0d3f\u0d2f\u0d4b\u0d1f\u0d46 \u0d2b\u0d40\u0d1a\u0d4d\u0d1a\u0d31\u0d41\u0d15\u0d7e, \u0d35\u0d3f\u0d36\u0d15\u0d32\u0d28\u0d02, \u0d2a\u0d30\u0d38\u0d4d\u0d2f\u0d02 \u0d0e\u0d28\u0d4d\u0d28\u0d3f\u0d35\u0d2f\u0d4d\u0d15\u0d4d\u0d15\u0d3e\u0d2f\u0d3f \u0d13\u0d2a\u0d4d\u0d37\u0d23\u0d7d \u0d15\u0d41\u0d15\u0d4d\u0d15\u0d3f\u0d15\u0d33\u0d41\u0d02 \u0d1e\u0d19\u0d4d\u0d19\u0d7e \u0d09\u0d2a\u0d2f\u0d4b\u0d17\u0d3f\u0d15\u0d4d\u0d15\u0d41\u0d28\u0d4d\u0d28\u0d41.", reconsent: "\u0d28\u0d3f\u0d19\u0d4d\u0d19\u0d7e \u0d05\u0d35\u0d38\u0d3e\u0d28\u0d02 \u0d24\u0d3f\u0d30\u0d1e\u0d4d\u0d1e\u0d46\u0d1f\u0d41\u0d24\u0d4d\u0d24\u0d24\u0d3f\u0d28\u0d41\u0d36\u0d47\u0d37\u0d02 \u0d1e\u0d19\u0d4d\u0d19\u0d33\u0d41\u0d1f\u0d46 \u0d15\u0d41\u0d15\u0d4d\u0d15\u0d3f \u0d35\u0d3f\u0d35\u0d30\u0d19\u0d4d\u0d19\u0d7e \u0d2e\u0d3e\u0d31\u0d3f. \u0d26\u0d2f\u0d35\u0d3e\u0d2f\u0d3f \u0d28\u0d3f\u0d19\u0d4d\u0d19\u0d33\u0d41\u0d1f\u0d46 \u0d24\u0d3f\u0d30\u0d1e\u0d4d\u0d1e\u0d46\u0d1f\u0d41\u0d2a\u0d4d\u0d2a\u0d4d \u0d35\u0d40\u0d23\u0d4d\u0d1f\u0d41\u0d02 \u0d2a\u0d30\u0d3f\u0d36\u0d4b\u0d27\u0d3f\u0d15\u0d4d\u0d15\u0d41\u0d15.", accept: "\u0d0e\u0d32\u0d4d\u0d32\u0d3e\u0d02 \u0d38\u0d4d\u0d35\u0d40\u0d15\u0d30\u0d3f\u0d15\u0d4d\u0d15\u0d41\u0d15", reject: "\u0d0e\u0d32\u0d4d\u0d32\u0d3e\u0d02 \u0d28\u0d3f\u0d30\u0d38\u0d3f\u0d15\u0d4d\u0d15\u0d41\u0d15", customize: "\u0d07\u0d37\u0d4d\u0d1f\u0d3e\u0d28\u0d41\u0d38\u0d43\u0d24\u0d2e\u0d3e\u0d15\u0d4d\u0d15\u0d41\u0d15", save: "\u0d2e\u0d41\u0d7b\u0d17\u0d23\u0d28\u0d15\u0d7e \u0d38\u0d02\u0d30\u0d15\u0d4d\u0d37\u0d3f\u0d15\u0d4d\u0d15\u0d41\u0d15", preferences: "\u0d15\u0d41\u0d15\u0d4d\u0d15\u0d3f \u0d2e\u0d41\u0d7b\u0d17\u0d23\u0d28\u0d15\u0d7e", privacy: "\u0d38\u0d4d\u0d35\u0d15\u0d3e\u0d30\u0d4d\u0d2f\u0d24\u0d3e \u0d28\u0d2f\u0d02", optOutBody: "\u0d2b\u0d40\u0d1a\u0d4d\u0d1a\u0d31\u0d41\u0d15\u0d7e, \u0d35\u0d3f\u0d36\u0d15\u0d32\u0d28\u0d02, \u0d2a\u0d30\u0d38\u0d4d\u0d2f\u0d02 \u0d0e\u0d28\u0d4d\u0d28\u0d3f\u0d35\u0d2f\u0d4d\u0d15\u0d4d\u0d15\u0d3e\u0d2f\u0d3f \u0d1e\u0d19\u0d4d\u0d19\u0d7e \u0d15\u0d41\u0d15\u0d4d\u0d15\u0d3f\u0d15\u0d7e \u0d09\u0d2a\u0d2f\u0d4b\u0d17\u0d3f\u0d15\u0d4d\u0d15\u0d41\u0d28\u0d4d\u0d28\u0d41. \u0d28\u0d3f\u0d19\u0d4d\u0d19\u0d33\u0d41\u0d1f\u0d46 \u0d35\u0d4d\u0d2f\u0d15\u0d4d\u0d24\u0d3f\u0d17\u0d24 \u0d35\u0d3f\u0d35\u0d30\u0d19\u0d4d\u0d19\u0d7e \u0d35\u0d3f\u0d7d\u0d15\u0d4d\u0d15\u0d41\u0d28\u0d4d\u0d28\u0d24\u0d3f\u0d7d \u0d28\u0d3f\u0d28\u0d4d\u0d28\u0d4b \u0d2a\u0d19\u0d4d\u0d15\u0d3f\u0d1f\u0d41\u0d28\u0d4d\u0d28\u0d24\u0d3f\u0d7d \u0d28\u0d3f\u0d28\u0d4d\u0d28\u0d4b \u0d0e\u0d2a\u0d4d\u0d2a\u0d4b\u0d7e \u0d35\u0d47\u0d23\u0d2e\u0d46\u0d19\u0d4d\u0d15\u0d3f\u0d32\u0d41\u0d02 \u0d12\u0d34\u0d3f\u0d35\u0d3e\u0d15\u0d3e\u0d02.", doNotSell: "\u0d0e\u0d28\u0d4d\u0d31\u0d46 \u0d35\u0d4d\u0d2f\u0d15\u0d4d\u0d24\u0d3f\u0d17\u0d24 \u0d35\u0d3f\u0d35\u0d30\u0d19\u0d4d\u0d19\u0d7e \u0d35\u0d3f\u0d7d\u0d15\u0d4d\u0d15\u0d41\u0d15\u0d2f\u0d4b \u0d2a\u0d19\u0d4d\u0d15\u0d3f\u0d1f\u0d41\u0d15\u0d2f\u0d4b \u0d1a\u0d46\u0d2f\u0d4d\u0d2f\u0d30\u0d41\u0d24\u0d4d", noticeBody: "\u0d08 \u0d38\u0d48\u0d31\u0d4d\u0d31\u0d4d \u0d2a\u0d4d\u0d30\u0d35\u0d7c\u0d24\u0d4d\u0d24\u0d3f\u0d15\u0d4d\u0d15\u0d3e\u0d28\u0d41\u0d02 \u0d28\u0d3f\u0d19\u0d4d\u0d19\u0d33\u0d41\u0d1f\u0d46 \u0d05\u0d28\u0d41\u0d2d\u0d35\u0d02 \u0d2e\u0d46\u0d1a\u0d4d\u0d1a\u0d2a\u0d4d\u0d2a\u0d46\u0d1f\u0d41\u0d24\u0d4d\u0d24\u0d3e\u0d28\u0d41\u0d02 \u0d15\u0d41\u0d15\u0d4d\u0d15\u0d3f\u0d15\u0d7e \u0d09\u0d2a\u0d2f\u0d4b\u0d17\u0d3f\u0d15\u0d4d\u0d15\u0d41\u0d28\u0d4d\u0d28\u0d41.", ok: "\u0d36\u0d30\u0d3f", language: "\u0d2d\u0d3e\u0d37" },
    fr: { title: "{site} utilise des cookies", body: "Les cookies n\u00e9cessaires font fonctionner le site. Avec votre accord, nous utilisons aussi des cookies facultatifs pour des fonctionnalit\u00e9s, des statistiques et la publicit\u00e9.", reconsent: "Nos informations sur les cookies ont chang\u00e9 depuis votre dernier choix. Merci de le v\u00e9rifier.", accept: "Tout accepter", reject: "Tout refuser", customize: "Personnaliser", save: "Enregistrer mes choix", preferences: "Pr\u00e9f\u00e9rences de cookies", privacy: "Politique de confidentialit\u00e9", optOutBody: "Nous utilisons des cookies pour des fonctionnalit\u00e9s, des statistiques et la publicit\u00e9. Vous pouvez \u00e0 tout moment refuser la vente ou le partage de vos donn\u00e9es personnelles.", doNotSell: "Ne pas vendre ni partager mes donn\u00e9es personnelles", noticeBody: "Ce site utilise des cookies pour fonctionner et am\u00e9liorer votre exp\u00e9rience.", ok: "OK", language: "Langue" },
    de: { title: "{site} verwendet Cookies", body: "Notwendige Cookies halten die Website am Laufen. Mit Ihrer Einwilligung verwenden wir auch optionale Cookies f\u00fcr Funktionen, Statistik und Werbung.", reconsent: "Unsere Cookie-Informationen haben sich seit Ihrer letzten Auswahl ge\u00e4ndert. Bitte pr\u00fcfen Sie Ihre Auswahl.", accept: "Alle akzeptieren", reject: "Alle ablehnen", customize: "Anpassen", save: "Auswahl speichern", preferences: "Cookie-Einstellungen", privacy: "Datenschutzerkl\u00e4rung", optOutBody: "Wir verwenden Cookies f\u00fcr Funktionen, Statistik und Werbung. Sie k\u00f6nnen dem Verkauf oder der Weitergabe Ihrer personenbezogenen Daten jederzeit widersprechen.", doNotSell: "Meine personenbezogenen Daten nicht verkaufen oder weitergeben", noticeBody: "Diese Website verwendet Cookies, um zu funktionieren und Ihr Erlebnis zu verbessern.", ok: "OK", language: "Sprache" },
    es: { title: "{site} utiliza cookies", body: "Las cookies necesarias hacen que el sitio funcione. Con tu permiso tambi\u00e9n usamos cookies opcionales para funciones, estad\u00edsticas y publicidad.", reconsent: "Nuestra informaci\u00f3n sobre cookies ha cambiado desde tu \u00faltima elecci\u00f3n. Rev\u00edsala, por favor.", accept: "Aceptar todo", reject: "Rechazar todo", customize: "Personalizar", save: "Guardar preferencias", preferences: "Preferencias de cookies", privacy: "Pol\u00edtica de privacidad", optOutBody: "Usamos cookies para funciones, estad\u00edsticas y publicidad. Puedes oponerte en cualquier momento a la venta o cesi\u00f3n de tus datos personales.", doNotSell: "No vender ni compartir mis datos personales", noticeBody: "Este sitio usa cookies para funcionar y mejorar tu experiencia.", ok: "Aceptar", language: "Idioma" },
    it: { title: "{site} utilizza i cookie", body: "I cookie necessari fanno funzionare il sito. Con il tuo consenso usiamo anche cookie facoltativi per funzionalit\u00e0, statistiche e pubblicit\u00e0.", reconsent: "Le nostre informazioni sui cookie sono cambiate dalla tua ultima scelta. Controllala, per favore.", accept: "Accetta tutto", reject: "Rifiuta tutto", customize: "Personalizza", save: "Salva preferenze", preferences: "Preferenze sui cookie", privacy: "Informativa sulla privacy", optOutBody: "Usiamo cookie per funzionalit\u00e0, statistiche e pubblicit\u00e0. Puoi opporti in qualsiasi momento alla vendita o condivisione dei tuoi dati personali.", doNotSell: "Non vendere n\u00e9 condividere i miei dati personali", noticeBody: "Questo sito usa i cookie per funzionare e migliorare la tua esperienza.", ok: "OK", language: "Lingua" },
    nl: { title: "{site} gebruikt cookies", body: "Noodzakelijke cookies laten de website werken. Met je toestemming gebruiken we ook optionele cookies voor functies, statistieken en advertenties.", reconsent: "Onze cookie-informatie is veranderd sinds je laatste keuze. Bekijk je keuze opnieuw.", accept: "Alles accepteren", reject: "Alles weigeren", customize: "Aanpassen", save: "Voorkeuren opslaan", preferences: "Cookievoorkeuren", privacy: "Privacybeleid", optOutBody: "We gebruiken cookies voor functies, statistieken en advertenties. Je kunt op elk moment bezwaar maken tegen de verkoop of het delen van je persoonsgegevens.", doNotSell: "Mijn persoonsgegevens niet verkopen of delen", noticeBody: "Deze website gebruikt cookies om te werken en je ervaring te verbeteren.", ok: "OK", language: "Taal" },
    pt: { title: "{site} utiliza cookies", body: "Os cookies necess\u00e1rios mant\u00eam o site a funcionar. Com a sua autoriza\u00e7\u00e3o, tamb\u00e9m usamos cookies opcionais para funcionalidades, estat\u00edsticas e publicidade.", reconsent: "As nossas informa\u00e7\u00f5es sobre cookies mudaram desde a sua \u00faltima escolha. Reveja-a, por favor.", accept: "Aceitar tudo", reject: "Rejeitar tudo", customize: "Personalizar", save: "Guardar prefer\u00eancias", preferences: "Prefer\u00eancias de cookies", privacy: "Pol\u00edtica de privacidade", optOutBody: "Usamos cookies para funcionalidades, estat\u00edsticas e publicidade. Pode opor-se a qualquer momento \u00e0 venda ou partilha dos seus dados pessoais.", doNotSell: "N\u00e3o vender nem partilhar os meus dados pessoais", noticeBody: "Este site usa cookies para funcionar e melhorar a sua experi\u00eancia.", ok: "OK", language: "Idioma" },
    pl: { title: "{site} u\u017cywa plik\u00f3w cookie", body: "Niezb\u0119dne pliki cookie zapewniaj\u0105 dzia\u0142anie strony. Za Twoj\u0105 zgod\u0105 u\u017cywamy te\u017c opcjonalnych plik\u00f3w cookie do funkcji, statystyk i reklam.", reconsent: "Nasze informacje o plikach cookie zmieni\u0142y si\u0119 od Twojego ostatniego wyboru. Sprawd\u017a go ponownie.", accept: "Zaakceptuj wszystkie", reject: "Odrzu\u0107 wszystkie", customize: "Dostosuj", save: "Zapisz preferencje", preferences: "Preferencje plik\u00f3w cookie", privacy: "Polityka prywatno\u015bci", optOutBody: "U\u017cywamy plik\u00f3w cookie do funkcji, statystyk i reklam. W ka\u017cdej chwili mo\u017cesz sprzeciwi\u0107 si\u0119 sprzeda\u017cy lub udost\u0119pnianiu swoich danych osobowych.", doNotSell: "Nie sprzedawaj ani nie udost\u0119pniaj moich danych osobowych", noticeBody: "Ta strona u\u017cywa plik\u00f3w cookie, aby dzia\u0142a\u0107 i poprawia\u0107 Twoje wra\u017cenia.", ok: "OK", language: "J\u0119zyk" },
};
const LANGUAGE_NAMES = {
    en: "English", hi: "\u0939\u093f\u0928\u094d\u0926\u0940", bn: "\u09ac\u09be\u0982\u09b2\u09be", ta: "\u0ba4\u0bae\u0bbf\u0bb4\u0bcd", te: "\u0c24\u0c46\u0c32\u0c41\u0c17\u0c41", mr: "\u092e\u0930\u093e\u0920\u0940", gu: "\u0a97\u0ac1\u0a9c\u0ab0\u0abe\u0aa4\u0ac0", kn: "\u0c95\u0ca8\u0ccd\u0ca8\u0ca1", ml: "\u0d2e\u0d32\u0d2f\u0d3e\u0d33\u0d02",
    fr: "Fran\u00e7ais", de: "Deutsch", es: "Espa\u00f1ol", it: "Italiano", nl: "Nederlands", pt: "Portugu\u00eas", pl: "Polski",
};
const EU_ZONES = /^Europe\/(Amsterdam|Athens|Berlin|Bratislava|Brussels|Bucharest|Budapest|Busingen|Copenhagen|Dublin|Helsinki|Lisbon|Ljubljana|Luxembourg|Madrid|Malta|Mariehamn|Monaco|Oslo|Paris|Prague|Riga|Rome|San_Marino|Sofia|Stockholm|Tallinn|Vaduz|Vatican|Vienna|Vilnius|Warsaw|Zagreb|Zurich)$|^Atlantic\/(Azores|Madeira|Canary|Reykjavik)$|^Asia\/(Nicosia|Famagusta)$/;
/** California's time zone is shared with WA, OR and NV, so "US-CA" from the time zone means "US Pacific". */
function detectRegion() {
    const forced = globalThis.ConsentOSRegion;
    if (forced && REGIONS.includes(forced))
        return forced;
    if (forced) {
        const c = forced.toUpperCase();
        if (c === "IN")
            return "IN";
        if (c === "GB" || c === "UK")
            return "UK";
        if (/^(AT|BE|BG|HR|CY|CZ|DK|EE|FI|FR|DE|GR|HU|IE|IT|LV|LT|LU|MT|NL|PL|PT|RO|SK|SI|ES|SE|IS|LI|NO|CH)$/.test(c))
            return "EU";
        if (c === "US-CA")
            return "US-CA";
        if (c === "US" || c.startsWith("US-"))
            return "US";
        return "OTHER";
    }
    let tz = "";
    try {
        tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
    }
    catch { /* old browser */ }
    if (tz === "Asia/Kolkata" || tz === "Asia/Calcutta")
        return "IN";
    if (tz === "Europe/London" || tz === "Europe/Belfast" || tz === "Europe/Guernsey" || tz === "Europe/Jersey" || tz === "Europe/Isle_of_Man")
        return "UK";
    if (EU_ZONES.test(tz))
        return "EU";
    if (tz === "America/Los_Angeles")
        return "US-CA";
    if (/^America\/(New_York|Chicago|Denver|Phoenix|Anchorage|Detroit|Boise|Indiana\/|Kentucky\/|North_Dakota\/|Menominee)|^Pacific\/Honolulu$/.test(tz))
        return "US";
    return "OTHER";
}
function ruleFor(settings, region) {
    return { ...DEFAULT_RULES[region], ...(settings?.rules?.[region] ?? {}) };
}
function gpcOn() {
    return globalThis.navigator?.globalPrivacyControl === true;
}
/**
 * What runs before the visitor chooses. OPT_IN: nothing optional. OPT_OUT and NOTICE: everything, except
 * advertising (sale/sharing) when the browser sends the GPC signal and the rule honours it.
 */
function impliedConsent(rule) {
    if (rule.mode === "OPT_IN")
        return null;
    const ads = !(rule.honorGpc && gpcOn());
    return { FUNCTIONAL: true, ANALYTICS: true, ADVERTISING: ads };
}
function enabledLanguages(settings) {
    const list = (settings?.languages ?? ["en"]).filter((l) => !!BUILTIN_TEXTS[l] || !!settings?.texts?.[l]);
    return list.length ? list : ["en"];
}
function pickLanguage(settings, rule, stored) {
    const enabled = enabledLanguages(settings);
    if (stored && enabled.includes(stored))
        return stored;
    const nav = globalThis.navigator;
    for (const l of nav?.languages ?? [nav?.language ?? ""]) {
        const base = String(l).toLowerCase().split("-")[0];
        if (enabled.includes(base))
            return base;
    }
    if (rule.language && enabled.includes(rule.language))
        return rule.language;
    return enabled[0];
}
function textsFor(settings, lang, site) {
    const base = BUILTIN_TEXTS[lang] ?? BUILTIN_TEXTS.en;
    const own = settings?.texts?.[lang] ?? {};
    const out = { ...BUILTIN_TEXTS.en, ...base };
    for (const [k, v] of Object.entries(own))
        if (typeof v === "string" && v.trim())
            out[k] = v;
    for (const k of Object.keys(out))
        out[k] = out[k].split("{site}").join(site);
    return out;
}
function designFor(settings) {
    const d = { ...DEFAULT_DESIGN, ...(settings?.design ?? {}) };
    const color = (v, fallback) => (typeof v === "string" && /^#[0-9a-f]{3,8}$/i.test(v) ? v : fallback);
    return {
        layout: ["bar", "box", "modal"].includes(d.layout) ? d.layout : "box",
        background: color(d.background, DEFAULT_DESIGN.background), text: color(d.text, DEFAULT_DESIGN.text),
        accent: color(d.accent, DEFAULT_DESIGN.accent), accentText: color(d.accentText, DEFAULT_DESIGN.accentText), border: color(d.border, DEFAULT_DESIGN.border),
        radius: Math.max(0, Math.min(32, Number(d.radius) || 0)), font: d.font === "inherit" ? "inherit" : "system",
    };
}
/** Inline styles for the banner container, per layout. */
function containerStyle(d) {
    const font = d.font === "inherit" ? "font:inherit;font-size:14px;line-height:1.5" : "font:14px/1.5 system-ui,-apple-system,'Segoe UI',Roboto,'Noto Sans',sans-serif";
    const common = `position:fixed;z-index:2147483000;background:${d.background};color:${d.text};border:1px solid ${d.border};box-shadow:0 18px 60px #0006;${font};max-height:80vh;overflow:auto;box-sizing:border-box`;
    if (d.layout === "bar")
        return `${common};left:0;right:0;bottom:0;padding:18px 24px;border-radius:${d.radius}px ${d.radius}px 0 0`;
    if (d.layout === "modal")
        return `${common};left:50%;top:50%;transform:translate(-50%,-50%);width:min(560px,calc(100vw - 32px));padding:24px;border-radius:${d.radius}px`;
    return `${common};left:16px;right:16px;bottom:16px;max-width:720px;margin:auto;padding:22px;border-radius:${d.radius}px`;
}
function buttonStyle(d, primary) {
    const r = Math.min(d.radius, 12);
    return primary
        ? `padding:9px 14px;border-radius:${r}px;border:1px solid ${d.accent};background:${d.accent};color:${d.accentText};cursor:pointer;font:inherit;font-weight:600`
        : `padding:9px 14px;border-radius:${r}px;border:1px solid ${d.border};background:transparent;color:${d.text};cursor:pointer;font:inherit`;
}

// ---- consentos.js



const VERSION = "0.4.0";
const CATEGORIES = ["FUNCTIONAL", "ANALYTICS", "ADVERTISING"];
const LABEL = {
    NECESSARY: "Necessary", FUNCTIONAL: "Functional", ANALYTICS: "Analytics", ADVERTISING: "Advertising", UNCLASSIFIED: "Other",
};
const NONE = { FUNCTIONAL: false, ANALYTICS: false, ADVERTISING: false };
const isCategory = (value) => !!value && CATEGORIES.includes(value);
const randomSubject = () => {
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
};
/**
 * ConsentOS browser SDK. It deliberately loads no third-party scripts itself. Optional scripts are
 * only run once their category is allowed: register them with registerScript(), or mark them up as
 * <script type="text/plain" data-consentos-category="ANALYTICS">. Iframes written as
 * <iframe data-consentos-src="..." data-consentos-category="ADVERTISING"> get a placeholder.
 */
class ConsentOSClient {
    config;
    state = null;
    listeners = new Set();
    deferred = [];
    options;
    root;
    cookieList = null;
    observer;
    placeholders = new WeakMap();
    scanQueued = false;
    region = "OTHER";
    rule;
    /** Opt-out and notice regions: what is on before the visitor chooses (null = nothing, opt-in). */
    implied = null;
    lang = "en";
    variant = "A";
    abTest = "";
    viewSent = false;
    async init(options) {
        if (!options.websiteKey || !/^[A-Za-z0-9_-]{8,120}$/.test(options.websiteKey))
            throw new Error("A valid public website key is required.");
        this.options = { apiBase: "https://api.consentos.example/public/v1", autoShow: true, storageKey: "consentos:visitor", cleanupCookies: true, blockElements: true, ...options };
        this.state = this.readStored();
        this.region = detectRegion();
        this.rule = ruleFor(this.options.banner, this.region);
        this.implied = this.state ? null : impliedConsent(this.rule);
        let savedLang = null;
        try {
            savedLang = localStorage.getItem("consentos:lang");
        }
        catch { /* none */ }
        this.lang = pickLanguage(this.options.banner, this.rule, this.options.language ?? savedLang);
        // A/B test: version B changes only the look and wording, never the rules.
        const ab = this.options.preview ? { variant: "A", test: "" } : pickVariant(this.options.banner);
        this.variant = ab.variant;
        this.abTest = ab.test;
        const shown = withVariant(this.options.banner, ab.variant);
        if (shown)
            this.options = { ...this.options, banner: shown };
        // Consent Mode defaults must be in place before Google tags run, so send them before any network call.
        if (this.options.googleConsentMode) {
            sendConsentMode(window, "default", consentModeDefaults());
            const current = this.state?.categories ?? this.implied;
            if (current)
                sendConsentMode(window, "update", consentModeUpdate(current));
        }
        if (this.options.blockElements)
            this.watchElements();
        const url = `${this.base()}/config`;
        const response = await fetch(url, { credentials: "omit", headers: { Accept: "application/json" } });
        if (!response.ok)
            throw new Error(`ConsentOS configuration request failed (${response.status}).`);
        this.config = await response.json();
        if (this.state || this.implied)
            this.applyDeferred();
        if (this.options.cleanupCookies)
            void this.loadCookies().then(() => this.cleanupCookies()).catch(() => undefined);
        const quietNotice = !this.state && !!this.implied && this.noticeSeen() && !this.options.preview;
        if ((!this.state || this.needsReconsent()) && this.options.autoShow && !quietNotice)
            this.showBanner();
    }
    getConsent() { return this.state; }
    /** True when the visitor allowed this category. */
    hasConsent(category) { return (this.state?.categories ?? this.implied)?.[category] === true; }
    on(_event, callback) { this.listeners.add(callback); return () => this.listeners.delete(callback); }
    emit() { for (const listener of this.listeners)
        listener(this.state); }
    base() { return `${this.options.apiBase.replace(/\/$/, "")}/w/${encodeURIComponent(this.options.websiteKey)}`; }
    registerScript(input) {
        const url = new URL(input.src, location.href);
        if (url.protocol !== "https:" && url.origin !== location.origin)
            throw new Error("Optional scripts must use HTTPS.");
        if (this.deferred.some((s) => s.src === url.href))
            return;
        this.deferred.push({ ...input, src: url.href });
        if (this.hasConsent(input.category))
            this.loadScript(this.deferred[this.deferred.length - 1]);
    }
    loadScript(script) {
        if (Array.from(document.scripts).some((node) => node.dataset.consentosSrc === script.src))
            return;
        const node = document.createElement("script");
        node.src = script.src;
        node.async = true;
        node.dataset.consentosSrc = script.src;
        if (script.id)
            node.id = script.id;
        document.head.append(node);
    }
    applyDeferred() {
        for (const script of this.deferred)
            if (this.hasConsent(script.category))
                this.loadScript(script);
        this.activateElements();
    }
    // ------------------------------------------------------------------ declarative blocking
    watchElements() {
        this.activateElements();
        if (typeof MutationObserver === "undefined" || this.observer)
            return;
        this.observer = new MutationObserver(() => {
            if (this.scanQueued)
                return;
            this.scanQueued = true;
            queueMicrotask(() => { this.scanQueued = false; this.activateElements(); });
        });
        this.observer.observe(document.documentElement, { childList: true, subtree: true });
    }
    /** Runs allowed <script type="text/plain"> tags and loads allowed iframes; shows placeholders for the rest. */
    activateElements() {
        if (!this.options?.blockElements || typeof document === "undefined")
            return;
        document.querySelectorAll('script[type="text/plain"][data-consentos-category]:not([data-consentos-activated])').forEach((placeholder) => {
            const category = placeholder.dataset.consentosCategory;
            if (!isCategory(category) || !this.hasConsent(category))
                return;
            const script = document.createElement("script");
            for (const attr of Array.from(placeholder.attributes)) {
                if (attr.name === "type" || attr.name.startsWith("data-consentos"))
                    continue;
                script.setAttribute(attr.name, attr.value);
            }
            const type = placeholder.dataset.consentosType;
            if (type)
                script.type = type;
            if (!placeholder.src)
                script.textContent = placeholder.textContent;
            placeholder.dataset.consentosActivated = "true";
            placeholder.after(script);
        });
        document.querySelectorAll("iframe[data-consentos-src][data-consentos-category]").forEach((frame) => {
            const category = frame.dataset.consentosCategory;
            if (!isCategory(category))
                return;
            const existing = this.placeholders.get(frame);
            if (this.hasConsent(category)) {
                existing?.remove();
                this.placeholders.delete(frame);
                frame.style.removeProperty("display");
                let src = null;
                try {
                    src = new URL(frame.dataset.consentosSrc, location.href);
                }
                catch { /* invalid URL: leave blocked */ }
                if (src && (src.protocol === "https:" || src.origin === location.origin) && frame.src !== src.href)
                    frame.src = src.href;
                return;
            }
            if (existing)
                return;
            frame.style.display = "none";
            const box = document.createElement("div");
            box.dataset.consentosPlaceholder = category;
            box.style.cssText = `display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;text-align:center;padding:20px;background:#f1f5f9;color:#0f172a;border:1px dashed #94a3b8;border-radius:12px;font:14px/1.5 system-ui;min-height:${Math.max(120, Number(frame.getAttribute("height")) || 200)}px;width:${frame.getAttribute("width") ? `${Number(frame.getAttribute("width"))}px` : "100%"};max-width:100%;box-sizing:border-box`;
            const text = document.createElement("p");
            text.style.margin = "0";
            text.textContent = frame.dataset.consentosText ?? `This content is blocked because it uses ${LABEL[category].toLowerCase()} cookies.`;
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = `Allow ${LABEL[category].toLowerCase()} cookies and load`;
            button.style.cssText = "padding:8px 12px;border-radius:8px;border:0;background:#2563eb;color:#fff;cursor:pointer";
            button.addEventListener("click", () => void this.allowCategory(category).catch(console.error));
            box.append(text, button);
            frame.before(box);
            this.placeholders.set(frame, box);
        });
    }
    // ------------------------------------------------------------------ cookie cleanup + policy
    /** The website's cookie list from ConsentOS (what the scanner found), cached for the page. */
    async getCookies() { return this.loadCookies(); }
    async loadCookies() {
        if (this.cookieList)
            return this.cookieList;
        const response = await fetch(`${this.base()}/cookies`, { credentials: "omit", headers: { Accept: "application/json" } });
        if (!response.ok)
            throw new Error(`ConsentOS cookie list request failed (${response.status}).`);
        const body = await response.json();
        this.cookieList = Array.isArray(body.cookies) ? body.cookies : [];
        return this.cookieList;
    }
    /** Deletes readable cookies of every category the visitor has not allowed. HttpOnly cookies cannot be removed by a script. */
    cleanupCookies() {
        if (!this.options.cleanupCookies || typeof document === "undefined")
            return;
        const present = presentCookieNames(document.cookie);
        if (!present.size)
            return;
        const remove = (name, cookie) => {
            for (const assignment of cookieDeletionStrings(name, {
                hostname: location.hostname, cookieDomain: cookie?.domain, cookiePath: cookie?.path, currentPath: location.pathname, secure: location.protocol === "https:",
            }))
                document.cookie = assignment;
        };
        for (const cookie of this.cookieList ?? []) {
            if (isCategory(cookie.category) && !this.hasConsent(cookie.category) && present.has(cookie.name))
                remove(cookie.name, cookie);
        }
        for (const category of CATEGORIES) {
            if (this.hasConsent(category))
                continue;
            const patterns = this.options.cookiePatterns?.[category] ?? [];
            for (const name of present)
                if (patterns.some((p) => p.test(name)))
                    remove(name);
        }
    }
    /** Renders the website's cookie list as a table, grouped by category, for a cookie policy page. */
    async renderCookieTable(target) {
        const host = typeof target === "string" ? document.querySelector(target) : target;
        if (!host)
            throw new Error("Cookie table target element not found.");
        const cookies = await this.loadCookies();
        const order = ["NECESSARY", "FUNCTIONAL", "ANALYTICS", "ADVERTISING", "UNCLASSIFIED"];
        const wrap = document.createElement("div");
        wrap.className = "consentos-cookie-table";
        for (const category of order) {
            const rows = cookies.filter((c) => c.category === category);
            if (!rows.length)
                continue;
            const heading = document.createElement("h3");
            heading.textContent = `${LABEL[category]} cookies (${rows.length})`;
            const table = document.createElement("table");
            table.style.cssText = "width:100%;border-collapse:collapse;margin:0 0 20px;font-size:14px";
            const head = table.createTHead().insertRow();
            for (const title of ["Cookie", "Provider", "Purpose", "Duration"]) {
                const th = document.createElement("th");
                th.textContent = title;
                th.style.cssText = "text-align:left;border-bottom:2px solid #cbd5e1;padding:6px 8px";
                head.append(th);
            }
            const body = table.createTBody();
            for (const c of rows) {
                const tr = body.insertRow();
                for (const value of [c.name, c.provider ?? (c.domain || "-"), c.purpose || "-", c.duration ?? "-"]) {
                    const td = tr.insertCell();
                    td.textContent = value;
                    td.style.cssText = "border-bottom:1px solid #e2e8f0;padding:6px 8px;vertical-align:top";
                }
            }
            wrap.append(heading, table);
        }
        if (!wrap.childElementCount) {
            const p = document.createElement("p");
            p.textContent = "No cookies have been recorded for this website yet.";
            wrap.append(p);
        }
        host.replaceChildren(wrap);
    }
    // ------------------------------------------------------------------ consent
    readStored() {
        try {
            const raw = localStorage.getItem(this.options.storageKey);
            return raw ? JSON.parse(raw) : null;
        }
        catch {
            return null;
        }
    }
    /** The text of a mapped purpose was republished since the visitor decided: ask again. */
    needsReconsent() {
        if (!this.state?.versions || !this.config)
            return false;
        for (const purpose of Object.values(this.options.categoryPurposeMap)) {
            if (!purpose)
                continue;
            const current = this.config.purposes.find((p) => p.key === purpose);
            if (current && this.state.versions[purpose] !== current.version)
                return true;
        }
        return false;
    }
    mappedVersions() {
        const versions = {};
        for (const purpose of Object.values(this.options.categoryPurposeMap)) {
            const p = purpose && this.config?.purposes.find((x) => x.key === purpose);
            if (p)
                versions[p.key] = p.version;
        }
        return versions;
    }
    async save(categories, method) {
        if (!this.config)
            throw new Error("ConsentOS has not been initialized.");
        if (this.options.preview) { // preview in the ConsentOS app: apply locally, record nothing
            this.root?.remove();
            this.root = undefined;
            this.commit({ subjectRef: "preview", categories, savedAt: new Date().toISOString() });
            return;
        }
        const previous = this.state ?? this.readStored();
        const subjectRef = previous?.subjectRef ?? randomSubject();
        const map = this.options.categoryPurposeMap;
        const decisions = [];
        for (const [category, purpose] of Object.entries(map)) {
            if (!purpose)
                continue;
            const exists = this.config.purposes.some((p) => p.key === purpose && !p.isEssential);
            if (!exists)
                throw new Error(`Configured purpose '${purpose}' is missing or essential in ConsentOS.`);
            // Turning off something that was allowed is a withdrawal, not a first refusal.
            decisions.push({ purpose, action: categories[category] ? "grant" : previous?.categories[category] ? "withdraw" : "deny" });
        }
        if (!decisions.length)
            throw new Error("Map at least one optional category to a ConsentOS purpose.");
        const response = await fetch(`${this.base()}/consents`, {
            method: "POST", credentials: "omit", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ subjectRef, decisions, method, sdkVersion: VERSION }),
        });
        if (!response.ok)
            throw new Error(`Consent could not be recorded (${response.status}).`);
        this.commit({ subjectRef, categories, savedAt: new Date().toISOString(), versions: this.mappedVersions() });
        this.root?.remove();
        this.root = undefined;
    }
    /** Stores the new state and applies it everywhere: scripts, iframes, Consent Mode, cookie cleanup, listeners. */
    commit(state) {
        this.state = state;
        try {
            localStorage.setItem(this.options.storageKey, JSON.stringify(this.state));
        }
        catch { /* server-side consent is still recorded */ }
        if (this.options.googleConsentMode)
            sendConsentMode(window, "update", consentModeUpdate(state.categories));
        this.applyDeferred();
        if (this.options.cleanupCookies) {
            this.cleanupCookies();
            if (!this.cookieList)
                void this.loadCookies().then(() => this.cleanupCookies()).catch(() => undefined);
        }
        this.emit();
    }
    acceptAll() { return this.save({ FUNCTIONAL: true, ANALYTICS: true, ADVERTISING: true }, "banner"); }
    rejectAll() { return this.save({ ...NONE }, "banner"); }
    updatePreferences(categories) { return this.save(categories, "preference_center"); }
    /** Allows one more category, keeping the others as they are (used by iframe placeholders). */
    allowCategory(category) { return this.save({ ...NONE, ...(this.state?.categories ?? {}), [category]: true }, "preference_center"); }
    openPreferences() { this.root?.remove(); this.root = undefined; this.showBanner(); this.showPreferenceControls(); }
    async withdrawConsent() {
        if (!this.config || !this.state)
            return;
        const decisions = Object.values(this.options.categoryPurposeMap).filter(Boolean).map((purpose) => ({ purpose: purpose, action: "withdraw" }));
        const response = await fetch(`${this.base()}/consents`, {
            method: "POST", credentials: "omit", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ subjectRef: this.state.subjectRef, decisions, method: "preference_center", sdkVersion: VERSION }),
        });
        if (!response.ok)
            throw new Error(`Consent withdrawal failed (${response.status}).`);
        this.commit({ ...this.state, categories: { ...NONE }, savedAt: new Date().toISOString(), versions: this.mappedVersions() });
    }
    // ------------------------------------------------------------------ banner
    /** Where the visitor is and which rule applies (see banner.ts). */
    getRegion() { return { region: this.region, mode: this.rule.mode, language: this.lang }; }
    /** Opt-out regions: keep everything except the sale/sharing of personal data (advertising). */
    optOutOfSale() { return this.save({ FUNCTIONAL: true, ANALYTICS: true, ADVERTISING: false }, "banner"); }
    texts() { return textsFor(this.options.banner, this.lang, this.config?.website.name ?? ""); }
    noticeSeen() { try {
        return localStorage.getItem("consentos:notice") === "1";
    }
    catch {
        return false;
    } }
    dismissNotice() { try {
        localStorage.setItem("consentos:notice", "1");
    }
    catch { /* shown again next visit */ } this.root?.remove(); this.root = undefined; }
    /** Anonymous banner counters for analytics and A/B tests: no cookies, no visitor ID, the API stores day totals only. */
    track(ev) {
        if (this.options.preview || this.options.analytics === false)
            return;
        if (ev === "view") {
            if (this.viewSent)
                return;
            this.viewSent = true;
        }
        const q = new URLSearchParams({ ev, v: this.variant, t: this.abTest, r: this.region, l: this.lang,
            m: this.state ? "RECONSENT" : this.rule.mode, p: location.pathname.slice(0, 120) });
        try {
            void fetch(`${this.base()}/e?${q.toString()}`, { mode: "no-cors", credentials: "omit", keepalive: true }).catch(() => undefined);
        }
        catch { /* ignore */ }
    }
    frame() {
        const d = designFor(this.options.banner);
        const root = document.createElement("section");
        root.setAttribute("aria-label", this.texts().preferences);
        root.setAttribute("role", "dialog");
        root.setAttribute("lang", this.lang);
        root.dataset.consentosBanner = "";
        root.dataset.consentosRegion = this.region;
        root.dataset.consentosMode = this.rule.mode;
        root.style.cssText = containerStyle(d);
        return root;
    }
    footer(root, rerender) {
        const t = this.texts(), d = designFor(this.options.banner);
        const row = document.createElement("div");
        row.style.cssText = "display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between;margin-top:12px";
        if (this.options.privacyUrl) {
            const a = document.createElement("a");
            a.href = this.options.privacyUrl;
            a.rel = "noopener noreferrer";
            a.textContent = t.privacy;
            a.style.cssText = `color:${d.text};text-decoration:underline`;
            row.append(a);
        }
        const langs = enabledLanguages(this.options.banner);
        if (langs.length > 1) {
            const select = document.createElement("select");
            select.setAttribute("aria-label", t.language);
            select.style.cssText = `background:transparent;color:${d.text};border:1px solid ${d.border};border-radius:6px;padding:4px 6px;font:inherit`;
            for (const l of langs) {
                const o = document.createElement("option");
                o.value = l;
                o.textContent = LANGUAGE_NAMES[l] ?? l;
                o.style.color = "#111";
                select.append(o);
            }
            select.value = this.lang;
            select.addEventListener("change", () => {
                this.lang = select.value;
                try {
                    localStorage.setItem("consentos:lang", this.lang);
                }
                catch { /* not remembered */ }
                rerender();
            });
            row.append(select);
        }
        if (row.childElementCount)
            root.append(row);
    }
    showBanner() {
        if (this.root || !this.config)
            return;
        const t = this.texts(), d = designFor(this.options.banner);
        const root = this.frame();
        // A visitor who has chosen before always gets the full choice again when re-consent is needed.
        const mode = this.state ? "OPT_IN" : this.rule.mode;
        const title = document.createElement("h2");
        title.textContent = t.title;
        title.style.cssText = "font-size:18px;font-weight:700;margin:0 0 8px;color:inherit";
        const copy = document.createElement("p");
        copy.textContent = this.state && this.needsReconsent() ? t.reconsent : mode === "OPT_OUT" ? t.optOutBody : mode === "NOTICE" ? t.noticeBody : t.body;
        copy.style.cssText = "margin:0 0 16px;opacity:.85";
        const actions = document.createElement("div");
        actions.style.cssText = "display:flex;flex-wrap:wrap;gap:8px";
        const button = (label, fn, primary) => {
            const b = document.createElement("button");
            b.type = "button";
            b.textContent = label;
            b.style.cssText = buttonStyle(d, primary);
            b.addEventListener("click", fn);
            actions.append(b);
        };
        if (mode === "OPT_IN") {
            button(t.accept, () => { this.track("accept"); void this.acceptAll().catch(console.error); }, true);
            // Refusing is as easy and as visible as accepting.
            if (this.rule.showReject)
                button(t.reject, () => { this.track("reject"); void this.rejectAll().catch(console.error); }, true);
            button(t.customize, () => { this.track("prefs"); this.showPreferenceControls(); }, false);
        }
        else {
            button(t.ok, () => { this.track("ok"); this.dismissNotice(); }, true);
            if (mode === "OPT_OUT")
                button(t.doNotSell, () => { this.track("optout"); void this.optOutOfSale().catch(console.error); }, false);
            button(t.customize, () => { this.track("prefs"); this.showPreferenceControls(); }, false);
        }
        root.append(title, copy, actions);
        this.footer(root, () => { this.root?.remove(); this.root = undefined; this.showBanner(); });
        document.body.append(root);
        this.root = root;
        this.track("view");
    }
    showPreferenceControls() {
        if (!this.root)
            return;
        const t = this.texts(), d = designFor(this.options.banner);
        this.root.replaceChildren();
        const heading = document.createElement("h2");
        heading.textContent = t.preferences;
        heading.style.cssText = "font-size:18px;font-weight:700;margin:0 0 12px;color:inherit";
        this.root.append(heading);
        const values = { FUNCTIONAL: this.hasConsent("FUNCTIONAL"), ANALYTICS: this.hasConsent("ANALYTICS"), ADVERTISING: this.hasConsent("ADVERTISING") };
        for (const category of CATEGORIES) {
            const purposeKey = this.options.categoryPurposeMap[category];
            if (!purposeKey)
                continue;
            const purpose = this.config?.purposes.find((p) => p.key === purposeKey);
            const label = document.createElement("label");
            label.style.cssText = `display:flex;gap:10px;padding:8px 0;align-items:flex-start;border-top:1px solid ${d.border}`;
            const input = document.createElement("input");
            input.type = "checkbox";
            input.checked = values[category];
            input.style.marginTop = "4px";
            input.style.accentColor = d.accent;
            input.addEventListener("change", () => { values[category] = input.checked; });
            const text = document.createElement("span");
            const name = document.createElement("strong");
            name.textContent = purpose?.name ?? LABEL[category];
            const desc = document.createElement("span");
            desc.textContent = purpose?.description ? ` - ${purpose.description}` : "";
            desc.style.opacity = ".8";
            text.append(name, desc);
            label.append(input, text);
            this.root.append(label);
        }
        const save = document.createElement("button");
        save.type = "button";
        save.textContent = t.save;
        save.style.cssText = `margin-top:12px;${buttonStyle(d, true)}`;
        save.addEventListener("click", () => { this.track("custom"); void this.updatePreferences(values).catch(console.error); });
        this.root.append(save);
        this.footer(this.root, () => this.showPreferenceControls());
    }
}
const ConsentOS = new ConsentOSClient();


// ---- start-up
var self = document.currentScript;
var apiBase = settings.apiBase || (self && self.src ? new URL(self.src, location.href).origin + "/public/v1" : "");
// Preview inside the ConsentOS app: settings come from the editor and nothing is recorded.
var preview = window.__consentosPreview || null;
if (preview && preview.banner) settings.banner = preview.banner;
if (preview && preview.region) window.ConsentOSRegion = preview.region;
var storeKey = preview ? "consentos:preview" : "consentos:visitor";
if (preview) { try { localStorage.removeItem(storeKey); } catch (e) { /* ignore */ } }
var stored = null;
try { stored = JSON.parse(localStorage.getItem(storeKey) || "null"); } catch (e) { stored = null; }
// Opt-out / notice regions run optional tags until the visitor objects (advertising stays off under GPC).
var implied = stored ? null : impliedConsent(ruleFor(settings.banner || undefined, detectRegion()));
var allowed = (stored && stored.categories) || implied || {};
// IAB TCF / GPP (websites that switch them on): the official IAB stubs are installed above this block.
var iab = settings.iab || null, tcfApplies = false;
if (iab) {
  tcfApplies = !!(iab.tcf && iab.tcfRegions.indexOf(detectRegion()) >= 0);
  try { if (window.__tcfapi) window.__tcfapi("setGdprApplies", 2, function () {}, tcfApplies); } catch (e) { /* stub missing */ }
  window.__consentosIab = { apiBase: apiBase, websiteKey: settings.websiteKey, cmpId: iab.cmpId, cmpVersion: iab.cmpVersion, tcf: iab.tcf, gpp: iab.gpp,
    tcfApplies: tcfApplies, gppStateSections: iab.gppStateSections, siteName: "", privacyUrl: settings.privacyUrl || undefined, design: designFor(settings.banner || undefined) };
  if (!preview) {
    var iabScript = document.createElement("script");
    iabScript.async = true; iabScript.src = apiBase + "/iab/consentos-iab.js?v=" + iab.v;
    (document.head || document.documentElement).appendChild(iabScript);
  }
}
var late = countLateTrackers(self);
if (late) console.warn("ConsentOS: " + late + " tracking script(s) are placed before the ConsentOS snippet and could not be blocked. Put the snippet first in <head>.");
if (settings.googleConsentMode) {
  sendConsentMode(window, "default", consentModeDefaults());
  if (stored && stored.categories) sendConsentMode(window, "update", consentModeUpdate(stored.categories));
  else if (implied) sendConsentMode(window, "update", consentModeUpdate(implied));
}
// DPDP section 9(3): no tracking, behavioural monitoring or targeted advertising directed at children.
// The website calls ConsentOS.setChild(true) for a signed-in child; analytics and advertising then stay off.
var childKey = "consentos:child", isChild = false;
try { isChild = localStorage.getItem(childKey) === "1"; } catch (e) { /* not remembered */ }
function childSafe(c) { var o = {}; for (var k in c) o[k] = c[k]; o.ANALYTICS = false; o.ADVERTISING = false; return o; }
if (isChild) allowed = childSafe(allowed);
var blocker = installAutoBlocker(allowed);
var plainAccept = ConsentOS.acceptAll.bind(ConsentOS), plainUpdate = ConsentOS.updatePreferences.bind(ConsentOS);
ConsentOS.acceptAll = function () { return isChild ? plainUpdate({ FUNCTIONAL: true, ANALYTICS: false, ADVERTISING: false }) : plainAccept(); };
ConsentOS.updatePreferences = function (c) { return plainUpdate(isChild ? childSafe(c || {}) : c); };
ConsentOS.isChild = function () { return isChild; };
ConsentOS.setChild = function (on) {
  isChild = !!on;
  try { if (isChild) localStorage.setItem(childKey, "1"); else localStorage.removeItem(childKey); } catch (e) { /* not remembered */ }
  var cur = ConsentOS.getConsent();
  if (isChild && cur && cur.categories && (cur.categories.ANALYTICS || cur.categories.ADVERTISING)) return plainUpdate(childSafe(cur.categories));
  return Promise.resolve();
};
window.ConsentOS = ConsentOS;
window.ConsentOSBlocker = blocker;
ConsentOS.on("consentChanged", function (state) { blocker.release((state && state.categories) || {}); });
var patterns = {};
(settings.cookiePatterns || []).forEach(function (p) {
  try { (patterns[p.category] = patterns[p.category] || []).push(new RegExp(p.source, p.flags)); } catch (e) { /* skip */ }
});
function ping() {
  try {
    var last = Number(sessionStorage.getItem("consentos:ping") || 0);
    if (Date.now() - last < 600000) return;
    sessionStorage.setItem("consentos:ping", String(Date.now()));
  } catch (e) { /* storage blocked: ping anyway */ }
  var url = apiBase + "/w/" + encodeURIComponent(settings.websiteKey) + "/ping?o=" + encodeURIComponent(location.origin) + "&late=" + late + "&v=" + VERSION;
  try { fetch(url, { mode: "no-cors", credentials: "omit", keepalive: true }).catch(function () {}); } catch (e) { /* ignore */ }
}
function start() {
  document.addEventListener("click", function (e) {
    var t = e.target && e.target.closest ? e.target.closest("[data-consentos-open]") : null;
    if (t) { e.preventDefault(); ConsentOS.openPreferences(); }
  });
  ConsentOS.init({
    websiteKey: settings.websiteKey, apiBase: apiBase, categoryPurposeMap: settings.categoryPurposeMap,
    googleConsentMode: settings.googleConsentMode, cookiePatterns: patterns,
    privacyUrl: settings.privacyUrl || (settings.noticePath && !preview ? apiBase + settings.noticePath : undefined),
    banner: settings.banner || undefined, storageKey: storeKey, preview: !!preview, language: (preview && preview.language) || undefined,
    autoShow: !(tcfApplies && !preview),
  }).then(function () {
    // TCF visitors get the IAB banner; if that module can't load, fall back to the ConsentOS choices.
    if (tcfApplies && !preview) setTimeout(function () { if (!window.__consentosIabLoaded && !ConsentOS.getConsent()) ConsentOS.openPreferences(); }, 8000);
    document.querySelectorAll("[data-consentos-cookie-policy]").forEach(function (el) { ConsentOS.renderCookieTable(el).catch(function () {}); });
  }).catch(function (e) { console.warn("ConsentOS:", e && e.message ? e.message : e); });
  if (!preview) ping();
}
if (document.body) start(); else document.addEventListener("DOMContentLoaded", start);

})();

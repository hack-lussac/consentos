import { matchTracker, type TrackerCategory } from "./trackers.js";

/**
 * Automatic blocking for the one-line snippet. Installed synchronously from the first script in <head>,
 * before the page's own tags are parsed, it holds back known trackers until their category is allowed:
 *  - <script src> tags in the HTML: their type is switched to a non-JavaScript type before the parser
 *    runs them (MutationObserver callbacks run before a parser-inserted script executes);
 *  - scripts created by other scripts (document.createElement("script") + src): caught when src is set;
 *  - <iframe src> embeds: turned into ConsentOS placeholders that load on consent.
 * Elements the site manages itself (data-consentos-category / data-consentos-ignore) are left alone.
 * Scripts that already ran (placed before the snippet) cannot be stopped; the snippet reports them.
 */
export type Allowed = Partial<Record<TrackerCategory, boolean>>;
export interface AutoBlocker {
  /** Applies the visitor's current choice: releases held tags of allowed categories, in page order. */
  release(allowed: Allowed): void;
  /** What is held back right now. */
  held(): { category: TrackerCategory; src: string }[];
  stop(): void;
}

const BLOCKED_TYPE = "javascript/blocked";
const setAttr = Element.prototype.setAttribute;

export function installAutoBlocker(initial: Allowed): AutoBlocker {
  let allowed: Allowed = { ...initial };
  const heldScripts: HTMLScriptElement[] = [];
  const isAllowed = (c: TrackerCategory) => allowed[c] === true;
  const abs = (src: string) => { try { return new URL(src, document.baseURI).href; } catch { return ""; } };
  const siteManaged = (el: Element) =>
    el.hasAttribute("data-consentos-category") || el.hasAttribute("data-consentos-ignore") || el.hasAttribute("data-antimora-category") || el.hasAttribute("data-antimora-ignore");
  const scriptProto = HTMLScriptElement.prototype;
  const srcDesc = Object.getOwnPropertyDescriptor(scriptProto, "src")!;
  const typeDesc = Object.getOwnPropertyDescriptor(scriptProto, "type")!;
  const createElement = document.createElement;

  const hold = (script: HTMLScriptElement, category: TrackerCategory) => {
    if (script.dataset.consentosBlocked) return;
    script.dataset.consentosBlocked = category;
    const type = script.getAttribute("type");
    if (type && type !== BLOCKED_TYPE) script.dataset.consentosType = type;
    setAttr.call(script, "type", BLOCKED_TYPE);
    // Older Firefox versions ran parser-inserted scripts despite the type change; this event stops them there.
    script.addEventListener("beforescriptexecute", (e) => { if (script.getAttribute("type") === BLOCKED_TYPE) e.preventDefault(); }, { once: true });
    heldScripts.push(script);
  };

  const checkScript = (s: HTMLScriptElement) => {
    if (siteManaged(s) || s.dataset.consentosBlocked || s.dataset.consentosReleased) return;
    const src = s.getAttribute("src");
    if (!src) return;
    const rule = matchTracker(abs(src));
    if (rule && !isAllowed(rule.category)) hold(s, rule.category);
  };

  const checkFrame = (f: HTMLIFrameElement) => {
    if (siteManaged(f)) return;
    const src = f.getAttribute("src");
    if (!src || src === "about:blank") return;
    const rule = matchTracker(abs(src));
    if (!rule || isAllowed(rule.category)) return;
    // Hand the embed to the SDK's placeholder handling: it shows "Allow … and load" and loads on consent.
    f.dataset.consentosSrc = abs(src);
    f.dataset.consentosCategory = rule.category;
    f.dataset.consentosAuto = rule.vendor;
    setAttr.call(f, "src", "about:blank");
  };

  const visit = (node: Node) => {
    if (node.nodeType !== 1) return;
    const el = node as Element;
    if (el.tagName === "SCRIPT") checkScript(el as HTMLScriptElement);
    else if (el.tagName === "IFRAME") checkFrame(el as HTMLIFrameElement);
    else if (el.firstElementChild) el.querySelectorAll<HTMLElement>("script[src], iframe[src]").forEach(visit);
  };

  const observer = new MutationObserver((records) => { for (const r of records) r.addedNodes.forEach(visit); });
  observer.observe(document.documentElement, { childList: true, subtree: true });

  // Scripts created by other scripts (tag loaders such as the Meta Pixel snippet).
  const guard = (el: HTMLScriptElement) => {
    Object.defineProperties(el, {
      src: {
        configurable: true,
        get() { return srcDesc.get!.call(el); },
        set(value: unknown) {
          if (!siteManaged(el) && !el.dataset.consentosReleased) {
            const rule = matchTracker(abs(String(value)));
            if (rule && !isAllowed(rule.category)) hold(el, rule.category);
          }
          srcDesc.set!.call(el, value);
        },
      },
      type: {
        configurable: true,
        get() { return typeDesc.get!.call(el); },
        set(value: unknown) {
          if (el.dataset.consentosBlocked && !el.dataset.consentosReleased) { el.dataset.consentosType = String(value); return; }
          typeDesc.set!.call(el, value);
        },
      },
    });
    el.setAttribute = function (name: string, value: string) {
      const n = String(name).toLowerCase();
      if (n === "src") { el.src = value; return; }
      if (n === "type") { el.type = value; return; }
      setAttr.call(el, name, value);
    };
  };
  document.createElement = function (this: Document, tagName: string, options?: ElementCreationOptions) {
    const el = createElement.call(this, tagName, options);
    if (String(tagName).toLowerCase() === "script") guard(el as HTMLScriptElement);
    return el;
  } as typeof document.createElement;

  const release = (next: Allowed) => {
    allowed = { ...next };
    for (const script of [...heldScripts]) {
      const category = script.dataset.consentosBlocked as TrackerCategory;
      if (!isAllowed(category)) continue;
      heldScripts.splice(heldScripts.indexOf(script), 1);
      const fresh = createElement.call(document, "script") as HTMLScriptElement;
      for (const attr of Array.from(script.attributes)) {
        if (attr.name === "type" || attr.name.startsWith("data-consentos")) continue;
        setAttr.call(fresh, attr.name, attr.value);
      }
      const type = script.dataset.consentosType;
      if (type) setAttr.call(fresh, "type", type);
      fresh.dataset.consentosReleased = category;
      fresh.onload = script.onload;
      fresh.onerror = script.onerror;
      if (script.parentNode) script.parentNode.replaceChild(fresh, script);
      else (document.head ?? document.documentElement).appendChild(fresh);
    }
  };

  return {
    release,
    held: () => heldScripts.map((s) => ({ category: s.dataset.consentosBlocked as TrackerCategory, src: s.getAttribute("src") ?? "" })),
    stop: () => { observer.disconnect(); document.createElement = createElement; },
  };
}

/** Tracking scripts already in the page before the snippet ran (they could not be held back). */
export function countLateTrackers(self: Element | null): number {
  let n = 0;
  document.querySelectorAll<HTMLScriptElement>("script[src]").forEach((s) => {
    if (s === self || s.hasAttribute("data-consentos-category") || s.hasAttribute("data-consentos-ignore") || s.hasAttribute("data-antimora-category") || s.hasAttribute("data-antimora-ignore")) return;
    try { if (matchTracker(new URL(s.getAttribute("src")!, document.baseURI).href)) n++; } catch { /* ignore */ }
  });
  return n;
}

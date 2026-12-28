import { useState } from "react";
import { getTheme, setTheme, type ThemeChoice } from "../lib/theme";

const NEXT: Record<ThemeChoice, ThemeChoice> = { auto: "light", light: "dark", dark: "terminal", terminal: "auto" };
const LABEL: Record<ThemeChoice, string> = { auto: "Follows your device", light: "Light", dark: "Dark", terminal: "Terminal" };

/** One button that cycles: follow the device, light, dark, terminal. */
export function ThemeToggle() {
  const [t, setT] = useState<ThemeChoice>(getTheme);
  const next = NEXT[t];
  return (
    <button type="button" title={`Theme: ${LABEL[t]}. Click for ${LABEL[next].toLowerCase()}.`} aria-label={`Theme: ${LABEL[t]}. Switch to ${LABEL[next].toLowerCase()}.`}
      onClick={() => { setTheme(next); setT(next); }} className="rounded-md p-1.5 text-white/65 hover:bg-white/10 hover:text-white">
      <svg viewBox="0 0 20 20" aria-hidden="true" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        {t === "light" && <><circle cx="10" cy="10" r="3.2" /><path d="M10 2.8v1.7M10 15.5v1.7M2.8 10h1.7M15.5 10h1.7M4.9 4.9l1.2 1.2M13.9 13.9l1.2 1.2M15.1 4.9l-1.2 1.2M6.1 13.9l-1.2 1.2" /></>}
        {t === "dark" && <path d="M16.2 11.6A6.6 6.6 0 0 1 8.4 3.8a6.6 6.6 0 1 0 7.8 7.8Z" />}
        {t === "terminal" && <><path d="m4.5 6.5 4 3.5-4 3.5" /><path d="M10.5 14h5" /></>}
        {t === "auto" && <><circle cx="10" cy="10" r="6.5" /><path d="M10 3.5v13a6.5 6.5 0 0 0 0-13Z" fill="currentColor" stroke="none" /></>}
      </svg>
    </button>
  );
}

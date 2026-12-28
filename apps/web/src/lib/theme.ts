/** Light / dark / terminal / follow-the-device. The choice is kept in this browser only. */
export type ThemeChoice = "auto" | "light" | "dark" | "terminal";
const KEY = "antimora-theme";

export function getTheme(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" || v === "terminal" ? v : "auto";
  } catch {
    return "auto";
  }
}
export function applyTheme(t: ThemeChoice): void {
  const root = document.documentElement;
  if (t === "auto") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", t);
}
export function setTheme(t: ThemeChoice): void {
  try {
    if (t === "auto") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, t);
  } catch {
    /* private mode: the choice just lasts until the page is closed */
  }
  applyTheme(t);
}
applyTheme(getTheme());

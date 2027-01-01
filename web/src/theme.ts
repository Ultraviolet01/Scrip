// Light or dark. Follows the device until someone picks one, and the pick stays in this browser.

export const THEMES = [["auto", "Same as this device"], ["light", "Light"], ["dark", "Dark"]] as const;
export type Theme = (typeof THEMES)[number][0];
const KEY = "scrip-theme";

export function savedTheme(): Theme {
  try {
    const t = localStorage.getItem(KEY);
    return t === "light" || t === "dark" ? t : "auto";
  } catch {
    return "auto"; // storage is blocked
  }
}

export function setTheme(t: Theme): void {
  show(t);
  try {
    if (t === "auto") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, t);
  } catch {
    // It then lasts until the page closes.
  }
}

function show(t: Theme): void {
  if (t === "auto") delete document.documentElement.dataset["theme"];
  else document.documentElement.dataset["theme"] = t;
}

/** Call before the first drawing, so the page does not flash in the other colours. */
export const applyTheme = (): void => show(savedTheme());

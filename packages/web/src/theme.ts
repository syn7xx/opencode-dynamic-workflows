// Theme selection. `system` follows the OS through CSS `light dark`; the other two pin `color-scheme`, which is the
// single source every palette value reads from. `public/theme-init.js` applies the stored value before first paint,
// so a pinned theme never flashes the other one; this module keeps the same key in sync afterwards.

export type ThemeMode = "system" | "light" | "dark"

export const THEME_KEY = "workflows.theme"
const ORDER: ThemeMode[] = ["system", "light", "dark"]

/** The mode's own name, as a catalog key: the switch's label and its tooltip are both localized from it. */
export const MODE_KEY: Record<ThemeMode, string> = {
  system: "theme.system",
  light: "theme.light",
  dark: "theme.dark",
}

export function readTheme(): ThemeMode {
  try {
    const stored = localStorage.getItem(THEME_KEY)
    return stored === "light" || stored === "dark" ? stored : "system"
  } catch {
    // Storage can be unavailable (private mode, blocked cookies): fall back to following the OS.
    return "system"
  }
}

/** Applies a mode to the document: `system` removes the pin so the CSS media query takes over again. */
export function applyTheme(mode: ThemeMode): void {
  const root = document.documentElement
  if (mode === "system") delete root.dataset.theme
  else root.dataset.theme = mode
  try {
    if (mode === "system") localStorage.removeItem(THEME_KEY)
    else localStorage.setItem(THEME_KEY, mode)
  } catch {
    // A failed write only costs the preference on the next load; the current page still switched.
  }
}

export function nextTheme(mode: ThemeMode): ThemeMode {
  return ORDER[(ORDER.indexOf(mode) + 1) % ORDER.length]!
}

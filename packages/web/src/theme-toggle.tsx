import { createSignal, type JSX } from "solid-js"

import { t } from "./i18n/i18n"
import { applyTheme, MODE_KEY, nextTheme, readTheme, type ThemeMode } from "./theme"

/**
 * One button, three stops: system → light → dark. A switch for the theme is a small, repeated action, so it is a
 * single 28px control that names its current state and its next action rather than a menu. The icon is authored SVG
 * in the same 1.25 stroke as every other icon here, never a unicode glyph.
 */
export function ThemeToggle(): JSX.Element {
  const [mode, setMode] = createSignal<ThemeMode>(readTheme())

  const advance = () => {
    const next = nextTheme(mode())
    applyTheme(next)
    setMode(next)
  }

  return (
    <button
      type="button"
      class="btn btn-ghost btn-xs theme-toggle"
      onClick={advance}
      title={t("theme.title", { current: t(MODE_KEY[mode()]), next: t(MODE_KEY[nextTheme(mode())]) })}
      aria-label={t("theme.label", { current: t(MODE_KEY[mode()]), next: t(MODE_KEY[nextTheme(mode())]) })}
    >
      <ThemeIcon mode={mode()} />
      <span class="theme-toggle-label">{t(MODE_KEY[mode()])}</span>
    </button>
  )
}

function ThemeIcon(props: { mode: ThemeMode }) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true" class="theme-icon">
      {props.mode === "light" ? (
        // Sun: a disc with eight short rays, drawn at the same weight as the rest of the icon set.
        <>
          <circle cx="8" cy="8" r="3" stroke="currentColor" stroke-width="1.25" />
          <path
            d="M8 1.4v1.5M8 13.1v1.5M1.4 8h1.5M13.1 8h1.5M3.3 3.3l1.1 1.1M11.6 11.6l1.1 1.1M12.7 3.3l-1.1 1.1M4.4 11.6l-1.1 1.1"
            stroke="currentColor"
            stroke-width="1.25"
            stroke-linecap="round"
          />
        </>
      ) : props.mode === "dark" ? (
        // Moon: a crescent cut by an offset arc.
        <path
          d="M13.2 9.6A5.6 5.6 0 0 1 6.4 2.8 5.6 5.6 0 1 0 13.2 9.6Z"
          stroke="currentColor"
          stroke-width="1.25"
          stroke-linejoin="round"
        />
      ) : (
        // System: a split disc — half filled, half outlined — the usual "follow the OS" mark.
        <>
          <circle cx="8" cy="8" r="5.4" stroke="currentColor" stroke-width="1.25" />
          <path d="M8 2.6a5.4 5.4 0 0 1 0 10.8Z" fill="currentColor" />
        </>
      )}
    </svg>
  )
}

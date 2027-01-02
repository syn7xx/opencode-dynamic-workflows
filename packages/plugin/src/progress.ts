/**
 * Pure run-progress formatting shared by every projection of a Run.
 *
 * This module deliberately imports nothing but the store's types: the sidebar (TUI target) and the native
 * metadata mirror (server target) both need the same phase position and elapsed text, and the server target
 * must never reach into `src/tui/*` — that would drag `solid-js` (a dev-only dependency, supplied to the TUI
 * target by the host's runtime-module layer) into the published server entrypoint.
 */
import type { Run } from "./protocol"
import { settledUnitCount } from "./runs"

/** Units that reached a terminal state — the numerator of every "n/m units" projection. */
export function settledUnits(run: Pick<Run, "units">): number {
  return settledUnitCount(run)
}

/**
 * The phase-bearing subset of a run.
 *
 * Narrower than `Run` so a journal `RunSummary` positions itself with the SAME function a live snapshot
 * does. A history row that computed its phase position differently would be a second implementation of the one
 * rule this project has already got wrong once (`phase 1/1` on the first of three undeclared phases).
 */
export type PhaseSource = Pick<Run, "phases" | "phasesDeclared" | "currentPhase">

/** `2m10s` / `1h02m` / `9s` — stable at every width, never scientific, never negative. */
export function formatElapsed(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1_000))
  const hours = Math.floor(seconds / 3_600)
  const minutes = Math.floor((seconds % 3_600) / 60)
  const rest = seconds % 60
  if (hours > 0) return `${hours}h${String(minutes).padStart(2, "0")}m`
  if (minutes > 0) return `${minutes}m${String(rest).padStart(2, "0")}s`
  return `${rest}s`
}

/**
 * The short token figure every surface prints: {@link formatTokenScale}'s rule, kept under its old name.
 *
 * One implementation, so a column, a header pill and a tooltip's own figure can never disagree about `2.6M`.
 */
export function formatTokens(tokens: number, locale?: string): string {
  return formatTokenScale(tokens, locale)
}

/**
 * How to write a token count short: `2.6M` for 2_600_000, `300.3k` for 300_300, `1.4B` for 1_400_000_000.
 *
 * The short forms grow by a factor of a thousand — thousands, millions, billions, trillions — so a long Run reads
 * `2.6M` instead of an unreadable `2600k`. Below a thousand the number is exact and unitless.
 */
export interface TokenMagnitude {
  /** `""`, `"k"`, `"M"`, `"B"`, `"T"`. */
  readonly unit: string
  /** 1, 1e3, 1e6, 1e9, 1e12. */
  readonly scale: number
}

const TOKEN_UNITS: ReadonlyArray<TokenMagnitude> = [
  { unit: "T", scale: 1_000_000_000_000 },
  { unit: "B", scale: 1_000_000_000 },
  { unit: "M", scale: 1_000_000 },
  { unit: "k", scale: 1_000 },
]

/** The magnitude a count is written in, chosen so the figure stays one short number (see {@link formatTokenScale}). */
export function tokenMagnitude(tokens: number): TokenMagnitude {
  const abs = Math.abs(tokens)
  return TOKEN_UNITS.find((entry) => abs >= entry.scale) ?? { unit: "", scale: 1 }
}

/**
 * `2.6M`, `300.3k`, `1.4B`, `812` — a token count with its magnitude unit, for a figure a person reads at a glance.
 *
 * One decimal below the unit's ceiling (`300.3k`, `2.6M`), and a whole figure still reads whole (`2M`, not `2.0M`):
 * a trailing zero is noise in a column of figures. A count that would round up to the next unit is written in that
 * unit (`999_950` is `1M`, never `1000.0k`).
 *
 * `locale` decides the decimal separator (`2,6M` in Russian, `2.6M` in English); omitted it is a dot, so a pure
 * caller (the engine's own summaries, tests) depends on no browser or window.
 */
export function formatTokenScale(tokens: number, locale?: string): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return "0"
  let { unit, scale } = tokenMagnitude(tokens)
  let value = tokens / scale
  // Round first, then promote: 999_950 tokens is 1M, not a 1000k column that overflows its width.
  let rounded = Math.round(value * 10) / 10
  if (unit !== "" && rounded >= 1_000) {
    const next = TOKEN_UNITS[Math.max(0, TOKEN_UNITS.findIndex((entry) => entry.unit === unit) - 1)]
    if (next) {
      unit = next.unit
      scale = next.scale
      value = tokens / scale
      rounded = Math.round(value * 10) / 10
    }
  }
  const digits = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)
  const separator = locale ? decimalSeparator(locale) : "."
  // `toFixed` is always `en`-shaped, so only the one dot it can produce is replaced.
  return `${digits.replace(".", separator)}${unit}`
}

/** The locale's decimal separator (`,` in most of Europe and Russia, `.` in English and CJK). */
export function decimalSeparator(locale: string): string {
  try {
    const parts = new Intl.NumberFormat(locale).formatToParts(1.5)
    return parts.find((part) => part.type === "decimal")?.value ?? "."
  } catch {
    return "."
  }
}

/**
 * The exact count for a tooltip: `2,600,000 tokens` in the given locale, grouped the way that locale groups.
 *
 * A short figure is honest but inexact; the exact number is what a person checking a bill needs, so every short
 * token figure in every surface carries this on hover.
 */
export function exactTokens(tokens: number, locale?: string): string {
  if (!Number.isFinite(tokens)) return "—"
  try {
    return new Intl.NumberFormat(locale ?? "en").format(Math.round(tokens))
  } catch {
    return String(Math.round(tokens))
  }
}

/**
 * `phase 2/3` when the workflow declared its phases, `phase 2` when it did not, `""` before the first one.
 *
 * The denominator is only printed when it is actually known. The store appends every observed phase to
 * `run.phases`, so a workflow that declares nothing and calls `phase()` three times would otherwise read
 * `phase 1/1` → `phase 2/2` → `phase 3/3` — each of which claims the run is on its last phase. Dropping the
 * denominator is the honest rendering: the position is real, the total is not yet knowable.
 *
 * Declaring `meta.phases` is what buys the denominator, and with it the queued phase rows the run browser
 * shows ahead of the current one.
 */
export function phasePosition(run: PhaseSource): string {
  const index = run.currentPhase ? run.phases.indexOf(run.currentPhase) : -1
  if (index < 0) return ""
  return run.phasesDeclared ? `phase ${index + 1}/${run.phases.length}` : `phase ${index + 1}`
}

/** Phase progress as a fraction, or `null` when the total is not knowable. */
export function phaseProgress(run: PhaseSource): { index: number; total: number } | null {
  if (!run.phasesDeclared || run.phases.length === 0) return null
  const index = run.currentPhase ? run.phases.indexOf(run.currentPhase) : -1
  return index >= 0 ? { index: index + 1, total: run.phases.length } : null
}

/** `▰▰▱▱` — a block meter, sized in cells, for a 0..1 ratio. */
export function meter(ratio: number, width: number): string {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0))
  const filled = Math.round(clamped * width)
  return "▰".repeat(filled) + "▱".repeat(Math.max(0, width - filled))
}

/** `14:03` — wall-clock start, so a list of runs reads as a timeline rather than a pile of durations. */
export function formatClock(timestamp: number): string {
  const date = new Date(timestamp)
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const

/**
 * The DAY a timestamp falls on, relative to `now` — `""` today, `yesterday`, `Aug 3`, `Aug 3 2025`.
 *
 * Empty for today rather than "today": a clock already says a run happened today, so the word only takes width
 * from the columns beside it. Compared by local calendar date rather than by elapsed hours, because "yesterday"
 * is a thing a person reads off a calendar — a run at 23:50 is yesterday's at 00:10, forty minutes later, and
 * a 24-hour window would call it today for most of the following day.
 */
export function formatDay(timestamp: number, now: number = Date.now()): string {
  const date = new Date(timestamp)
  const today = new Date(now)
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()

  if (sameDay(date, today)) return ""
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
  if (sameDay(date, yesterday)) return "yesterday"

  const day = `${MONTHS[date.getMonth()]} ${date.getDate()}`
  return date.getFullYear() === today.getFullYear() ? day : `${day} ${date.getFullYear()}`
}

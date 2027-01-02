/** Formatting for dense tables: short, fixed-shape figures that right-align well. */
import type { Usage } from "@syn7xx/opencode-dynamic-workflows/protocol"

import { locale, t } from "./i18n/i18n"

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "—"
  if (ms < 1000) return t("dur.ms", { value: Math.round(ms) })
  const seconds = ms / 1000
  if (seconds < 10) return t("dur.sec", { value: seconds.toFixed(1) })
  if (seconds < 60) return t("dur.sec", { value: Math.floor(seconds) })
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return t("dur.minSec", { m: minutes, s: String(Math.floor(seconds % 60)).padStart(2, "0") })
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return t("dur.hourMin", { h: hours, m: String(minutes % 60).padStart(2, "0") })
  return t("dur.dayHour", { d: Math.floor(hours / 24), h: String(hours % 24).padStart(2, "0") })
}

/** Elapsed for a thing that started at `start` and ended at `end` (or is still going at `now`). */
export function elapsed(start: number | null, end: number | null, now: number): string {
  if (start === null) return "—"
  return formatDuration((end ?? now) - start)
}

/** Tokens the model processed or produced: input + output + reasoning (cache reads are listed separately). */
export function totalTokens(usage: Usage): number {
  return usage.tokens.input + usage.tokens.output + usage.tokens.reasoning
}

/**
 * Where a token count is abbreviated, and how: the same rule the panel uses (`plugin/src/progress.ts`), so the
 * browser app and the TUI cannot disagree about `2.6M`.
 */
const TOKEN_UNITS: ReadonlyArray<{ unit: string; scale: number }> = [
  { unit: "T", scale: 1_000_000_000_000 },
  { unit: "B", scale: 1_000_000_000 },
  { unit: "M", scale: 1_000_000 },
  { unit: "k", scale: 1_000 },
]

/**
 * `2.6M`, `300.3k`, `1.4B`, `812` — a token count with its magnitude, one decimal, a whole figure written whole.
 *
 * Deliberately parallel to `formatTokens` in the panel (plugin `src/progress.ts`): the web app bundles without the
 * plugin, so the rule is small enough to restate here rather than pull a package for three lines of arithmetic.
 */
export function formatCount(n: number): string {
  if (!Number.isFinite(n)) return "—"
  if (n <= 0) return "0"
  const found = TOKEN_UNITS.find((entry) => Math.abs(n) >= entry.scale)
  if (!found) return String(Math.round(n))
  let { unit, scale } = found
  let rounded = Math.round((n / scale) * 10) / 10
  if (rounded >= 1_000) {
    const next = TOKEN_UNITS[Math.max(0, TOKEN_UNITS.findIndex((entry) => entry.unit === unit) - 1)]
    if (next) {
      unit = next.unit
      scale = next.scale
      rounded = Math.round((n / scale) * 10) / 10
    }
  }
  const digits = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)
  const separator = decimalSeparator()
  return `${digits.replace(".", separator)}${unit}`
}

/** The interface language's decimal separator (`,`, in Russian; `.` in English). */
function decimalSeparator(): string {
  try {
    return new Intl.NumberFormat(locale()).formatToParts(1.5).find((part) => part.type === "decimal")?.value ?? "."
  } catch {
    return "."
  }
}

/** The exact count for a tooltip, grouped the way the interface language groups (`2 600 000` in Russian). */
export function exactTokens(n: number): string {
  try {
    return new Intl.NumberFormat(locale()).format(Math.round(n))
  } catch {
    return String(Math.round(n))
  }
}

/**
 * The tooltip behind a short token figure: the exact total, then where it went.
 *
 * A short `2.6M` says how much; the tooltip says exactly how much (grouped in the interface language) and the split
 * the Run's own token figure cannot show. Counts are grouped, not abbreviated, so a bill can be checked against it.
 */
export function tokenBreakdown(usage: Usage): string {
  const tok = usage.tokens
  return t("usage.breakdown", {
    total: exactTokens(totalTokens(usage)),
    input: exactTokens(tok.input),
    output: exactTokens(tok.output),
    reasoning: exactTokens(tok.reasoning),
    cacheRead: exactTokens(tok.cacheRead),
    cacheWrite: exactTokens(tok.cacheWrite),
  })
}

export function formatCost(usd: number): string {
  if (!Number.isFinite(usd)) return "—"
  if (usd === 0) return "$0"
  if (usd < 0.01) return `$${usd.toFixed(4)}`
  if (usd < 100) return `$${usd.toFixed(2)}`
  return `$${Math.round(usd)}`
}

export function relativeTime(time: number, now: number): string {
  const delta = now - time
  if (delta < 5_000) return t("time.justNow")
  if (delta < 60_000) return t("time.secondsAgo", { count: Math.floor(delta / 1000) })
  if (delta < 3_600_000) return t("time.minutesAgo", { count: Math.floor(delta / 60_000) })
  if (delta < 86_400_000) return t("time.hoursAgo", { count: Math.floor(delta / 3_600_000) })
  if (delta < 7 * 86_400_000) return t("time.daysAgo", { count: Math.floor(delta / 86_400_000) })
  return new Date(time).toISOString().slice(0, 10)
}

export function clockTime(time: number): string {
  const date = new Date(time)
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}:${String(date.getSeconds()).padStart(2, "0")}`
}

/**
 * A full timestamp (a `title` tooltip) in the interface language, not the browser's: with the UI switched to Russian
 * on an English system, `toLocaleString()` alone would stay English.
 */
export function fullTime(time: number): string {
  return new Date(time).toLocaleString(locale())
}

export function shortId(id: string, length = 8): string {
  return id.length > length ? id.slice(0, length) : id
}

/** The last two path segments — enough to tell projects apart in a column. */
export function shortLocation(location: string): string {
  const parts = location.split(/[\\/]/).filter(Boolean)
  return parts.length <= 2 ? location : `…/${parts.slice(-2).join("/")}`
}

/** Pretty JSON for structured values and JSON-looking strings; anything else verbatim. */
export function prettyValue(value: unknown): { text: string; json: boolean } {
  if (value === undefined) return { text: "", json: false }
  if (typeof value === "string") {
    const trimmed = value.trim()
    if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
      try {
        return { text: JSON.stringify(JSON.parse(trimmed), null, 2), json: true }
      } catch {
        return { text: value, json: false }
      }
    }
    return { text: value, json: false }
  }
  try {
    return { text: JSON.stringify(value, null, 2) ?? String(value), json: true }
  } catch {
    return { text: String(value), json: false }
  }
}

export type JsonToken = { kind: "key" | "string" | "number" | "literal" | "punct" | "space"; text: string }

/** Tokenise pretty-printed JSON for highlighting (rendered as text nodes — never as HTML). */
export function tokenizeJson(text: string): JsonToken[] {
  const out: JsonToken[] = []
  const pattern =
    /("(?:[^"\\]|\\.)*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|(true|false|null)|([{}[\],:])|(\s+)|(.)/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text))) {
    if (match[1] !== undefined) {
      out.push({ kind: match[2] ? "key" : "string", text: match[1] })
      if (match[2]) out.push({ kind: "punct", text: match[2] })
    } else if (match[3] !== undefined) out.push({ kind: "number", text: match[3] })
    else if (match[4] !== undefined) out.push({ kind: "literal", text: match[4] })
    else if (match[5] !== undefined) out.push({ kind: "punct", text: match[5] })
    else if (match[6] !== undefined) out.push({ kind: "space", text: match[6] })
    else out.push({ kind: "punct", text: match[7] ?? "" })
  }
  return out
}

export type CodeToken = {
  kind: "comment" | "string" | "number" | "keyword" | "literal" | "type" | "fn" | "plain"
  text: string
}

const TS_KEYWORDS = new Set(
  (
    "as async await break case catch class const continue debugger declare default delete do else enum export " +
    "extends finally for from function if implements import in instanceof interface let new of private protected " +
    "public readonly return satisfies static super switch throw try type typeof var void while with yield"
  ).split(" "),
)
const TS_LITERALS = new Set(["true", "false", "null", "undefined", "this", "NaN", "Infinity"])

/**
 * Tokenise TypeScript for highlighting, one token list per line (rendered as text nodes — never as HTML). A light
 * lexer, not a parser: comments, strings, template literals, numbers, keywords, types and calls. Joining every
 * token of every line with "\n" gives back the source exactly.
 */
export function tokenizeTs(text: string): CodeToken[][] {
  const pattern =
    /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|("(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?|`(?:[^`\\]|\\[\s\S])*`?)|(\b(?:0[xXbBoO][\da-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)n?\b)|([A-Za-z_$][\w$]*)(?=(\s*\()?)|([\s\S])/g
  const lines: CodeToken[][] = [[]]
  const push = (kind: CodeToken["kind"], value: string) => {
    const parts = value.split("\n")
    parts.forEach((part, index) => {
      if (index > 0) lines.push([])
      if (!part) return
      const line = lines[lines.length - 1]!
      const last = line[line.length - 1]
      if (last && last.kind === kind) last.text += part
      else line.push({ kind, text: part })
    })
  }
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text))) {
    if (match[1] !== undefined) push("comment", match[1])
    else if (match[2] !== undefined) push("string", match[2])
    else if (match[3] !== undefined) push("number", match[3])
    else if (match[4] !== undefined) {
      const word = match[4]
      push(
        TS_KEYWORDS.has(word)
          ? "keyword"
          : TS_LITERALS.has(word)
            ? "literal"
            : match[5]
              ? "fn"
              : /^[A-Z]/.test(word)
                ? "type"
                : "plain",
        word,
      )
    } else push("plain", match[6] ?? "")
  }
  return lines
}

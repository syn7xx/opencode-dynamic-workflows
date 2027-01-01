import type { LibraryEntry } from "@syn7xx/opencode-dynamic-workflows/protocol"
import { createMemo, For, Show } from "solid-js"

import { ErrorNote, Link } from "./components"
import { shortId } from "./format"
import { locale, plural, setLocale, t, type Locale } from "./i18n/i18n"
import { navigate, runPath } from "./router"
import { ThemeToggle } from "./theme-toggle"

export interface RailProps {
  /** Every Run the Gateway knows about, newest first. The shell owns the list so every route shares it. */
  runs: LibraryEntry[]
  /** False until the first list has arrived, so the rack can say it is loading rather than empty. */
  runsLoaded: boolean
  /** A failed list load, reported in the rack; the connection strip only speaks for the stream. */
  runsError: unknown
  onRefreshRuns: () => void
  /** The Run whose page is open, so its row can mark itself current. */
  runId: string | null
  connState: "ok" | "warn" | "error" | "idle"
  connLabel: string
  connTitle: string
  /** Runs waiting on a person that the reader has not attended to yet. */
  unattended: number
  unattendedRunId: string | null
  version: string | null
  paired: boolean
  /** The browser's control scope: `paired` (can act), `readonly` (loopback reads, no token), `remote` (needs pairing). */
  scope: "paired" | "readonly" | "remote"
  pairLabel: string
  onPair: () => void
}

/**
 * The rack: every Run this Gateway knows about, one row each, with its own progress ticked inside the row. It is the
 * app's navigation and its overview at once — the reason a reader can see which Run is behind without opening one.
 *
 * A row carries the red edge when that Run is waiting on a person, so the rack answers "is anything blocked?" before
 * any page is read, and the foot carries the one control allowed to burn.
 */
const SHOWN = 40

/** The locales the footer offers, with a code for the switch and a name for its tooltip. */
const LANGS: { code: Locale; name: string }[] = [
  { code: "ru", name: "Русский" },
  { code: "en", name: "English" },
]

export function RunsRail(props: RailProps) {
  const rows = createMemo(() => props.runs.slice(0, SHOWN))
  /** The list is capped for the rail; the label reports the Gateway's total, not the visible slice. */
  const total = createMemo(() => Math.max(props.runs.length, rows().length))
  const blocked = createMemo(() => rows().filter((entry) => entry.waiting).length)

  return (
    <aside class="rail" aria-label={t("rail.runsLabel")}>
      <div class="rail-head">
        <Link href="/" class="brand">
          <span class="brand-mark" aria-hidden="true">
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
              <rect x="0.5" y="1" width="9" height="1.6" fill="currentColor" />
              <rect x="0.5" y="4.2" width="6" height="1.6" fill="currentColor" opacity="0.55" />
              <rect x="0.5" y="7.4" width="7.5" height="1.6" fill="currentColor" opacity="0.55" />
            </svg>
          </span>
          <span class="brand-name">{t("app.title")}</span>
        </Link>
        {/* The build is a property of the app, not a control: it rides beside the wordmark as a small stamped figure. */}
        <Show when={props.version}>
          <span class="rail-ver" title={t("app.versionTitle", { version: props.version! })}>
            v{props.version}
          </span>
        </Show>
        <span class="spacer" />
        <span class="conn" data-state={props.connState} title={props.connTitle}>
          <span class="dot" aria-hidden="true" />
          <span class="conn-label">{props.connLabel}</span>
        </span>
      </div>

      <div class="rail-label">
        <span class="cap">{t("rail.runsLabel")}</span>
        <span class="mono muted">{total()}</span>
        <Show when={props.runs.length > SHOWN}>
          <span class="muted small">· {t("rail.newest", { count: SHOWN })}</span>
        </Show>
        <Show when={blocked() > 0}>
          {/* Counted from the Runs on screen, which is what the red edges below show. */}
          <span class="muted small">· {plural("rail.blocked", blocked())}</span>
        </Show>
      </div>

      <nav class="rack" aria-label={t("rail.allRuns")}>
        <Show when={!props.runsLoaded}>
          <p class="muted small pad">{t("rail.loading")}</p>
        </Show>
        {/* A list that failed to load says so in place: the connection strip reports the stream, not this request. */}
        <Show when={props.runsError}>
          <div class="rack-error">
            <ErrorNote error={props.runsError} retry={() => void props.onRefreshRuns()} />
          </div>
        </Show>
        <Show when={props.runsLoaded && props.runs.length === 0 && !props.runsError}>
          <p class="muted small pad">{t("rail.empty")}</p>
        </Show>
        <For each={rows()}>
          {(entry) => (
            <Link
              href={runPath(entry.runId)}
              class="rack-row"
              aria-current={entry.runId === props.runId ? "page" : undefined}
              title={`${entry.workflow.name} · ${entry.runId}`}
            >
              <span class="rack-name">{entry.workflow.name}</span>
              <span class="rack-id">{shortId(entry.runId)}</span>
              <span class="rack-meta">
                <TickStrip entry={entry} />
                <span class="rack-fig">
                  {entry.settledUnits}/{entry.units}
                </span>
              </span>
              <Show when={entry.waiting}>
                <span class="rack-flag" aria-hidden="true" />
                <span class="sr-only">{t("rail.waitingOnPerson")}</span>
              </Show>
            </Link>
          )}
        </For>
      </nav>

      <div class="rail-foot">
        <Show when={props.unattended > 0}>
          <button
            type="button"
            class="rail-call"
            onClick={() => {
              const first = props.unattendedRunId
              if (first && first !== props.runId) navigate(runPath(first))
              else document.getElementById("run-waiting")?.scrollIntoView({ block: "start" })
            }}
            title={plural("rail.unattendedTitle", props.unattended)}
          >
            <span class="lamp" aria-hidden="true" />
            <b>{props.unattended}</b>
            <span class="rail-call-text">{plural("rail.unattendedShort", props.unattended)}</span>
          </button>
        </Show>
        <div class="rail-tools">
          <div class="rail-lang" role="group" aria-label={t("app.langTitle")}>
            <For each={LANGS}>
              {(lang) => (
                <button
                  type="button"
                  aria-pressed={locale() === lang.code}
                  title={lang.name}
                  onClick={() => setLocale(lang.code)}
                >
                  {lang.code.toUpperCase()}
                </button>
              )}
            </For>
          </div>
          <ThemeToggle />
          <button
            type="button"
            class="rail-pair"
            data-paired={props.paired ? "" : undefined}
            data-scope={props.scope}
            onClick={() => props.onPair()}
            title={props.pairLabel}
            aria-label={props.pairLabel}
          >
            <span class="rail-pair-text">{props.paired ? t("app.paired") : t("action.pair")}</span>
          </button>
        </div>
      </div>
    </aside>
  )
}

/**
 * One mark per Unit. The library entry carries only counts, so the strip is a tally in order — done, failed, then the
 * one in flight — rather than per-Unit state. Fourteen marks is the cap; past that the row's figure carries it.
 *
 * `settledUnits` counts failed Units too (`isSettled` in the plugin), so the done run is `settled - failed`; drawing
 * `settled` as successes inflated every Run that had a failure, and hid the failures entirely once a Run had settled
 * completely.
 */
function TickStrip(props: { entry: LibraryEntry }) {
  const cells = createMemo(() => {
    const total = props.entry.units
    const failed = Math.max(0, Math.min(props.entry.failedUnits, total))
    const done = Math.max(0, Math.min(props.entry.settledUnits - failed, total - failed))
    const live = props.entry.live && done + failed < total ? 1 : 0
    const rest = Math.max(0, total - done - failed - live)
    return [
      ...Array.from({ length: done }, () => "settled" as const),
      ...Array.from({ length: failed }, () => "failed" as const),
      ...Array.from({ length: live }, () => "running" as const),
      ...Array.from({ length: rest }, () => "pending" as const),
    ].slice(0, 14)
  })
  /** The tally is a figure, so it is readable: the marks alone are decoration and say nothing to a screen reader. */
  const tally = () => {
    const total = props.entry.units
    const failed = Math.min(props.entry.failedUnits, total)
    return t("rail.tickTally", {
      done: Math.max(0, props.entry.settledUnits - failed),
      failed,
      total,
    })
  }
  return (
    <span class="ticks" title={tally()} role="img" aria-label={tally()}>
      <For each={cells()}>{(state) => <b data-state={state} />}</For>
    </span>
  )
}

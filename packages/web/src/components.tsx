import { createMemo, createSignal, For, onCleanup, onMount, Show, splitProps, type JSX } from "solid-js"

import { ApiError } from "./api"
import { useApp } from "./context"
import { prettyValue, tokenizeJson, tokenizeTs, type CodeToken } from "./format"
import { t } from "./i18n/i18n"
import { navigate } from "./router"
import { serverMessage } from "./server-text"

/** An anchor that routes in-app on a plain click and behaves like a link otherwise (new tab, copy link…). */
export function Link(props: JSX.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const [local, rest] = splitProps(props, ["href", "onClick", "children"])
  return (
    <a
      {...rest}
      href={local.href}
      onClick={(event) => {
        if (typeof local.onClick === "function") (local.onClick as (e: MouseEvent) => void)(event)
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        )
          return
        event.preventDefault()
        navigate(local.href)
      }}
    >
      {local.children}
    </a>
  )
}

const STATUS_KEYS: Record<string, string> = {
  queued: "status.queued",
  running: "status.running",
  repairing: "status.repairing",
  succeeded: "status.succeeded",
  failed: "status.failed",
  stopped: "status.stopped",
  replayed: "status.replayed",
  interrupted: "status.interrupted",
}

/** The localized word for a Run/Unit status; values the catalog does not know show as-is (like `roleLabel`). */
export function statusLabel(status: string): string {
  const key = STATUS_KEYS[status]
  return key ? t(key) : status
}

const RESULT_PATH_KEYS: Record<string, string> = {
  text: "resultPath.text",
  tool: "resultPath.tool",
  "text-json": "resultPath.textJson",
  extract: "resultPath.extract",
  replay: "resultPath.replay",
}

/** The localized way a Unit returned its result; values the catalog does not know show as-is. */
export function resultPathLabel(path: string): string {
  const key = RESULT_PATH_KEYS[path]
  return key ? t(key) : path
}

/** The one-line explanation of a result path, for the cell's `title`. */
export function resultPathTitle(path: string): string {
  const key = RESULT_PATH_KEYS[path]
  return key ? t(`${key}Title`) : path
}

const ACTIVITY_KIND_KEYS: Record<string, string> = {
  log: "activityKind.log",
  phase: "activityKind.phase",
  engine: "activityKind.engine",
  capability: "activityKind.capability",
  // The service emits Unit-scoped entries with this kind, though the protocol's enum leaves it out.
  unit: "activityKind.unit",
}

/** The mark a log line carries in the activity ledger. Only kinds worth telling apart at a glance get one. */
export const ACTIVITY_MARK: Record<string, string> = {
  engine: "▸",
  capability: "◇",
}

/** The localized kind of an activity entry; values the catalog does not know show as-is. */
export function activityKindLabel(kind: string): string {
  const key = ACTIVITY_KIND_KEYS[kind]
  return key ? t(key) : kind
}

export function StatusBadge(props: { status: string; title?: string }) {
  return (
    <span class="badge" data-status={props.status} title={props.title}>
      <span class="dot" aria-hidden="true" />
      {statusLabel(props.status)}
    </span>
  )
}

export function Tag(props: { tone?: "attention" | "live" | "muted" | "info"; children: JSX.Element; title?: string }) {
  return (
    <span class="tag" data-tone={props.tone ?? "muted"} title={props.title}>
      {props.children}
    </span>
  )
}

/** Pretty JSON with token colouring (text nodes only), or plain text. */
export function ValueBlock(props: { value: unknown; label?: string; maxHeight?: string }) {
  const pretty = createMemo(() => prettyValue(props.value))
  const tokens = createMemo(() =>
    pretty().json && pretty().text.length < 200_000 ? tokenizeJson(pretty().text) : null,
  )
  return (
    <div class="code-wrap">
      <div class="code-tools">
        <Show when={props.label}>
          <span class="muted small">{props.label}</span>
        </Show>
        <CopyButton text={pretty().text} />
      </div>
      <pre
        class="code"
        tabIndex={0}
        style={props.maxHeight ? { "max-height": props.maxHeight } : undefined}
        aria-label={props.label}
      >
        <Show when={tokens()} fallback={pretty().text}>
          {(list) => (
            <For each={list()}>
              {(token) =>
                token.kind === "space" || token.kind === "punct" ? (
                  token.text
                ) : (
                  <span class={`j-${token.kind}`}>{token.text}</span>
                )
              }
            </For>
          )}
        </Show>
      </pre>
    </div>
  )
}

const TOKEN_CLASS: Record<CodeToken["kind"], string | undefined> = {
  comment: "t-comment",
  string: "j-string",
  number: "j-number",
  keyword: "t-keyword",
  literal: "j-literal",
  type: "t-type",
  fn: "t-fn",
  plain: undefined,
}

function CodeLine(props: { tokens: CodeToken[] }) {
  return (
    <For each={props.tokens}>
      {(token) => {
        const cls = TOKEN_CLASS[token.kind]
        return cls ? <span class={cls}>{token.text}</span> : token.text
      }}
    </For>
  )
}

/** Plain or numbered code; `language: "ts"` colours it (as text nodes, never HTML). */
export function CodeBlock(props: {
  text: string
  label?: string
  maxHeight?: string
  numbered?: boolean
  language?: "ts"
}) {
  const lines = createMemo(() =>
    props.language === "ts" && props.text.length < 200_000
      ? tokenizeTs(props.text)
      : props.text.split("\n").map((line): CodeToken[] => (line ? [{ kind: "plain", text: line }] : [])),
  )
  return (
    <div class="code-wrap">
      <div class="code-tools">
        <Show when={props.label}>
          <span class="muted small">{props.label}</span>
        </Show>
        <CopyButton text={props.text} />
      </div>
      <pre
        class="code"
        tabIndex={0}
        style={props.maxHeight ? { "max-height": props.maxHeight } : undefined}
        aria-label={props.label}
      >
        <Show
          when={props.numbered}
          fallback={
            <Show when={props.language} fallback={props.text}>
              <For each={lines()}>
                {(line, index) => (
                  <>
                    {index() > 0 ? "\n" : ""}
                    <CodeLine tokens={line} />
                  </>
                )}
              </For>
            </Show>
          }
        >
          <For each={lines()}>
            {(line, index) => (
              <span class="code-line">
                <span class="code-ln" aria-hidden="true">
                  {index() + 1}
                </span>
                <CodeLine tokens={line} />
              </span>
            )}
          </For>
        </Show>
      </pre>
    </div>
  )
}

export function CopyButton(props: { text: string; label?: string }) {
  const [done, setDone] = createSignal(false)
  return (
    <button
      type="button"
      class="btn btn-ghost btn-xs"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(props.text)
          setDone(true)
          setTimeout(() => setDone(false), 1200)
        } catch {
          // Clipboard needs a secure context; the text is selectable anyway.
        }
      }}
    >
      {done() ? t("action.copied") : (props.label ?? t("action.copy"))}
    </button>
  )
}

export type Tone = "default" | "primary" | "danger" | "ghost"

/**
 * A control button: runs an async action, shows it is busy, reports failures, and — when the Gateway wants a
 * token this browser does not have — opens pairing and retries once.
 */
export function ActionButton(props: {
  onAction: () => Promise<unknown>
  children: JSX.Element
  tone?: Tone
  size?: "sm" | "xs"
  disabled?: boolean
  confirm?: string
  title?: string
  done?: string
  class?: string
  "aria-keyshortcuts"?: string
}) {
  const app = useApp()
  const [busy, setBusy] = createSignal(false)
  const run = async () => {
    if (busy()) return
    if (props.confirm && !window.confirm(props.confirm)) return
    setBusy(true)
    try {
      try {
        await props.onAction()
      } catch (error) {
        if (error instanceof ApiError && error.needsPairing && (await app.requestPairing(error.message)))
          await props.onAction()
        else throw error
      }
      if (props.done) app.announce(props.done)
    } catch (error) {
      app.announce(error instanceof Error ? error.message : String(error), "error")
    } finally {
      setBusy(false)
    }
  }
  return (
    <button
      type="button"
      class={`btn btn-${props.tone ?? "default"}${props.size ? ` btn-${props.size}` : ""}${props.class ? ` ${props.class}` : ""}`}
      disabled={props.disabled || busy()}
      aria-busy={busy()}
      title={props.title}
      aria-keyshortcuts={props["aria-keyshortcuts"]}
      onClick={run}
    >
      {props.children}
    </button>
  )
}

/**
 * One figure in the record band. A pair is a tracked label over its figure, both pinned to the same baseline grid, and
 * the pairs are grouped under a caption so the band reads as a catalogue entry — the Run's progress, then what it cost,
 * then where it ran — instead of a row of equal tiles shouting at the same volume. `was` is the value this pair held a
 * moment ago, so the band reads as a record rather than a snapshot. `attention` marks the one pair allowed the reserved
 * red: the count of a person's block.
 */
export function Stat(props: {
  label: string
  value: JSX.Element
  was?: string
  title?: string
  attention?: boolean
  /** The Units pair carries a meter as well as a figure, so it may grow instead of being cut. */
  units?: boolean
}) {
  return (
    <div
      class="stat"
      title={props.title}
      data-attention={props.attention ? "" : undefined}
      data-units={props.units ? "" : undefined}
    >
      <span class="stat-label">{props.label}</span>
      <span class="stat-value">
        {props.value}
        <Show when={props.was}>
          <span class="stat-was" aria-hidden="true">
            {props.was}
          </span>
        </Show>
      </span>
    </div>
  )
}

/**
 * A named group of figures. The caption turns the band into a catalogue: a reader learns what a figure is *about* before
 * reading the figure, and a group is skipped whole when the Run has nothing to say in it.
 */
export function StatGroup(props: { label: string; children: JSX.Element; meta?: JSX.Element; attention?: boolean }) {
  return (
    <section class="stat-group" data-attention={props.attention ? "" : undefined} aria-label={props.label}>
      <h3 class="stat-group-label">
        {props.label}
        <Show when={props.meta}>
          <span class="stat-group-meta">{props.meta}</span>
        </Show>
      </h3>
      <div class="stat-group-pairs">{props.children}</div>
    </section>
  )
}

/** Settled / total, drawn as a thin bar. Never draws a denominator the system does not know. */
export function Meter(props: { value: number; total: number; failed?: number; label: string }) {
  const pct = () => (props.total > 0 ? Math.min(100, (props.value / props.total) * 100) : 0)
  const failedPct = () => (props.total > 0 ? Math.min(100, ((props.failed ?? 0) / props.total) * 100) : 0)
  return (
    <span
      class="meter"
      role="meter"
      aria-label={props.label}
      aria-valuemin={0}
      aria-valuemax={props.total}
      aria-valuenow={props.value}
    >
      <span class="meter-fill" style={{ width: `${pct()}%` }} />
      <span class="meter-failed" style={{ width: `${failedPct()}%` }} />
    </span>
  )
}

export function Empty(props: { children: JSX.Element }) {
  return <div class="empty">{props.children}</div>
}

export function ErrorNote(props: { error: unknown; retry?: () => void }) {
  const message = () => serverMessage(props.error instanceof Error ? props.error.message : String(props.error))
  return (
    <div class="note note-error" role="alert">
      <span>{message()}</span>
      <Show when={props.retry}>
        <button type="button" class="btn btn-xs" onClick={() => props.retry?.()}>
          {t("action.retry")}
        </button>
      </Show>
    </div>
  )
}

/** A horizontally scrolling strip that is only a tab stop while it actually overflows, so no keyboard user lands on
 *  a region with nothing to scroll. `data-overflow` lets the sheet draw a continuation fade only when content is
 *  genuinely cut off, and keeps a sticky first column from showing where nothing scrolls. */
export function ScrollRegion(props: { class: string; label: string; children: JSX.Element; "aria-label"?: string }) {
  let element: HTMLDivElement | undefined
  const [overflows, setOverflows] = createSignal(false)
  const measure = () => {
    if (!element) return
    const cut = element.scrollWidth > element.clientWidth + 1
    // A region that stops overflowing while it holds focus must keep its tab stop: dropping it there sends the
    // keyboard user back to <body>, and the next Tab restarts at the top of the document.
    setOverflows(cut || element.contains(document.activeElement))
    element.dataset.overflow = cut ? "cut" : "none"
  }
  onMount(() => {
    measure()
    if (!element) return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    const mutation = new MutationObserver(measure)
    mutation.observe(element, { childList: true, subtree: true, characterData: true })
    // Releasing focus re-measures, so the tab stop the focus was holding goes away with it.
    element.addEventListener("blur", measure, true)
    onCleanup(() => {
      observer.disconnect()
      mutation.disconnect()
      element?.removeEventListener("blur", measure, true)
    })
  })
  return (
    <div
      ref={element}
      class={props.class}
      tabIndex={overflows() ? 0 : undefined}
      role={overflows() ? "region" : undefined}
      aria-label={overflows() ? (props["aria-label"] ?? props.label) : undefined}
    >
      {props.children}
    </div>
  )
}

/** Arrow keys / j k move focus between rows' primary links in a table body. */
export function rowKeys(event: KeyboardEvent): void {
  const key = event.key
  if (key !== "ArrowDown" && key !== "ArrowUp" && key !== "j" && key !== "k") return
  const target = event.target as HTMLElement
  if (target.closest("input, textarea, select")) return
  const table = event.currentTarget as HTMLElement
  const links = [...table.querySelectorAll<HTMLElement>("[data-row-link]")]
  if (links.length === 0) return
  const index = links.findIndex((link) => link === document.activeElement || link.contains(document.activeElement))
  const next = key === "ArrowDown" || key === "j" ? Math.min(links.length - 1, index + 1) : Math.max(0, index - 1)
  event.preventDefault()
  links[next]?.focus()
}

/** Arrow keys move the selection inside a radio group, wrapping at both ends — what `role="radiogroup"` promises. */
export function radioKeys(event: KeyboardEvent): void {
  const step =
    event.key === "ArrowRight" || event.key === "ArrowDown"
      ? 1
      : event.key === "ArrowLeft" || event.key === "ArrowUp"
        ? -1
        : 0
  if (step === 0) return
  const group = event.currentTarget as HTMLElement
  const radios = [...group.querySelectorAll<HTMLButtonElement>('[role="radio"]')]
  const index = radios.indexOf(document.activeElement as HTMLButtonElement)
  if (index === -1) return
  event.preventDefault()
  const next = radios[(index + step + radios.length) % radios.length]
  next?.focus()
  next?.click()
}

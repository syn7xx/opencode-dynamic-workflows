import type { LibraryEntry, WorkflowListing } from "@syn7xx/opencode-dynamic-workflows/protocol"
import { createEffect, createMemo, createResource, createSignal, For, onCleanup, onMount, Show } from "solid-js"

import { ActionButton, Empty, ErrorNote, Link, Meter, rowKeys, StatusBadge, Tag } from "./components"
import { useApp } from "./context"
import {
  elapsed,
  formatCost,
  formatCount,
  relativeTime,
  shortId,
  shortLocation,
  tokenBreakdown,
  totalTokens,
} from "./format"
import { plural, t } from "./i18n/i18n"
import { navigate, runPath } from "./router"
import { describeFields, parseArgs, templateFor } from "./schema"
import { filterLibrary, phasePosition, upsertLibraryEntry, type LibraryFilter } from "./state"

const STATUS_FILTERS: { value: LibraryFilter["status"]; key: string }[] = [
  { value: "all", key: "filter.all" },
  { value: "live", key: "filter.live" },
  { value: "waiting", key: "filter.waiting" },
  { value: "running", key: "filter.running" },
  { value: "succeeded", key: "filter.succeeded" },
  { value: "failed", key: "filter.failed" },
  { value: "stopped", key: "filter.stopped" },
  { value: "interrupted", key: "filter.interrupted" },
]

const POLL_MS = 10_000

export function LibraryPage() {
  const app = useApp()
  const [runs, setRuns] = createSignal<LibraryEntry[]>([])
  const [loaded, setLoaded] = createSignal(false)
  const [error, setError] = createSignal<unknown>(null)
  const [filter, setFilter] = createSignal<LibraryFilter>({ status: "all", search: "", location: "all" })
  let search: HTMLInputElement | undefined
  let inflight = false
  let again = false

  const fetchRuns = async () => {
    if (inflight) {
      again = true
      return
    }
    inflight = true
    try {
      setRuns(await app.api.listRuns({ limit: 500 }))
      setError(null)
      setLoaded(true)
    } catch (caught) {
      setError(caught)
    } finally {
      inflight = false
      if (again) {
        again = false
        void fetchRuns()
      }
    }
  }

  // `library.changed` → refetch soon; other Run events → refetch at most every 2 s (progress figures);
  // plus a 10 s fallback poll while the tab is visible.
  let soon: ReturnType<typeof setTimeout> | undefined
  let lastProgress = 0
  const schedule = (delay: number) => {
    if (soon) return
    soon = setTimeout(() => {
      soon = undefined
      void fetchRuns()
    }, delay)
  }
  const unlisten = app.hub.listen({
    event(event) {
      if (event.type === "library.changed") {
        setRuns((current) => upsertLibraryEntry(current, event.data as LibraryEntry))
        schedule(150)
      } else if (event.runId && Date.now() - lastProgress > 2000) {
        lastProgress = Date.now()
        schedule(2000)
      }
    },
    resync() {
      schedule(0)
    },
  })
  const poll = setInterval(() => {
    if (!document.hidden) void fetchRuns()
  }, POLL_MS)
  const onKey = (event: KeyboardEvent) => {
    if (
      (event.key === "/" || event.code === "Slash") &&
      !(event.target as HTMLElement).closest("input, textarea, select, [contenteditable]")
    ) {
      event.preventDefault()
      search?.focus()
    }
  }
  createEffect(() => {
    document.title = t("app.title")
  })
  onMount(() => {
    void fetchRuns()
    window.addEventListener("keydown", onKey)
  })
  onCleanup(() => {
    unlisten()
    clearInterval(poll)
    if (soon) clearTimeout(soon)
    window.removeEventListener("keydown", onKey)
  })

  const locations = () => app.info().locations.map((entry) => entry.location)
  const visible = createMemo(() => filterLibrary(runs(), filter()))
  const waiting = createMemo(() => runs().filter((entry) => entry.waiting))
  const multiLocation = () => locations().length > 1 || new Set(runs().map((entry) => entry.location)).size > 1

  return (
    <div class="page">
      <Show when={waiting().length > 0}>
        <div class="note note-attention" role="status">
          <strong>{plural("library.waitingBanner", waiting().length)}</strong>{" "}
          <For each={waiting().slice(0, 5)}>
            {(entry, index) => (
              <>
                {index() > 0 ? ", " : ""}
                <Link href={runPath(entry.runId)}>
                  {entry.workflow.name} <span class="mono">{shortId(entry.runId)}</span>
                </Link>
              </>
            )}
          </For>
        </div>
      </Show>

      <section class="panel" aria-labelledby="runs-title">
        <header class="panel-head wrap">
          <h1 id="runs-title">
            {t("library.title")}{" "}
            <span class="muted num">
              {visible().length === runs().length ? runs().length : `${visible().length}/${runs().length}`}
            </span>
          </h1>
          <div class="filters" role="search">
            <label class="sr-only" for="run-search">
              {t("library.searchLabel")}
            </label>
            <input
              id="run-search"
              ref={search}
              class="input input-sm"
              type="search"
              placeholder={t("library.searchPlaceholder")}
              aria-keyshortcuts="/"
              value={filter().search}
              onInput={(event) => setFilter({ ...filter(), search: event.currentTarget.value })}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  setFilter({ ...filter(), search: "" })
                  event.currentTarget.blur()
                }
              }}
            />
            <div class="segmented" role="radiogroup" aria-label={t("aria.statusFilter")}>
              <For each={STATUS_FILTERS}>
                {(option) => (
                  <button
                    type="button"
                    role="radio"
                    aria-checked={filter().status === option.value}
                    class="seg"
                    onClick={() => setFilter({ ...filter(), status: option.value })}
                  >
                    {t(option.key)}
                  </button>
                )}
              </For>
            </div>
            <Show when={multiLocation()}>
              <label class="sr-only" for="run-location">
                {t("col.location")}
              </label>
              <select
                id="run-location"
                class="input input-sm"
                value={filter().location}
                onChange={(event) => setFilter({ ...filter(), location: event.currentTarget.value })}
              >
                <option value="all">{t("library.allLocations")}</option>
                <For each={locations()}>
                  {(location) => <option value={location}>{shortLocation(location)}</option>}
                </For>
              </select>
            </Show>
          </div>
        </header>
        <Show when={error()}>
          <ErrorNote error={error()} retry={() => void fetchRuns()} />
        </Show>
        <Show
          when={visible().length > 0}
          fallback={
            <Empty>
              {!loaded()
                ? t("library.loadingRuns")
                : runs().length === 0
                  ? t("library.noRuns")
                  : t("library.noMatches")}
            </Empty>
          }
        >
          <div class="table-scroll">
            <table class="table" onKeyDown={rowKeys}>
              <thead>
                <tr>
                  <th>{t("col.workflow")}</th>
                  <th>{t("col.status")}</th>
                  <th>{t("col.phase")}</th>
                  <th>{t("col.units")}</th>
                  <th class="r">{t("col.tokens")}</th>
                  <th class="r">{t("col.cost")}</th>
                  <th class="r">{t("col.elapsed")}</th>
                  <th class="r">{t("col.started")}</th>
                  <Show when={multiLocation()}>
                    <th>{t("col.location")}</th>
                  </Show>
                </tr>
              </thead>
              <tbody>
                <For each={visible()}>
                  {(entry) => (
                    <tr data-status={entry.status} data-waiting={entry.waiting ? "" : undefined}>
                      <td class="wf-cell">
                        <Link href={runPath(entry.runId)} data-row-link>
                          {entry.workflow.name}
                        </Link>{" "}
                        <span class="mono muted small">{shortId(entry.runId)}</span>
                        <Show when={entry.workflow.provenance === "inline"}>
                          <Tag tone="muted">ad-hoc</Tag>
                        </Show>
                      </td>
                      <td class="nowrap">
                        <StatusBadge status={entry.status} />
                        <Show when={entry.live}>
                          <Tag tone="live">{t("conn.live")}</Tag>
                        </Show>
                        <Show when={entry.waiting}>
                          <Tag tone="attention">{t("tag.waiting")}</Tag>
                        </Show>
                      </td>
                      <td class="muted truncate">{phasePosition(entry) ?? "—"}</td>
                      <td class="nowrap">
                        <span class="num">
                          {entry.settledUnits}/{entry.units}
                        </span>{" "}
                        <Meter
                          value={entry.settledUnits}
                          total={entry.units}
                          failed={entry.failedUnits}
                          label={t("aria.unitsSettled")}
                        />
                        <Show when={entry.failedUnits > 0}>
                          <span class="err small"> {plural("count.failed", entry.failedUnits)}</span>
                        </Show>
                      </td>
                      <td class="r num" title={tokenBreakdown(entry.usage)}>
                        {formatCount(totalTokens(entry.usage))}
                      </td>
                      <td class="r num">{formatCost(entry.usage.cost)}</td>
                      <td class="r num">
                        {entry.endedAt === null && !entry.live
                          ? "—"
                          : elapsed(entry.startedAt, entry.endedAt, app.now())}
                      </td>
                      <td class="r muted nowrap" title={new Date(entry.startedAt).toLocaleString()}>
                        {relativeTime(entry.startedAt, app.now())}
                      </td>
                      <Show when={multiLocation()}>
                        <td class="mono small muted" title={entry.location}>
                          {shortLocation(entry.location)}
                        </td>
                      </Show>
                    </tr>
                  )}
                </For>
              </tbody>
            </table>
          </div>
        </Show>
      </section>

      <WorkflowsPanel />
    </div>
  )
}

function WorkflowsPanel() {
  const app = useApp()
  const locations = () => app.info().locations.map((entry) => entry.location)
  return (
    <section class="panel" aria-labelledby="workflows-title">
      <header class="panel-head">
        <h2 id="workflows-title">{t("library.durableWorkflows")}</h2>
        <span class="muted small">{t("library.savedUnder")}</span>
      </header>
      <Show when={locations().length > 0} fallback={<p class="muted pad">{t("library.noLocations")}</p>}>
        <For each={locations()}>
          {(location) => <LocationWorkflows location={location} showLocation={locations().length > 1} />}
        </For>
      </Show>
    </section>
  )
}

function LocationWorkflows(props: { location: string; showLocation: boolean }) {
  const app = useApp()
  const [listing, { refetch }] = createResource(
    () => props.location,
    (location) => app.api.listWorkflows(location),
  )
  return (
    <div class="location-block">
      <Show when={props.showLocation}>
        <h3 class="location-title mono" title={props.location}>
          {shortLocation(props.location)}
        </h3>
      </Show>
      <Show when={!listing.error} fallback={<ErrorNote error={listing.error} retry={() => void refetch()} />}>
        <Show when={listing()} fallback={<p class="muted pad">{t("state.loading")}</p>}>
          {(data) => (
            <>
              <Show when={data().workflows.length > 0} fallback={<p class="muted pad">{t("library.noWorkflows")}</p>}>
                <ul class="workflows">
                  <For each={data().workflows}>
                    {(workflow) => <WorkflowRow location={props.location} workflow={workflow} />}
                  </For>
                </ul>
              </Show>
              <Show when={data().failures.length > 0}>
                <div class="note note-error">
                  <strong>{t("library.loadFailures")}</strong>
                  <ul class="plain">
                    <For each={data().failures}>
                      {(failure) => (
                        <li>
                          <span class="mono">{failure.path}</span> — {failure.error}
                        </li>
                      )}
                    </For>
                  </ul>
                </div>
              </Show>
              <Show when={data().collisions.length > 0}>
                <div class="note small">
                  <For each={data().collisions}>
                    {(collision) => (
                      <div>
                        <span class="mono">{collision.key}</span>: {t("library.using")}{" "}
                        <span class="mono">{collision.kept}</span>, {t("library.shadowing")}{" "}
                        <span class="mono">{collision.shadowed}</span>
                      </div>
                    )}
                  </For>
                </div>
              </Show>
            </>
          )}
        </Show>
      </Show>
    </div>
  )
}

function WorkflowRow(props: { location: string; workflow: WorkflowListing }) {
  const app = useApp()
  const w = () => props.workflow
  const template = () => {
    if (!w().args) return ""
    return JSON.stringify(templateFor(w().args), null, 2)
  }
  const [text, setText] = createSignal(template())
  const parsed = createMemo(() => parseArgs(text(), w().args))
  const fields = createMemo(() => describeFields(w().args))
  const id = () => `wf-${w().key.replace(/[^a-zA-Z0-9_-]/g, "_")}-${props.location.length}`

  return (
    <li class="workflow">
      <details>
        <summary>
          <span class="wf-name">{w().name}</span>
          <Show when={w().key !== w().name}>
            <span class="mono muted small">{w().key}</span>
          </Show>
          <span class="muted truncate wf-desc">{w().description}</span>
          <Show when={w().phases.length > 0}>
            <span class="muted small nowrap">{plural("count.phases", w().phases.length)}</span>
          </Show>
          <span class="btn btn-xs" aria-hidden="true">
            {t("library.start")}
          </span>
        </summary>
        <div class="wf-body">
          <Show when={w().whenToUse}>
            <p>
              <span class="muted">{t("library.whenToUse")}</span> {w().whenToUse}
            </p>
          </Show>
          <Show when={w().phases.length > 0}>
            <ol class="wf-phases">
              <For each={w().phases}>
                {(phase) => (
                  <li>
                    <strong>{phase.title}</strong>
                    <Show when={phase.detail}>
                      <span class="muted"> — {phase.detail}</span>
                    </Show>
                  </li>
                )}
              </For>
            </ol>
          </Show>
          <p class="small muted mono">{w().path}</p>
          <form
            class="start-form"
            onSubmit={(event) => {
              event.preventDefault()
            }}
          >
            <Show when={fields().length > 0}>
              <table class="table fields">
                <caption class="sr-only">{t("library.arguments")}</caption>
                <thead>
                  <tr>
                    <th>{t("col.argument")}</th>
                    <th>{t("col.type")}</th>
                    <th>{t("col.description")}</th>
                  </tr>
                </thead>
                <tbody>
                  <For each={fields()}>
                    {(field) => (
                      <tr>
                        <td class="mono">
                          {field.name}
                          {field.required ? "" : "?"}
                        </td>
                        <td class="mono small">{field.type}</td>
                        <td class="small">{field.description ?? ""}</td>
                      </tr>
                    )}
                  </For>
                </tbody>
              </table>
            </Show>
            <label class="field" for={`${id()}-args`}>
              <span class="field-label">
                {t("library.argsJson")}
                {w().args ? "" : t("library.argsNone")}
              </span>
              <textarea
                id={`${id()}-args`}
                class="mono"
                rows={Math.min(12, Math.max(3, text().split("\n").length))}
                spellcheck={false}
                value={text()}
                aria-invalid={!parsed().ok}
                aria-describedby={`${id()}-errors`}
                onInput={(event) => setText(event.currentTarget.value)}
              />
            </label>
            <div id={`${id()}-errors`} class="field-errors" aria-live="polite">
              <Show when={!parsed().ok}>
                <ul class="plain err small">
                  <For each={(parsed() as { errors: string[] }).errors}>{(message) => <li>{message}</li>}</For>
                </ul>
              </Show>
            </div>
            <div class="controls">
              <ActionButton
                tone="primary"
                disabled={!parsed().ok}
                onAction={async () => {
                  const result = parsed()
                  if (!result.ok) return
                  const { runId } = await app.api.startRun(props.location, {
                    name: w().key,
                    ...(result.value !== undefined ? { args: result.value } : {}),
                  })
                  navigate(runPath(runId))
                }}
              >
                {t("library.startRun")}
              </ActionButton>
              <button type="button" class="btn btn-ghost btn-sm" onClick={() => setText(template())}>
                {t("library.resetArgs")}
              </button>
            </div>
          </form>
        </div>
      </details>
    </li>
  )
}

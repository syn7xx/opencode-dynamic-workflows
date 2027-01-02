import type { GetTranscriptOutput, Run, Unit } from "@syn7xx/opencode-dynamic-workflows/protocol"
import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show } from "solid-js"

import {
  ACTIVITY_MARK,
  ActionButton,
  CodeBlock,
  CopyButton,
  Empty,
  ErrorNote,
  Link,
  Stat,
  StatGroup,
  StatusBadge,
  Tag,
  ValueBlock,
  activityKindLabel,
  resultPathLabel,
  resultPathTitle,
} from "./components"
import { useApp } from "./context"
import { clockTime, elapsed, formatCost, formatCount, tokenBreakdown, totalTokens } from "./format"
import { plural, t } from "./i18n/i18n"
import { navigate, unitPath } from "./router"
import type { RunData } from "./run-data"
import { messageView, summarizeTranscript, summaryLine, type TranscriptItem, type TranscriptView } from "./transcript"

export function UnitDetail(props: { run: Run; unitId: string; data: RunData }) {
  const app = useApp()
  const unit = createMemo(() => props.run.units.find((candidate) => candidate.unitId === props.unitId))
  const [loading, setLoading] = createSignal(false)

  // An elided output is one request away; fetch it again whenever the Unit's state moves on.
  createEffect(
    on(
      () => [unit()?.unitId, unit()?.status, unit()?.outputElided, unit()?.output === undefined] as const,
      ([id, , elided, missing]) => {
        if (!id || !elided || !missing || loading()) return
        setLoading(true)
        void props.data.loadFullUnit(id).finally(() => setLoading(false))
      },
    ),
  )

  const siblings = createMemo(() => {
    const units = props.run.units
    const index = units.findIndex((candidate) => candidate.unitId === props.unitId)
    return { previous: index > 0 ? units[index - 1] : undefined, next: index >= 0 ? units[index + 1] : undefined }
  })

  const onKey = (event: KeyboardEvent) => {
    if (
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      (event.target as HTMLElement).closest("input, textarea, select, [contenteditable]")
    )
      return
    const target = event.key === "[" ? siblings().previous : event.key === "]" ? siblings().next : undefined
    if (!target) return
    event.preventDefault()
    navigate(unitPath(props.run.runId, target.unitId))
  }
  onMount(() => window.addEventListener("keydown", onKey))
  onCleanup(() => window.removeEventListener("keydown", onKey))

  const interactions = createMemo(() =>
    props.run.interactions.filter((interaction) => interaction.unitId === props.unitId),
  )
  const activity = createMemo(() => props.data.view().activity.filter((entry) => entry.unitId === props.unitId))

  return (
    <Show when={unit()} fallback={<Empty>{t("unit.notFound", { id: props.unitId })}</Empty>}>
      {(u) => (
        <>
          <header class="panel run-header">
            <div class="run-title">
              <h1>{u().label ?? `${u().subagent} #${u().ordinal}`}</h1>
              <StatusBadge status={u().status} />
              <Show when={u().schema}>
                <Tag tone="muted" title={t("unit.typedTitle")}>
                  {t("unit.typed")}
                </Tag>
              </Show>
              <span class="spacer" />
              <nav class="control-group" aria-label={t("aria.otherUnits")}>
                <Show when={siblings().previous}>
                  {(previous) => (
                    <Link
                      class="btn btn-ghost btn-sm"
                      href={unitPath(props.run.runId, previous().unitId)}
                      aria-keyshortcuts="["
                    >
                      <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                        <path
                          d="M7.5 2.5 4 6l3.5 3.5"
                          stroke="currentColor"
                          stroke-width="1.4"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                        />
                      </svg>
                      {previous().label ?? `#${previous().ordinal}`}
                    </Link>
                  )}
                </Show>
                <Show when={siblings().next}>
                  {(next) => (
                    <Link
                      class="btn btn-ghost btn-sm"
                      href={unitPath(props.run.runId, next().unitId)}
                      aria-keyshortcuts="]"
                    >
                      {next().label ?? `#${next().ordinal}`}
                      <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                        <path
                          d="M4.5 2.5 8 6l-3.5 3.5"
                          stroke="currentColor"
                          stroke-width="1.4"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                        />
                      </svg>
                    </Link>
                  )}
                </Show>
              </nav>
            </div>
            <div class="record" role="group" aria-label={t("aria.unitFigures")}>
              <StatGroup label={t("stat.groupSpend")}>
                <Stat
                  label={t("col.elapsed")}
                  value={<span class="num">{elapsed(u().startedAt, u().endedAt, app.now())}</span>}
                />
                <Stat
                  label={t("col.tokens")}
                  value={<span class="num">{formatCount(totalTokens(u().usage))}</span>}
                  title={tokenBreakdown(u().usage)}
                />
                <Stat label={t("col.cost")} value={<span class="num">{formatCost(u().usage.cost)}</span>} />
              </StatGroup>
              {/* Identity is stated once, in the order a reader asks for it: who ran it, in what phase, on what model,
                  and where the result went. The ordinal is already in the heading, so it is not repeated as a figure. */}
              <StatGroup label={t("stat.groupIdentity")}>
                <Stat label={t("stat.subagent")} value={<span class="mono">{u().subagent}</span>} />
                <Stat label={t("col.phase")} value={<span class="mono">{u().phase ?? "—"}</span>} />
                <Stat
                  label={t("col.model")}
                  value={
                    <span class="mono">
                      {u().model.resolved ?? "—"}
                      <Show when={u().model.requested && u().model.requested !== u().model.resolved}>
                        <span class="muted small">{t("unit.askedModel", { model: String(u().model.requested) })}</span>
                      </Show>
                    </span>
                  }
                />
                <Stat
                  label={t("col.resultPath")}
                  value={<span class="mono">{u().resultPath ? resultPathLabel(u().resultPath!) : "—"}</span>}
                  title={u().resultPath ? resultPathTitle(u().resultPath!) : undefined}
                />
              </StatGroup>
            </div>
            <div class="run-controls">
              <UnitControls run={props.run} unit={u()} />
              <span class="spacer" />
              <Show when={u().sessionID}>
                <span class="small muted">
                  {t("unit.sessionLabel")} <span class="mono">{u().sessionID}</span>
                </span>
                <CopyButton text={u().sessionID!} label={t("action.copySessionId")} />
              </Show>
              <Show when={u().location && u().location !== props.run.location}>
                <span class="small muted">
                  {t("unit.runsIn")} <span class="mono">{u().location}</span>
                </span>
              </Show>
            </div>
          </header>

          <Show when={interactions().length > 0}>
            <div class="note note-attention" role="status">
              {t("unit.waitingOn")} {plural("count.interactions", interactions().length)} —{" "}
              <Link href={`/runs/${encodeURIComponent(props.run.runId)}`}>{t("unit.answerOnRunPage")}</Link>.
            </div>
          </Show>

          <Show when={u().error}>
            <section class="panel" aria-labelledby="unit-error">
              <header class="panel-head">
                <h2 id="unit-error" class="err">
                  {t("unit.error")}
                </h2>
              </header>
              <div class="pad">
                <pre class="code err-text">{u().error}</pre>
              </div>
            </section>
          </Show>

          <div class="grid-2">
            <section class="panel" aria-labelledby="unit-output">
              <header class="panel-head">
                <h2 id="unit-output">{t("unit.output")}</h2>
                <Show when={u().outputElided}>
                  <span class="muted small">{loading() ? t("unit.loadingFullOutput") : t("unit.largeOutput")}</span>
                </Show>
              </header>
              <div class="pad">
                <Show
                  when={u().output !== undefined}
                  fallback={
                    <p class="muted">
                      {u().outputElided
                        ? t("state.loading")
                        : u().status === "running" || u().status === "queued" || u().status === "repairing"
                          ? t("unit.noOutputYet")
                          : t("unit.noOutput")}
                    </p>
                  }
                >
                  <ValueBlock value={u().output} maxHeight="40rem" />
                </Show>
              </div>
            </section>
            <section class="panel" aria-labelledby="unit-prompt">
              <header class="panel-head">
                <h2 id="unit-prompt">{t("unit.prompt")}</h2>
              </header>
              <div class="pad">
                <CodeBlock text={u().prompt} maxHeight="40rem" />
              </div>
            </section>
          </div>

          <TranscriptSection runId={props.run.runId} unit={u()} />

          <section class="panel" aria-labelledby="unit-attempts">
            <header class="panel-head">
              <h2 id="unit-attempts">
                {t("col.attempts")} <span class="muted num">{u().attempts.length}</span>
              </h2>
              <span class="muted small">{t("unit.attemptsHint")}</span>
            </header>
            <Show when={u().attempts.length > 0} fallback={<p class="muted pad">{t("unit.noAttempts")}</p>}>
              <table class="table">
                <thead>
                  <tr>
                    <th class="r">{t("col.turn")}</th>
                    <th>{t("col.path")}</th>
                    <th>{t("col.outcome")}</th>
                    <th>{t("col.error")}</th>
                  </tr>
                </thead>
                <tbody>
                  <For each={u().attempts}>
                    {(attempt) => (
                      <tr>
                        <td class="r num">{attempt.turn}</td>
                        <td class="mono small" title={resultPathTitle(attempt.path)}>
                          {resultPathLabel(attempt.path)}
                        </td>
                        <td>
                          <StatusBadge status={attempt.ok ? "succeeded" : "failed"} />
                        </td>
                        <td class="small">{attempt.error ?? ""}</td>
                      </tr>
                    )}
                  </For>
                </tbody>
              </table>
            </Show>
          </section>

          <Show when={activity().length > 0}>
            <section class="panel" aria-labelledby="unit-activity">
              <header class="panel-head">
                <h2 id="unit-activity">{t("run.activity")}</h2>
              </header>
              <ol class="activity">
                <For each={activity()}>
                  {(entry) => (
                    // Same row the Run page's ledger uses: the grid expects a time cell, an optional mark and one
                    // body cell. The Unit's own page filters to this Unit, so no author caption is needed here.
                    <li
                      class="activity-row"
                      data-kind={entry.kind}
                      data-marked={ACTIVITY_MARK[entry.kind] ? "" : undefined}
                      data-failed={/\bfail(ed|ure)?\b|\berror\b/i.test(entry.message) ? "" : undefined}
                    >
                      <span class="activity-time mono">{clockTime(entry.time)}</span>
                      <Show when={ACTIVITY_MARK[entry.kind]}>
                        {(mark) => (
                          <span class="activity-mark" data-kind={entry.kind} aria-hidden="true">
                            {mark()}
                          </span>
                        )}
                      </Show>
                      <span class="activity-body">
                        <span class="activity-text">{entry.message}</span>
                      </span>
                      <span class="sr-only">{activityKindLabel(entry.kind)}</span>
                    </li>
                  )}
                </For>
              </ol>
            </section>
          </Show>
        </>
      )}
    </Show>
  )
}

/** The Unit session's messages, loaded on demand and re-read whenever the Unit's state moves on. */
function TranscriptSection(props: { runId: string; unit: Unit }) {
  const app = useApp()
  const [open, setOpen] = createSignal(false)
  const [data, setData] = createSignal<GetTranscriptOutput | null>(null)
  const [error, setError] = createSignal<unknown>(null)
  const [busy, setBusy] = createSignal(false)
  let request = 0

  const load = async (whole = false) => {
    const ticket = ++request
    const { runId } = props
    const unitId = props.unit.unitId
    setBusy(true)
    try {
      const result = await app.api.getTranscript(runId, unitId, whole)
      if (ticket !== request) return
      setData(result)
      setError(null)
    } catch (caught) {
      if (ticket !== request) return
      setError(caught)
    } finally {
      if (ticket === request) setBusy(false)
    }
  }
  /** The same conversation from its very first turn — what a continued Unit hides by default. */
  const loadAll = () => load(true)

  // Another Unit (the [ ] keys reuse this view): start closed again.
  createEffect(
    on(
      () => props.unit.unitId,
      () => {
        request++
        setOpen(false)
        setData(null)
        setError(null)
        setBusy(false)
      },
      { defer: true },
    ),
  )

  createEffect(
    on(
      () => [props.unit.status, props.unit.attempts.length] as const,
      () => {
        if (open()) void load()
      },
      { defer: true },
    ),
  )

  const views = createMemo(() => (data()?.messages ?? []).map(messageView))
  const summary = createMemo(() => summaryLine(summarizeTranscript(data()?.messages ?? [])))
  const live = () =>
    props.unit.status === "running" || props.unit.status === "repairing" || props.unit.status === "queued"

  return (
    <section class="panel" aria-labelledby="unit-transcript">
      <header class="panel-head wrap">
        <h2 id="unit-transcript">{t("unit.transcript")}</h2>
        <Show when={open() && data()}>
          <span class="muted small">{summary()}</span>
        </Show>
        <span class="spacer" />
        <Show
          when={open()}
          fallback={
            <button
              type="button"
              class="btn btn-sm"
              disabled={!props.unit.sessionID}
              title={props.unit.sessionID ? t("unit.transcriptTitle") : t("unit.noSessionYet")}
              onClick={() => {
                setOpen(true)
                void load()
              }}
            >
              {t("unit.showTranscript")}
            </button>
          }
        >
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            disabled={busy()}
            aria-busy={busy()}
            onClick={() => void load()}
          >
            {busy() ? t("state.loading") : t("action.refresh")}
          </button>
          <button type="button" class="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>
            {t("action.hide")}
          </button>
        </Show>
      </header>
      <Show when={open()}>
        <div class="pad transcript">
          <Show when={error()}>{(caught) => <ErrorNote error={caught()} retry={() => void load()} />}</Show>
          <Show when={data()?.clipped}>
            <div class="note" role="status">
              {t("unit.clipped")}
            </div>
          </Show>
          {/* A continued turn (`agent(prompt, { session })`): this view shows THIS turn, not the whole conversation. */}
          <Show when={data()?.earlier}>
            {(earlier) => (
              <div class="note tx-earlier" role="status">
                <span>{plural("unit.earlier", earlier())}</span>{" "}
                <button type="button" class="btn btn-ghost btn-sm" onClick={() => void loadAll()}>
                  {t("unit.showWhole")}
                </button>
              </div>
            )}
          </Show>
          <Show
            when={data()}
            fallback={
              <Show when={!error()}>
                <p class="muted">{t("state.loading")}</p>
              </Show>
            }
          >
            <Show when={views().length > 0} fallback={<p class="muted">{t("unit.noMessages")}</p>}>
              <ol class="tx-messages">
                <For each={views()}>{(view) => <TranscriptMessageView view={view} />}</For>
              </ol>
            </Show>
            <Show when={live()}>
              <p class="muted small">{t("unit.stillGoing")}</p>
            </Show>
          </Show>
        </div>
      </Show>
    </section>
  )
}

function TranscriptMessageView(props: { view: TranscriptView }) {
  return (
    <li class="tx-message" data-role={props.view.role}>
      <div class="tx-role">
        <span class="tx-role-name">{props.view.header}</span>
        <Show when={props.view.model}>
          <span class="mono muted small">{props.view.model}</span>
        </Show>
      </div>
      <Show when={props.view.error}>
        <pre class="code code-inline err-text">{props.view.error}</pre>
      </Show>
      <For each={props.view.items}>{(item) => <TranscriptItemView item={item} />}</For>
    </li>
  )
}

function TranscriptItemView(props: { item: TranscriptItem }) {
  const item = props.item
  switch (item.kind) {
    case "text":
      return <pre class="tx-text">{item.text}</pre>
    case "other":
      return <pre class="tx-text muted">{item.text}</pre>
    case "reasoning":
      return (
        <details class="tx-fold tx-reasoning">
          <summary>{item.summary}</summary>
          <pre class="tx-text muted">{item.text}</pre>
        </details>
      )
    case "tool":
      return (
        <details class="tx-fold tx-tool" data-failed={item.failed ? "" : undefined}>
          <summary class="mono">{item.title}</summary>
          <div class="tx-tool-body">
            <Show when={item.tool.input}>
              {(input) => <ValueBlock value={input()} label={t("unit.input")} maxHeight="20rem" />}
            </Show>
            <Show when={item.tool.output}>
              {(output) => <CodeBlock text={output()} label={t("unit.output")} maxHeight="20rem" />}
            </Show>
            <Show when={item.tool.error}>{(message) => <pre class="code code-inline err-text">{message()}</pre>}</Show>
            <Show when={!item.tool.input && !item.tool.output && !item.tool.error}>
              <p class="muted small">{t("unit.noIo")}</p>
            </Show>
          </div>
        </details>
      )
  }
}

export function UnitControls(props: { run: Run; unit: Unit; compact?: boolean }) {
  const app = useApp()
  const active = () => props.unit.status === "running" || props.unit.status === "repairing"
  return (
    <Show when={active()}>
      <span class="control-group">
        <ActionButton
          size={props.compact ? "xs" : undefined}
          onAction={() => app.api.restartUnit(props.run.runId, props.unit.unitId)}
          title={t("unit.restartTitle")}
          done={t("unit.restartRequested")}
        >
          {t("unit.restart")}
        </ActionButton>
        <ActionButton
          size={props.compact ? "xs" : undefined}
          tone="danger"
          onAction={() => app.api.stopUnit(props.run.runId, props.unit.unitId)}
          title={t("unit.stopTitle")}
          done={t("unit.stopRequested")}
        >
          {t("unit.stop")}
        </ActionButton>
      </span>
    </Show>
  )
}

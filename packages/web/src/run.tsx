import type { ActivityEntry, Run } from "@syn7xx/opencode-dynamic-workflows/protocol"
import { createEffect, createMemo, createResource, createSignal, For, on, Show } from "solid-js"

import {
  ActionButton,
  CopyButton,
  Empty,
  ErrorNote,
  Link,
  Meter,
  rowKeys,
  Stat,
  StatusBadge,
  statusLabel,
  activityKindLabel,
  resultPathLabel,
  resultPathTitle,
  Tag,
  ValueBlock,
} from "./components"
import { useApp } from "./context"
import {
  clockTime,
  elapsed,
  formatCost,
  formatCount,
  shortId,
  shortLocation,
  tokenBreakdown,
  totalTokens,
} from "./format"
import { plural, t } from "./i18n/i18n"
import { InteractionsPanel } from "./interactions"
import { navigate, runPath, unitPath } from "./router"
import { createRunData, type RunData } from "./run-data"
import { phasePosition, phaseRows, unitCounts } from "./state"
import { UnitControls, UnitDetail } from "./unit"

/** Localized cleanup state for the toolbar tag; values the catalog does not know show as-is. */
const cleanupState = (state: string) => (state === "pending" || state === "done" ? t(`cleanup.${state}`) : state)

export function RunPage(props: { runId: string; unitId?: string }) {
  const app = useApp()
  const data = createRunData(app, () => props.runId)
  const run = () => data.view().run

  createEffect(() => {
    const current = run()
    document.title = current
      ? t("run.title", { name: current.workflow.name, status: statusLabel(current.status) })
      : t("run.titleFallback")
  })

  return (
    <Show
      when={run()}
      fallback={
        <div class="page">
          <Breadcrumb runId={props.runId} />
          <Show when={data.error()} fallback={<Empty>{t("run.loading")}</Empty>}>
            <ErrorNote error={data.error()} retry={() => void data.refresh()} />
          </Show>
        </div>
      }
    >
      {(current) => (
        <div class="page">
          <Breadcrumb runId={props.runId} run={current()} unitId={props.unitId} />
          <Show when={data.error()}>
            <ErrorNote error={data.error()} retry={() => void data.refresh()} />
          </Show>
          <Show when={data.view().sync === "syncing"}>
            <div class="note" role="status">
              {t("run.resyncing")}
            </div>
          </Show>
          <Show when={props.unitId} fallback={<RunBody run={current()} data={data} />}>
            {(unitId) => <UnitDetail run={current()} unitId={unitId()} data={data} />}
          </Show>
        </div>
      )}
    </Show>
  )
}

function Breadcrumb(props: { runId: string; run?: Run; unitId?: string }) {
  const unit = () => props.run?.units.find((candidate) => candidate.unitId === props.unitId)
  return (
    <nav class="crumbs" aria-label={t("aria.breadcrumb")}>
      <Link href="/">{t("nav.library")}</Link>
      <span aria-hidden="true">/</span>
      <Show
        when={props.unitId}
        fallback={
          <span aria-current="page">
            {props.run?.workflow.name ?? t("run.fallbackName")} <span class="mono muted">{shortId(props.runId)}</span>
          </span>
        }
      >
        <Link href={runPath(props.runId)}>
          {props.run?.workflow.name ?? t("run.fallbackName")} <span class="mono muted">{shortId(props.runId)}</span>
        </Link>
        <span aria-hidden="true">/</span>
        <span aria-current="page">
          {unit() ? (unit()!.label ?? `${unit()!.subagent} #${unit()!.ordinal}`) : props.unitId}
        </span>
      </Show>
    </nav>
  )
}

function RunBody(props: { run: Run; data: RunData }) {
  const [phaseFilter, setPhaseFilter] = createSignal<string | null>(null)
  return (
    <>
      <RunHeader run={props.run} live={props.data.view().live} />
      <InteractionsPanel run={props.run} />
      <Phases
        run={props.run}
        selected={phaseFilter()}
        onSelect={(phase) => setPhaseFilter((current) => (current === phase ? null : phase))}
      />
      <UnitsTable run={props.run} phase={phaseFilter()} />
      <div class="grid-2">
        <ResultPanel run={props.run} />
        <ActivityPanel run={props.run} activity={props.data.view().activity} />
      </div>
      <Show when={props.run.errors.length > 0}>
        <ErrorsPanel run={props.run} />
      </Show>
    </>
  )
}

function RunHeader(props: { run: Run; live: boolean }) {
  const app = useApp()
  const counts = createMemo(() => unitCounts(props.run.units))
  const r = () => props.run
  const terminal = () => r().status !== "running" && r().status !== "queued"
  const [rerunFailed, setRerunFailed] = createSignal(true)
  const [saveName, setSaveName] = createSignal("")
  const link = () => `${window.location.origin}${runPath(r().runId)}`

  return (
    <header class="run-header panel">
      <div class="run-title">
        <h1>{r().workflow.name}</h1>
        <StatusBadge status={r().status} />
        <Show when={props.live}>
          <Tag tone="live">{t("conn.live")}</Tag>
        </Show>
        <Show when={r().waiting}>
          <Tag tone="attention">{t("tag.waitingOnYou")}</Tag>
        </Show>
        <Tag tone="muted" title={r().workflow.provenance === "durable" ? t("run.durableTitle") : t("run.adhocTitle")}>
          {r().workflow.provenance === "durable"
            ? t("run.durableTag", { key: r().workflow.key ?? r().workflow.name })
            : t("run.adhocTag")}
        </Tag>
        <Show when={r().background}>
          <Tag tone="muted">{t("run.backgroundTag")}</Tag>
        </Show>
      </div>
      <Show when={r().workflow.description}>
        <p class="muted run-desc">{r().workflow.description}</p>
      </Show>
      <div class="stats">
        <Stat label={t("col.phase")} value={phasePosition(r()) ?? "—"} title={r().currentPhase ?? undefined} />
        <Stat
          label={t("col.units")}
          value={
            <span class="units-stat">
              <span class="num">
                {counts().settled}/{counts().total}
              </span>
              <Meter
                value={counts().settled}
                total={counts().total}
                failed={counts().failed + counts().stopped}
                label={t("aria.unitsSettled")}
              />
              <Show when={counts().running + counts().repairing > 0}>
                <span class="muted small">{plural("count.active", counts().running + counts().repairing)}</span>
              </Show>
              <Show when={counts().failed > 0}>
                <span class="err small">{plural("count.failed", counts().failed)}</span>
              </Show>
            </span>
          }
        />
        <Stat
          label={t("col.elapsed")}
          value={<span class="num">{elapsed(r().startedAt, r().endedAt, app.now())}</span>}
          title={t("run.startedAt", { time: new Date(r().startedAt).toLocaleString() })}
        />
        <Stat
          label={t("col.tokens")}
          value={<span class="num">{formatCount(totalTokens(r().usage))}</span>}
          title={tokenBreakdown(r().usage)}
        />
        <Stat label={t("col.cost")} value={<span class="num">{formatCost(r().usage.cost)}</span>} />
        <Show when={r().budget.total !== null}>
          <Stat
            label={r().budget.hard ? t("stat.budgetHard") : t("stat.budget")}
            value={
              <span class="num">
                {formatCount(r().tokensSpent)}/{formatCount(r().budget.total ?? 0)}
              </span>
            }
            title={t("run.budgetTitle")}
          />
        </Show>
        <Stat
          label={t("col.location")}
          value={
            <span class="mono" title={r().location}>
              {shortLocation(r().location)}
            </span>
          }
        />
        <Stat
          label={t("run.statRun")}
          value={
            <span class="mono" title={r().runId}>
              {shortId(r().runId)}
            </span>
          }
        />
      </div>
      <div class="controls" role="toolbar" aria-label={t("aria.runControls")}>
        <Show when={!terminal()}>
          <ActionButton
            tone="danger"
            confirm={t("run.stopConfirm")}
            onAction={() => app.api.stopRun(r().runId)}
            done={t("run.stopRequested")}
          >
            {t("run.stop")}
          </ActionButton>
        </Show>
        <Show when={terminal()}>
          <span class="control-group">
            <ActionButton
              tone="primary"
              onAction={async () => {
                const { runId } = await app.api.resumeRun(r().runId, rerunFailed())
                navigate(runPath(runId))
              }}
              title={t("run.resumeTitle")}
            >
              {t("run.resume")}
            </ActionButton>
            <label class="check small">
              <input
                type="checkbox"
                checked={rerunFailed()}
                onChange={(event) => setRerunFailed(event.currentTarget.checked)}
              />
              {t("run.rerunFailed")}
            </label>
          </span>
          <span class="control-group">
            <label class="sr-only" for="save-name">
              {t("run.saveNameLabel")}
            </label>
            <input
              id="save-name"
              class="input input-sm"
              placeholder={r().workflow.provenance === "durable" ? t("run.newNamePlaceholder") : r().workflow.name}
              value={saveName()}
              onInput={(event) => setSaveName(event.currentTarget.value)}
            />
            <ActionButton
              disabled={r().workflow.provenance === "durable" && !saveName().trim()}
              onAction={async () => {
                const saved = await app.api.saveRun(r().runId, saveName().trim() || undefined)
                app.announce(t("run.savedAs", { key: saved.key, path: saved.path }))
              }}
              title={t("run.saveTitle")}
            >
              {t("run.save")}
            </ActionButton>
          </span>
          <Show when={r().cleanup !== "done"}>
            <ActionButton
              confirm={t("run.cleanupConfirm")}
              onAction={async () => {
                const result = await app.api.cleanupRun(r().runId)
                app.announce(
                  result.pending > 0 ? plural("count.cleanupPending", result.pending) : t("run.nothingToClean"),
                )
              }}
              title={t("run.cleanupTitle")}
            >
              {t("run.cleanup")}
            </ActionButton>
          </Show>
          <Show when={r().cleanup !== "none"}>
            <Tag tone="muted" title={t("run.cleanupPendingTitle")}>
              {t("run.cleanupTag", { state: cleanupState(r().cleanup) })}
            </Tag>
          </Show>
        </Show>
        <span class="spacer" />
        <Show when={r().resumeOf}>
          {(of) => (
            <span class="small muted">
              {t("run.resumes")}{" "}
              <Link href={runPath(of())} class="mono">
                {shortId(of())}
              </Link>
            </span>
          )}
        </Show>
        <CopyButton text={link()} label={t("action.copyLink")} />
      </div>
    </header>
  )
}

function Phases(props: { run: Run; selected: string | null; onSelect: (phase: string) => void }) {
  const rows = createMemo(() => phaseRows(props.run))
  return (
    <Show when={props.run.phases.length > 0}>
      <section class="panel" aria-labelledby="phases-title">
        <header class="panel-head">
          <h2 id="phases-title">{t("run.phases")}</h2>
          <Show when={!props.run.phasesDeclared}>
            <span class="muted small">{t("run.phasesAdHoc")}</span>
          </Show>
          <Show when={props.selected}>
            <button type="button" class="btn btn-ghost btn-xs" onClick={() => props.onSelect(props.selected!)}>
              {t("run.showAllUnits")}
            </button>
          </Show>
        </header>
        <ol class="phases">
          <For each={rows().phases}>
            {(phase, index) => {
              const counts = () => unitCounts(phase.units)
              return (
                <li
                  class="phase"
                  data-state={phase.state}
                  data-selected={props.selected === phase.name ? "" : undefined}
                >
                  <button
                    type="button"
                    class="phase-btn"
                    aria-pressed={props.selected === phase.name}
                    onClick={() => props.onSelect(phase.name)}
                    title={t("run.phaseFilterTitle")}
                  >
                    <span class="phase-index num">{index() + 1}</span>
                    <span class="phase-name">{phase.name}</span>
                    <span class="phase-units num muted">
                      <Show when={counts().total > 0}>
                        {counts().settled}/{counts().total}
                        <Show when={counts().failed > 0}>
                          <span class="err"> · {plural("count.failed", counts().failed)}</span>
                        </Show>
                      </Show>
                    </span>
                  </button>
                </li>
              )
            }}
          </For>
        </ol>
      </section>
    </Show>
  )
}

function UnitsTable(props: { run: Run; phase: string | null }) {
  const app = useApp()
  const units = createMemo(() =>
    props.phase ? props.run.units.filter((unit) => unit.phase === props.phase) : props.run.units,
  )
  return (
    <section class="panel" aria-labelledby="units-title">
      <header class="panel-head">
        <h2 id="units-title">
          {t("col.units")} <span class="muted num">{units().length}</span>
        </h2>
        <Show when={props.phase}>
          <Tag tone="info">{t("run.phaseTag", { phase: props.phase! })}</Tag>
        </Show>
      </header>
      <Show when={units().length > 0} fallback={<p class="muted pad">{t("run.noUnits")}</p>}>
        <div class="table-scroll">
          <table class="table" onKeyDown={rowKeys}>
            <thead>
              <tr>
                <th class="r">#</th>
                <th>{t("col.unit")}</th>
                <th>{t("col.phase")}</th>
                <th>{t("col.status")}</th>
                <th>{t("col.model")}</th>
                <th>{t("col.resultPath")}</th>
                <th class="r">{t("col.attempts")}</th>
                <th class="r">{t("col.tokens")}</th>
                <th class="r">{t("col.cost")}</th>
                <th class="r">{t("col.time")}</th>
                <th>{t("col.session")}</th>
                <th>
                  <span class="sr-only">{t("aria.actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              <For each={units()}>
                {(unit) => (
                  <tr data-status={unit.status}>
                    <td class="r num muted">{unit.ordinal}</td>
                    <td class="unit-cell">
                      <Link href={unitPath(props.run.runId, unit.unitId)} data-row-link>
                        {unit.label ?? unit.subagent}
                      </Link>
                      <span class="muted small"> {unit.label ? unit.subagent : ""}</span>
                      <Show when={unit.schema}>
                        <Tag tone="muted" title={t("unit.typedTitle")}>
                          {t("unit.typed")}
                        </Tag>
                      </Show>
                    </td>
                    <td class="muted">{unit.phase ?? "—"}</td>
                    <td>
                      <StatusBadge status={unit.status} title={unit.error} />
                    </td>
                    <td
                      class="mono small truncate"
                      title={
                        unit.model.requested && unit.model.requested !== unit.model.resolved
                          ? t("run.requestedModel", { model: String(unit.model.requested) })
                          : undefined
                      }
                    >
                      {unit.model.resolved ?? unit.model.requested ?? "—"}
                    </td>
                    <td class="mono small" title={unit.resultPath ? resultPathTitle(unit.resultPath) : undefined}>
                      {unit.resultPath ? resultPathLabel(unit.resultPath) : "—"}
                    </td>
                    <td class="r num">{unit.attempts.length || "—"}</td>
                    <td class="r num" title={tokenBreakdown(unit.usage)}>
                      {formatCount(totalTokens(unit.usage))}
                    </td>
                    <td class="r num">{formatCost(unit.usage.cost)}</td>
                    <td class="r num">{elapsed(unit.startedAt, unit.endedAt, app.now())}</td>
                    <td class="mono small">
                      <Show when={unit.sessionID} fallback={<span class="muted">—</span>}>
                        <span>{unit.sessionID}</span>
                      </Show>
                    </td>
                    <td class="r nowrap">
                      <UnitControls run={props.run} unit={unit} compact />
                    </td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
      </Show>
    </section>
  )
}

function ResultPanel(props: { run: Run }) {
  const app = useApp()
  const terminal = () => props.run.status !== "running" && props.run.status !== "queued"
  const [result, { refetch }] = createResource(
    () => (terminal() ? props.run.runId : null),
    (runId) => app.api.getResult(runId),
  )
  createEffect(
    on(
      () => props.run.status,
      (status, previous) => {
        if (previous !== undefined && status !== previous && terminal()) void refetch()
      },
    ),
  )
  return (
    <section class="panel" aria-labelledby="result-title">
      <header class="panel-head">
        <h2 id="result-title">{t("run.result")}</h2>
      </header>
      <div class="pad">
        <Show
          when={terminal()}
          fallback={
            <Show when={props.run.resultPreview} fallback={<p class="muted">{t("run.notFinished")}</p>}>
              <ValueBlock value={props.run.resultPreview} label={t("run.preview")} />
            </Show>
          }
        >
          <Show when={!result.error} fallback={<ErrorNote error={result.error} retry={() => void refetch()} />}>
            <Show when={!result.loading} fallback={<p class="muted">{t("state.loading")}</p>}>
              <Show
                when={result()?.result !== null && result()?.result !== undefined}
                fallback={
                  <p class="muted">
                    {t("run.noResult")}
                    {props.run.status === "succeeded"
                      ? t("run.noResultDone")
                      : t("run.noResultStatus", { status: statusLabel(props.run.status) })}
                  </p>
                }
              >
                <ValueBlock value={result()?.result} maxHeight="32rem" />
              </Show>
            </Show>
          </Show>
        </Show>
      </div>
    </section>
  )
}

function ActivityPanel(props: { run: Run; activity: ActivityEntry[] }) {
  const [filter, setFilter] = createSignal("")
  let list: HTMLOListElement | undefined
  const unitLabel = (unitId: string | null) => {
    if (!unitId) return null
    const unit = props.run.units.find((candidate) => candidate.unitId === unitId)
    return unit ? (unit.label ?? `${unit.subagent} #${unit.ordinal}`) : shortId(unitId)
  }
  const entries = createMemo(() => {
    const needle = filter().trim().toLowerCase()
    if (!needle) return props.activity
    return props.activity.filter(
      (entry) =>
        entry.message.toLowerCase().includes(needle) || (unitLabel(entry.unitId) ?? "").toLowerCase().includes(needle),
    )
  })
  let stick = true
  createEffect(
    on(
      () => entries().length,
      () => {
        if (list && stick) queueMicrotask(() => list && (list.scrollTop = list.scrollHeight))
      },
    ),
  )
  return (
    <section class="panel" aria-labelledby="activity-title">
      <header class="panel-head">
        <h2 id="activity-title">
          {t("run.activity")} <span class="muted num">{props.activity.length}</span>
        </h2>
        <label class="sr-only" for="activity-filter">
          {t("aria.filterActivity")}
        </label>
        <input
          id="activity-filter"
          class="input input-sm"
          type="search"
          placeholder={t("run.filterPlaceholder")}
          value={filter()}
          onInput={(event) => setFilter(event.currentTarget.value)}
        />
      </header>
      <Show
        when={entries().length > 0}
        fallback={<p class="muted pad">{filter() ? t("run.noActivityFiltered") : t("run.noActivityYet")}</p>}
      >
        <ol
          class="activity"
          ref={list}
          tabIndex={0}
          aria-label={t("aria.activityFeed")}
          onScroll={(event) => {
            const el = event.currentTarget
            stick = el.scrollHeight - el.scrollTop - el.clientHeight < 24
          }}
        >
          <For each={entries()}>
            {(entry) => (
              <li class="activity-row" data-kind={entry.kind}>
                <span class="mono muted">{clockTime(entry.time)}</span>
                <span class="activity-kind">{activityKindLabel(entry.kind)}</span>
                <span class="activity-msg">
                  <Show when={entry.unitId}>
                    <Link href={unitPath(props.run.runId, entry.unitId!)} class="activity-unit">
                      {unitLabel(entry.unitId)}
                    </Link>{" "}
                  </Show>
                  {entry.message}
                </span>
              </li>
            )}
          </For>
        </ol>
      </Show>
    </section>
  )
}

function ErrorsPanel(props: { run: Run }) {
  return (
    <section class="panel" aria-labelledby="errors-title">
      <header class="panel-head">
        <h2 id="errors-title">
          {t("run.errors")} <span class="err num">{props.run.errors.length}</span>
        </h2>
      </header>
      <ul class="errors">
        <For each={props.run.errors}>
          {(error) => (
            <li class="error-row">
              <div>
                <strong>{error.unit}</strong> <span class="muted small">{error.subagent}</span>
              </div>
              <pre class="code code-inline err-text">{error.error}</pre>
              <details>
                <summary class="small muted">{t("unit.prompt")}</summary>
                <pre class="code">{error.prompt}</pre>
              </details>
            </li>
          )}
        </For>
      </ul>
    </section>
  )
}

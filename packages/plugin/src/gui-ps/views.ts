/**
 * The Psychoscript GUI plugin's views: the side-panel screen (library → Run → Unit, with answer mode) and the
 * session-header strip. Rebuilt on the declarative `ui.*` API from the old Solid/DOM panel — same shared core
 * (`src/ui/`), same flows (`./flows.ts`), only the rendering model differs.
 *
 * Render callbacks are pure: they read cached state off the controller and the panel state, and handlers mutate that
 * state then fire the loop's `changed` signal so the host redraws. Every surface reads through the `changed` version
 * in its memo key.
 */
import ui from "@opencode/ui"

import { formatElapsed, formatTokens, meter, phasePosition, settledUnits } from "../progress"
import type { LibraryEntry, PendingInteraction, Run, Unit, Usage, WorkflowListing } from "../protocol"
import { isTerminal } from "../runs"
import {
  confirm,
  currentQuestion,
  pick,
  rows,
  settledElsewhere,
  startAnswer,
  submitText,
  toggle,
  type AnswerState,
} from "../ui/answer"
import {
  elapsedOf,
  formatCost,
  runStatus,
  savedArgs,
  savedArgsText,
  shortId,
  tokenBreakdownText,
  totalTokens,
  unitElapsed,
  unitName,
  unitStatus,
  workflowName,
  type Tone,
} from "../ui/format"
import { current, cursor, cycleFilter, filterEntries, pop, popTo, push, setCursor } from "../ui/nav"
import { sessionEntries } from "../ui/state"
import { deleteUnits, replyInteraction, saveRun, startSaved, useSaved } from "./flows"
import { formatBytes, isUnitTerminal, phaseLine, prettyJson, toneColor } from "./format"
import type { ServerLike } from "./host"
import { t } from "./i18n"
import type { WorkflowController } from "./model"
import { answerField, PanelState, type StartTarget } from "./panel-state"
import type { PluginContext } from "./types"

/** The interface language's BCP 47 tag, so `Intl` writes `2,6M` in Russian and `2.6M` in English. */
function localeTag(ctx: PluginContext): string | undefined {
  try {
    return ctx.GetService("I18n").Locale().tag
  } catch {
    return undefined
  }
}

/**
 * `elapsed · 2.6M tok · $0.12` as ONE text node, with the exact spend behind it on hover.
 *
 * One node, not three: the row is laid out by the host and a nested row of pieces cannot shrink or truncate with it,
 * so a narrow panel would overflow. `help` is the host's own tooltip, so the short figure stays the only thing drawn
 * and the grouped numbers (plus `in/out/reasoning/cache`) appear on hover.
 *
 * `usage: null` leaves the token slot out — a replayed Unit never ran here, so it spent nothing this Run and a `0`
 * would be a claim it did.
 */
function figureText(ctx: PluginContext, options: { usage: Usage | null; parts: Array<string | null> }): UiNode {
  const locale = localeTag(ctx)
  const tokens = options.usage ? `${formatTokens(totalTokens(options.usage), locale)} ${t(ctx, "label.tokens")}` : null
  const figures = [...options.parts, tokens].filter(Boolean).join(" · ")
  return ui.text(figures, {
    ...MUTED,
    ...(options.usage
      ? {
          help: tokenBreakdownText(options.usage, {
            locale,
            tokens: t(ctx, "label.tokensExact"),
            input: t(ctx, "label.tokensIn"),
            output: t(ctx, "label.tokensOut"),
            reasoning: t(ctx, "label.tokensReasoning"),
            cacheRead: t(ctx, "label.tokensCacheRead"),
            cacheWrite: t(ctx, "label.tokensCacheWrite"),
          }),
        }
      : {}),
  })
}

/** The shared drawing loop: one controller per location directory, one panel state per session. */
export interface Loop {
  readonly ctx: PluginContext
  readonly server: ServerLike
  readonly controllers: Map<string, WorkflowController>
  readonly panels: Map<string, PanelState>
  readonly controllerFor: (directory: string | undefined) => WorkflowController
  readonly changed: () => void
  /** The host signal fired on every change; a render reads its `.Version()` in the memo key to register the dependency. */
  readonly signal: ScriptSignal
  /** The answer field's editor, created once at setup (a render must not call `CreateEditor`). */
  readonly answerEditor: Editor
}

const MUTED = Object.freeze({ color: "text-weak" as const, size: 12 })
const TITLE = Object.freeze({ weight: "semibold" as const })

function toneText(text: string, tone: Tone, props: UiTextProps = {}): UiNode {
  return ui.text(text, { color: toneColor(tone), ...props })
}

function sectionLabel(text: string): UiNode {
  return ui.text(text, { size: 11, weight: "semibold", color: "text-weaker" })
}

// ---------------------------------------------------------------------------------------------------------------
// Panel entry
// ---------------------------------------------------------------------------------------------------------------

/** Render the whole side panel for one session. */
export function renderPanel(
  view: View,
  loop: Loop,
  props: PanelProps,
  start: () => StartTarget,
  onClose: () => void,
): UiNode {
  const sessionId = props.sessionId
  const directory = props.directory
  const controller = loop.controllerFor(directory)
  // The panel's server key comes from its session (PanelProps carries none); tabs open on that server.
  const serverID = loop.ctx.GetService("Sessions").Get(sessionId)?.serverId
  const ps = panelState(loop, sessionId, start())
  // Apply a fresh `start` (the composer badge jumping to a Run) without firing a signal mid-render: the tree built
  // just below already reflects the new navigation, and the host committed this render because `start` changed.
  ps.reseed(start())

  const state = controller.state
  const run = () => {
    const v = current(ps.nav)
    return v.kind === "library" ? null : (state.runs[v.runId]?.run ?? null)
  }
  const allUnits = () => run()?.units ?? []
  const units = () => {
    const selected = ps.phase
    return selected ? allUnits().filter((unit) => unit.phase === selected) : allUnits()
  }
  const entries = filterEntries(sessionEntries(state, sessionId), ps.nav.filter).toSorted(
    (a, b) => Number(b.live) - Number(a.live),
  )
  const savedList = ps.nav.filter === "all" ? controller.saved : []
  const libraryRows = () => entries.length + savedList.length

  // `/workflows answer` and the composer badge open a Run straight into answer mode.
  if (ps.autoAnswer) {
    const first = run()?.interactions[0]
    if (first) ps.beginAnswer(first)
    ps.autoAnswer = false
  }

  const openRun = (runId: string) => {
    ps.nav = push(ps.nav, { kind: "run", runId })
    void controller.open(runId).catch(() => {})
    loop.changed()
  }
  const goBack = () => {
    const previous = pop(ps.nav)
    if (previous) ps.nav = previous
    else onClose()
    loop.changed()
  }
  const chooseSaved = (listing: WorkflowListing) => void pickSaved(loop, controller, ps, listing, sessionId, serverID)

  const version = `${controller.version}:${loop.signal.Version()}`

  return view.Memo("panel", `${sessionId}:${version}`, () => {
    const v = current(ps.nav)
    const head = panelHead(loop, controller, ps, {
      crumbs: crumbs(loop, ps, run(), props),
      sessionId,
      serverID,
      onFilter: () => {
        ps.nav = cycleFilter(ps.nav)
        loop.changed()
      },
      onRefresh: () => void controller.refresh(),
    })

    const body =
      v.kind === "library"
        ? libraryPane(loop, controller, ps, entries, savedList, libraryRows(), chooseSaved, openRun)
        : v.kind === "run"
          ? runPane(loop, controller, ps, sessionId, run(), units(), {
              onBack: goBack,
              onOpenSession: (id) => openSession(loop, serverID, id),
              onOpenUnit: (index) => {
                const unit = units()[index]
                if (unit && v.kind === "run") {
                  ps.nav = push(ps.nav, { kind: "unit", runId: v.runId, unitId: unit.unitId })
                  loop.changed()
                }
              },
              onCursor: (index) => {
                ps.nav = setCursor(ps.nav, index, units().length)
                loop.changed()
              },
              onPhase: (name) => {
                ps.phase = ps.phase === name ? null : name
                loop.changed()
              },
              onAnswer: () => {
                ps.beginAnswer(run()?.interactions[0])
                loop.changed()
              },
            })
          : unitPane(
              loop,
              controller,
              ps,
              run(),
              v.kind === "unit" ? allUnits().find((u) => u.unitId === v.unitId) : undefined,
              {
                onBack: goBack,
                onOpenSession: (id) => openSession(loop, serverID, id),
              },
            )

    return ui.col({ w: "full", h: "full", gap: 0 }, [
      head,
      controller.error ? noteBar(controller.error, "error") : null,
      ps.note ? noteBar(ps.note.text, ps.note.tone) : null,
      ui.frame({ direction: "col", grow: 1, scrollY: true, gap: 8, px: 12, py: 10 }, body),
    ])
  })!
}

function panelState(loop: Loop, sessionId: string, start: StartTarget): PanelState {
  const existing = loop.panels.get(sessionId)
  if (existing) return existing
  const created = new PanelState(start)
  loop.panels.set(sessionId, created)
  return created
}

function crumbs(loop: Loop, ps: PanelState, run: Run | null, props: PanelProps): string[] {
  const v = current(ps.nav)
  const parts = [t(loop.ctx, "panel.titleSession")]
  if (v.kind !== "library") parts.push(run ? `${workflowName(run)} ${shortId(v.runId)}` : shortId(v.runId))
  if (v.kind === "unit") parts.push(t(loop.ctx, "label.unit"))
  void props
  return parts
}

// ---------------------------------------------------------------------------------------------------------------
// Header
// ---------------------------------------------------------------------------------------------------------------

function panelHead(
  loop: Loop,
  controller: WorkflowController,
  ps: PanelState,
  input: {
    crumbs: string[]
    sessionId: string
    serverID: string | undefined
    onFilter: () => void
    onRefresh: () => void
  },
): UiNode {
  const ctx = loop.ctx
  const v = current(ps.nav)
  const webLink = () => {
    const base = controller.webUrl?.replace(/\/$/, "")
    if (!base) return null
    return v.kind === "library" ? base : `${base}/runs/${v.runId}`
  }
  const crumbRow = ui.row(
    { align: "center", gap: 6, wrap: true, grow: 1 },
    input.crumbs.flatMap((part, index) => {
      const last = index === input.crumbs.length - 1
      const node = last
        ? ui.text(part, { weight: "semibold", truncate: true })
        : ui.button({
            text: part,
            variant: "ghost-muted",
            size: "small",
            onPress: () => {
              ps.nav = popTo(ps.nav, index + 1)
              loop.changed()
            },
          })
      return index === 0 ? [node] : [ui.text("›", MUTED), node]
    }),
  )
  const actions = ui.row({ align: "center", gap: 4 }, [
    v.kind === "library" && ps.nav.filter !== "all" ? ui.text(ps.nav.filter, MUTED) : null,
    v.kind === "library"
      ? ui.iconButton({
          icon: "align-right",
          label: t(ctx, "action.filter"),
          variant: "ghost-muted",
          size: "small",
          onPress: input.onFilter,
        })
      : null,
    webLink()
      ? ui.iconButton({
          icon: "globe",
          label: t(ctx, "action.openBrowser"),
          variant: "ghost-muted",
          size: "small",
          onPress: () => ctx.GetService("System").OpenExternal(webLink()!),
        })
      : null,
    ui.iconButton({
      icon: "refresh",
      label: t(ctx, "action.refresh"),
      variant: "ghost-muted",
      size: "small",
      onPress: input.onRefresh,
    }),
  ])
  return ui.frame(
    { direction: "row", align: "center", gap: 8, px: 12, py: 8, border: "border-weak", borderSides: [0, 0, 1, 0] },
    [crumbRow, actions],
  )
}

function noteBar(text: string, tone: Tone): UiNode {
  return ui.frame({ direction: "row", px: 12, py: 6, fill: "surface-1" }, [toneText(text, tone, { size: 12 })])
}

// ---------------------------------------------------------------------------------------------------------------
// Library
// ---------------------------------------------------------------------------------------------------------------

function libraryPane(
  loop: Loop,
  controller: WorkflowController,
  ps: PanelState,
  entries: LibraryEntry[],
  savedList: readonly WorkflowListing[],
  total: number,
  onChooseSaved: (listing: WorkflowListing) => void,
  openRun: (runId: string) => void,
): UiNode[] {
  const ctx = loop.ctx
  const cur = cursor(ps.nav, total)
  if (total === 0) {
    return [ui.text(t(ctx, ps.nav.filter === "all" ? "panel.empty" : "panel.emptyFilter"), MUTED)]
  }
  const rowsOut: UiNode[] = []
  let lastGroup: string | null = null
  const groupRow = (group: string) => {
    if (group === lastGroup) return
    lastGroup = group
    rowsOut.push(sectionLabel(group))
  }

  entries.forEach((entry, index) => {
    groupRow(t(ctx, entry.live ? "group.live" : "group.recent"))
    rowsOut.push(
      libraryRow(loop, controller, entry, index === cur, () => {
        if (cur !== index) {
          ps.nav = setCursor(ps.nav, index, total)
          loop.changed()
        } else openRun(entry.runId)
      }),
    )
  })
  savedList.forEach((listing, offset) => {
    const index = entries.length + offset
    groupRow(t(ctx, "group.saved"))
    rowsOut.push(
      savedRow(loop, listing, index === cur, () => {
        if (cur !== index) {
          ps.nav = setCursor(ps.nav, index, total)
          loop.changed()
        } else onChooseSaved(listing)
      }),
    )
  })
  return rowsOut
}

function libraryRow(
  loop: Loop,
  controller: WorkflowController,
  entry: LibraryEntry,
  selected: boolean,
  onPress: () => void,
): UiNode {
  const ctx = loop.ctx
  const look = runStatus(entry)
  const figures = [
    phasePosition(entry),
    entry.units ? `${entry.settledUnits}/${entry.units} ${t(ctx, "label.units")}` : "",
    formatElapsed(elapsedOf(entry, controller.now)),
  ].filter(Boolean)
  return ui.frame(
    {
      direction: "col",
      gap: 2,
      px: 10,
      py: 6,
      radius: 6,
      fill: selected ? "surface-selected" : undefined,
      onPress,
      hover: "surface-hover",
      focusable: true,
    },
    [
      ui.row({ align: "center", gap: 6 }, [
        toneText(`${look.glyph} ${look.word}`, look.tone, { size: 12 }),
        ui.text(workflowName(entry), { ...TITLE, truncate: true, shrink: true, grow: 1 }),
        entry.workflow.provenance === "inline"
          ? ui.badge({ text: t(ctx, "label.inline"), variant: "subtle", standard: true })
          : null,
      ]),
      figureText(ctx, { usage: entry.usage, parts: [...figures, formatCost(entry.usage.cost)] }),
    ],
  )
}

function savedRow(loop: Loop, listing: WorkflowListing, selected: boolean, onPress: () => void): UiNode {
  const ctx = loop.ctx
  const startable = savedArgs(listing).startable
  return ui.frame(
    {
      direction: "col",
      gap: 2,
      px: 10,
      py: 6,
      radius: 6,
      fill: selected ? "surface-selected" : undefined,
      onPress,
      hover: "surface-hover",
      focusable: true,
    },
    [
      ui.row({ align: "center", gap: 6 }, [
        toneText(`◇ ${t(ctx, "label.saved")}`, "info", { size: 12 }),
        ui.text(listing.key, { ...TITLE, truncate: true, shrink: true, grow: 1 }),
      ]),
      ui.row({ align: "center", gap: 6 }, [
        toneText(savedArgsText(listing), startable ? "muted" : "warning", { size: 12 }),
        listing.description ? ui.text(listing.description, { ...MUTED, truncate: true, shrink: true, grow: 1 }) : null,
      ]),
    ],
  )
}

// ---------------------------------------------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------------------------------------------

/**
 * Where "the session this Run was started from" points, and whether offering that trip is worth a button.
 *
 * `parentSessionID` is the session whose agent called the `workflow` tool (or, for a Run started with no session, a
 * synthetic "starter" session the service creates). The panel only lists Runs of the session it is open in, so in the
 * common case — the panel opened in the very session that started the Run — the button would just re-open the tab the
 * person is already looking at. It earns its place only from the composer badge or a notification, which open the
 * panel on another session. Hiding it there keeps the toolbar honest; the unit pane's "Transcript" button (a Unit's
 * own session) is unaffected.
 */
function parentSession(loop: Loop, run: Run, sessionId: string): { title: string } | null {
  if (!run.parentSessionID || run.parentSessionID === sessionId) return null
  const ref = loop.ctx.GetService("Sessions").Get(run.parentSessionID)
  return { title: ref?.title ?? "" }
}

function runPane(
  loop: Loop,
  controller: WorkflowController,
  ps: PanelState,
  sessionId: string,
  run: Run | null,
  units: Unit[],
  handlers: {
    onBack: () => void
    onOpenSession: (id: string) => void
    onOpenUnit: (index: number) => void
    onCursor: (index: number) => void
    onPhase: (name: string) => void
    onAnswer: () => void
  },
): UiNode[] {
  const ctx = loop.ctx
  if (!run) return [ui.text(t(ctx, "panel.loading"), MUTED)]
  const look = runStatus(run)
  const figures = [formatElapsed(elapsedOf(run, controller.now))].filter(Boolean)
  const cost = formatCost(run.usage.cost)
  const terminal = isTerminal(run.status)
  const lastError = run.errors[run.errors.length - 1]
  const result = prettyJson(run.resultPreview)
  const activity = controller.state.runs[run.runId]?.activity ?? null
  const activityLines = (activity ?? run.logs.map((message) => ({ message, kind: "log", time: run.startedAt }))).slice(
    -5,
  )

  const out: UiNode[] = []

  // Computed once: the toolbar reads it twice (whether to draw the button, and its tooltip).
  const parent = parentSession(loop, run, sessionId)

  out.push(
    ui.frame({ direction: "col", gap: 4, px: 12, py: 8, radius: 8, fill: "surface-1" }, [
      ui.row({ align: "center", gap: 6 }, [
        toneText(`${look.glyph} ${look.word}`, look.tone, { size: 12 }),
        ui.text(workflowName(run), { ...TITLE, grow: 1, shrink: true, truncate: true }),
        figureText(ctx, { usage: run.usage, parts: [...figures, cost] }),
      ]),
      run.workflow.description ? ui.text(run.workflow.description, { ...MUTED, shrink: true, maxLines: 2 }) : null,
      phaseChips(loop, ps, run, handlers.onPhase),
      run.budget.total !== null
        ? ui.text(
            t(ctx, "label.budget", {
              meter: meter(run.tokensSpent / (run.budget.total || 1), 10),
              spent: formatTokens(run.tokensSpent, localeTag(ctx)),
              total: formatTokens(run.budget.total ?? 0, localeTag(ctx)),
            }),
            { ...MUTED, help: t(ctx, "label.budgetHelp") },
          )
        : null,
    ]),
  )

  out.push(
    ui.row({ gap: 6, wrap: true, align: "center" }, [
      !terminal
        ? ui.button({
            text: t(ctx, "action.stop"),
            icon: "stop",
            variant: "danger",
            size: "small",
            onPress: () => void controller.stopRun(run.runId),
          })
        : null,
      terminal
        ? ui.button({
            text: t(ctx, "action.resume"),
            icon: "outline-rotate-clockwise",
            variant: "neutral",
            size: "small",
            onPress: async () => {
              const runId = await controller.resumeRun(run.runId)
              if (runId)
                loop.ctx
                  .GetService("Toast")
                  .Show({ title: t(ctx, "toast.resumed", { name: workflowName(run) }), variant: "success" })
            },
          })
        : null,
      terminal
        ? ui.button({
            text: t(ctx, "action.save"),
            icon: "download",
            variant: "neutral",
            size: "small",
            onPress: () => void saveRun(ctx, controller, run.runId, run.workflow.name),
          })
        : null,
      terminal && run.cleanup !== "done"
        ? ui.button({
            text: t(ctx, "action.deleteUnits"),
            icon: "trash",
            variant: "danger",
            size: "small",
            onPress: () => void deleteUnits(ctx, controller, run),
          })
        : null,
      parent
        ? ui.button({
            text: t(ctx, "action.parentSession"),
            icon: "prompt",
            variant: "ghost-muted",
            size: "small",
            // Where the button leads, spelled out: the session's title when it can be read, else what the action does.
            help: parent.title
              ? `${t(ctx, "action.parentSessionHelp")}: ${parent.title}`
              : t(ctx, "action.parentSessionHelp"),
            onPress: () => handlers.onOpenSession(run.parentSessionID),
          })
        : null,
    ]),
  )

  // Leave answer mode when the interaction settled elsewhere (the web form, another surface, a timeout) — the same
  // rule the TUI applies (src/tui/views.tsx). `answerView` renders the held snapshot, so without this a resolved
  // question keeps its form on screen though the Run no longer waits; any state refresh re-renders this pane and
  // prunes, so the form clears within the heartbeat even when no live event arrives.
  if (ps.answer && !ps.sending && settledElsewhere(ps.answer, run)) {
    ps.answer = null
    ps.note = { text: t(ctx, "ask.settledElsewhere"), tone: "muted" }
  }

  // Answer mode, or the waiting prompt.
  if (ps.answer) {
    out.push(...answerView(loop, controller, ps))
  } else if (run.interactions[0]) {
    const first = run.interactions[0]
    out.push(
      ui.frame({ direction: "row", align: "center", gap: 8, px: 10, py: 8, radius: 6, fill: "status-warning-bg" }, [
        ui.text(`△ ${first.questions[0]?.header ?? first.kind}: ${first.questions[0]?.prompt ?? ""}`, {
          size: 12,
          grow: 1,
          wrap: true,
        }),
        ui.button({ text: t(ctx, "action.answer"), variant: "contrast", size: "small", onPress: handlers.onAnswer }),
      ]),
    )
  }

  out.push(
    ui.row({ align: "center", gap: 6 }, [
      sectionLabel(t(ctx, "section.units")),
      units.length
        ? ui.text(
            t(ctx, "label.unitsProgress", { settled: settledUnits({ units: [...units] }), total: units.length }),
            MUTED,
          )
        : null,
    ]),
  )
  if (units.length === 0) out.push(ui.text(t(ctx, "units.none"), MUTED))
  else {
    const cur = cursor(ps.nav, units.length)
    units.forEach((unit, index) => {
      out.push(
        unitRow(loop, controller, unit, index === cur && !ps.answer, () => {
          if (cur === index) handlers.onOpenUnit(index)
          else handlers.onCursor(index)
        }),
      )
    })
  }

  if (lastError) {
    out.push(
      ui.frame({ direction: "col", gap: 2, px: 10, py: 8, radius: 6, fill: "status-danger-bg" }, [
        toneText(`✗ ${t(ctx, "label.errors", { count: run.errors.length })}`, "error", { ...TITLE, size: 12 }),
        ui.text(lastError.error, { size: 12, wrap: true }),
      ]),
    )
  }
  if (result) {
    out.push(sectionLabel(t(ctx, "section.result")))
    out.push(ui.code({ content: result, wrap: true }))
  }
  if (activityLines.length > 0) {
    out.push(sectionLabel(t(ctx, "section.activity")))
    out.push(ui.code({ content: activityLines.map((entry) => entry.message).join("\n"), wrap: true }))
  }
  return out
}

function phaseChips(loop: Loop, ps: PanelState, run: Run, onPhase: (name: string) => void): UiNode | null {
  const parts = phaseLine(run)
  if (parts.length === 0) return null
  return ui.row({ gap: 4, wrap: true, align: "center" }, [
    ...parts.map((part, index) => {
      const name = run.phases[index]!
      return ui.button({
        text: part.text,
        variant: ps.phase === name ? "contrast" : "ghost-muted",
        size: "small",
        onPress: () => onPhase(name),
      })
    }),
    ps.phase
      ? ui.button({
          text: t(loop.ctx, "action.showAllUnits"),
          variant: "ghost-muted",
          size: "small",
          onPress: () => onPhase(ps.phase!),
        })
      : null,
  ])
}

function unitRow(
  loop: Loop,
  controller: WorkflowController,
  unit: Unit,
  selected: boolean,
  onPress: () => void,
): UiNode {
  const ctx = loop.ctx
  const look = unitStatus(unit.status)
  const replayed = unit.status === "replayed"
  const figures = [unitElapsed(unit, controller.now)].filter(Boolean)
  return ui.frame(
    {
      direction: "row",
      align: "center",
      gap: 8,
      px: 10,
      py: 6,
      radius: 6,
      fill: selected ? "surface-selected" : undefined,
      onPress,
      hover: "surface-hover",
      focusable: true,
    },
    [
      toneText(`${look.glyph} ${look.word}`, look.tone, { size: 12 }),
      ui.text(unitName(unit), { grow: 1, truncate: true }),
      figureText(ctx, {
        usage: replayed ? null : unit.usage,
        parts: [...figures, replayed ? null : formatCost(unit.usage.cost)],
      }),
    ],
  )
}

// ---------------------------------------------------------------------------------------------------------------
// Unit
// ---------------------------------------------------------------------------------------------------------------

function unitPane(
  loop: Loop,
  controller: WorkflowController,
  ps: PanelState,
  run: Run | null,
  unit: Unit | undefined,
  handlers: { onBack: () => void; onOpenSession: (id: string) => void },
): UiNode[] {
  const ctx = loop.ctx
  if (!run || !unit) return [ui.text(t(ctx, "panel.loading"), MUTED)]
  const look = unitStatus(unit.status)
  const model = unit.model.resolved ?? unit.model.requested
  const details = [unit.subagent, model ?? "", unit.phase ?? "", unit.schema ? t(ctx, "unit.typed") : ""]
    .filter(Boolean)
    .join(" · ")
  const figures = [
    unit.startedAt ? formatElapsed((unit.endedAt ?? controller.now) - unit.startedAt) : t(ctx, "unit.notStarted"),
  ].filter(Boolean)
  const output = prettyJson(unit.output)
  const typed = !!unit.schema && /^[[{]/.test(output?.trim() ?? "")
  void ps

  const out: UiNode[] = []
  out.push(
    ui.row({ gap: 6, wrap: true, align: "center" }, [
      ui.button({
        text: t(ctx, "action.back"),
        icon: "arrow-left",
        variant: "ghost-muted",
        size: "small",
        onPress: handlers.onBack,
      }),
      unit.sessionID
        ? ui.button({
            text: t(ctx, "action.transcript"),
            icon: "prompt",
            variant: "ghost-muted",
            size: "small",
            onPress: () => handlers.onOpenSession(unit.sessionID!),
          })
        : null,
      !isUnitTerminal(unit.status)
        ? ui.button({
            text: t(ctx, "action.stopUnit"),
            icon: "stop",
            variant: "neutral",
            size: "small",
            onPress: () => void controller.stopUnit(run.runId, unit.unitId),
          })
        : null,
      !isUnitTerminal(unit.status)
        ? ui.button({
            text: t(ctx, "action.restartUnit"),
            icon: "outline-rotate-clockwise",
            variant: "neutral",
            size: "small",
            onPress: () => void controller.restartUnit(run.runId, unit.unitId),
          })
        : null,
    ]),
  )
  out.push(
    ui.frame({ direction: "col", gap: 4, px: 12, py: 8, radius: 8, fill: "surface-1" }, [
      ui.row({ align: "center", gap: 6, wrap: true }, [
        toneText(`${look.glyph} ${look.word}`, look.tone, { size: 12 }),
        ui.text(unitName(unit), { ...TITLE, grow: 1 }),
        figureText(ctx, { usage: unit.usage, parts: [...figures, formatCost(unit.usage.cost)] }),
      ]),
      ui.text(details, MUTED),
      unit.error ? toneText(`✗ ${unit.error}`, "error", { size: 12, wrap: true }) : null,
    ]),
  )
  out.push(sectionLabel(t(ctx, "section.prompt")))
  out.push(ui.code({ content: unit.prompt, wrap: true }))
  out.push(sectionLabel(t(ctx, "section.output")))
  if (!output) out.push(ui.text(t(ctx, "unit.noOutput"), MUTED))
  else
    out.push(
      typed ? ui.code({ content: output, language: "json", wrap: true }) : ui.code({ content: output, wrap: true }),
    )
  return out
}

// ---------------------------------------------------------------------------------------------------------------
// Answer
// ---------------------------------------------------------------------------------------------------------------

function answerView(loop: Loop, controller: WorkflowController, ps: PanelState): UiNode[] {
  const ctx = loop.ctx
  const state = ps.answer!
  const run = controller.state.runs[state.runId]?.run
  const question = currentQuestion(state)
  const multiple = question?.multiple === true
  const interaction = run?.interactions.find((candidate) => candidate.interactionId === state.interactionId)
  const out: UiNode[] = []

  const kindLabel = () => {
    if (!interaction) return t(ctx, "ask.kindUnit")
    if (interaction.kind === "permission") return t(ctx, "ask.kindPermission")
    if (interaction.approval)
      return t(ctx, interaction.approval.action === "save" ? "ask.kindApprovalSave" : "ask.kindApprovalRun")
    if (interaction.form) return t(ctx, "ask.kindForm")
    return interaction.origin === "script" ? t(ctx, "ask.kindScript") : t(ctx, "ask.kindUnit")
  }
  const progress =
    state.questions.length > 1
      ? `  ${t(ctx, "ask.progress", { current: state.index + 1, total: state.questions.length })}`
      : ""

  out.push(
    ui.frame({ direction: "col", gap: 6, px: 12, py: 10, radius: 8, border: "border-weak" }, [
      ui.text(`△ ${kindLabel()}${question?.header ? ` · ${question.header}` : ""}${progress}`, {
        size: 11,
        color: "text-weaker",
      }),
      ui.text(question?.prompt ?? "", { wrap: true, weight: "semibold" }),
      interaction?.permission
        ? ui.text(
            `${interaction.permission.action}: ${interaction.permission.resources.join(", ") || t(ctx, "ask.noResource")}`,
            MUTED,
          )
        : null,
      interaction?.approval
        ? ui.text(
            `${t(ctx, "ask.approvalMeta", { size: formatBytes(interaction.approval.bytes), sha: interaction.approval.sha256.slice(0, 12) })}${interaction.approval.target ? ` → ${interaction.approval.target}` : ""}`,
            MUTED,
          )
        : null,
      interaction?.approval ? ui.code({ content: interaction.approval.source, language: "ts" }) : null,
    ]),
  )

  rows(state).forEach((row, index) => {
    const active = index === state.cursor && !state.typing
    const label =
      row.kind === "custom"
        ? row.typed.length
          ? row.typed.join(", ")
          : row.label
        : `${multiple ? (row.checked ? "[✓] " : "[ ] ") : ""}${row.label}${row.description ? ` — ${row.description}` : ""}${row.kind === "option" && row.recommended ? `  ✦ ${t(ctx, "ask.recommended")}` : ""}`
    out.push(
      ui.frame(
        {
          direction: "row",
          align: "center",
          gap: 8,
          px: 10,
          py: 6,
          radius: 6,
          fill: active ? "surface-selected" : undefined,
          outline: active ? "border-focus" : undefined,
          onHover: () => {
            if (ps.answer && !ps.answer.typing && ps.answer.cursor !== index) {
              ps.answer = { ...ps.answer, cursor: index }
              loop.changed()
            }
          },
          onPress: () => void answerPick(loop, controller, ps, index, multiple),
          focusable: true,
        },
        [
          ui.text(`${index + 1}.`, MUTED),
          ui.text(label, { grow: 1, wrap: true }),
          row.kind === "option" && !multiple && row.checked ? toneText("✓", "success") : null,
        ],
      ),
    )
  })

  if (state.typing) {
    // Two lessons from the Configurator's Psychoscript panel (`openconfigurer`, `ps/sections/common.ts`), both
    // load-bearing for a text field in this host:
    //
    // 1. `key` holds the field's identity across the panel's redraws. The panel rebuilds on the elapsed-time tick and
    //    on every run event, and without a key the host cannot tell the old field from the new one — focus and caret
    //    go with it.
    // 2. The editor owns the text: no `SetText` here. Syncing it from panel state on every render is what erased
    //    typing (the state copy was never updated on input). See `answerField` in `./panel-state`.
    //
    // No `Changed` subscription: the panel does not need the text while it is being typed (unlike the Configurator's
    // search box, which applies the query). `onSubmit` reads it straight from the editor, so redraws cost nothing.
    //
    // If a live window still loses the caret here, the next step is the Configurator's other trick: lift the field out
    // of this `view.Memo` so it is rebuilt as a bare node on every frame. `key` alone is the first thing to try.
    out.push(
      ui.field({
        key: "answer",
        editor: loop.answerEditor,
        placeholder: t(ctx, "ask.placeholder"),
        onSubmit: () => {
          void answerText(loop, controller, ps, loop.answerEditor.Text())
        },
      }),
    )
  }

  out.push(
    ui.row({ gap: 8, align: "center", wrap: true }, [
      multiple && !state.typing
        ? ui.button({
            text: t(ctx, "action.choose"),
            variant: "contrast",
            size: "small",
            disabled: ps.sending,
            onPress: () => void answerConfirm(loop, controller, ps),
          })
        : null,
      ui.button({
        text: t(ctx, "action.dismiss"),
        variant: "ghost-muted",
        size: "small",
        disabled: ps.sending,
        onPress: () => void answerDismiss(loop, controller, ps),
      }),
      ps.sending ? ui.text(t(ctx, "ask.sending"), MUTED) : null,
    ]),
  )
  return out
}

async function answerPick(
  loop: Loop,
  controller: WorkflowController,
  ps: PanelState,
  index: number,
  multiple: boolean,
): Promise<void> {
  const state = ps.answer
  if (!state) return
  if (multiple) {
    ps.answer = toggle({ ...state, cursor: index })
    loop.changed()
    return
  }
  await answerStep(loop, controller, ps, pick(state, index + 1))
  if (ps.answer?.typing) loop.answerEditor.Focus()
}

async function answerConfirm(loop: Loop, controller: WorkflowController, ps: PanelState): Promise<void> {
  if (ps.answer) await answerStep(loop, controller, ps, confirm(ps.answer))
}

async function answerText(loop: Loop, controller: WorkflowController, ps: PanelState, text: string): Promise<void> {
  if (!ps.answer) return
  // Clear before stepping: the field is the only copy, so whichever way the step goes (sent, failed, no longer
  // pending) the next entry starts empty. A failed send keeps the *question* (the caller re-enters typing), not the
  // text — matching what the old renderer did by resetting its buffer here.
  answerField.clear(loop.answerEditor)
  await answerStep(loop, controller, ps, submitText(ps.answer, text))
}

async function answerStep(
  loop: Loop,
  controller: WorkflowController,
  ps: PanelState,
  result: { state: AnswerState; submit?: string[][] },
): Promise<void> {
  // Entering the field (space/enter on the "type your own" row, on this question or the next one) starts from an
  // empty editor: the host keeps one editor per plugin, so a previous question's leftover text would otherwise show
  // up in the next one. The editor is the only copy of the text, so this is the one transition that has to touch it.
  if (result.state.typing && !ps.answer?.typing) answerField.clear(loop.answerEditor)
  ps.answer = result.state
  loop.changed()
  if (!result.submit) return
  const interaction = pendingInteraction(controller, ps.answer)
  if (!interaction) {
    ps.answer = null
    loop.changed()
    return
  }
  ps.sending = true
  loop.changed()
  const error = await replyInteraction(loop.ctx, controller, interaction, result.submit)
  ps.sending = false
  if (error) {
    ps.note = { text: t(loop.ctx, "ask.notSent", { error }), tone: "error" }
    ps.answer = startAnswer(interaction)
  } else {
    ps.answer = null
    ps.note = { text: t(loop.ctx, "ask.answerSent"), tone: "success" }
  }
  loop.changed()
}

async function answerDismiss(loop: Loop, controller: WorkflowController, ps: PanelState): Promise<void> {
  const interaction = pendingInteraction(controller, ps.answer)
  if (!interaction) return
  answerField.clear(loop.answerEditor) // Leaving answer mode for good: the field's text goes with it.
  ps.sending = true
  loop.changed()
  const error = await replyInteraction(loop.ctx, controller, interaction, null)
  ps.sending = false
  ps.answer = null
  ps.note = error
    ? { text: t(loop.ctx, "ask.notDismissed", { error }), tone: "error" }
    : { text: t(loop.ctx, "ask.dismissed"), tone: "muted" }
  loop.changed()
}

function pendingInteraction(controller: WorkflowController, state: AnswerState | null): PendingInteraction | undefined {
  if (!state) return undefined
  const run = controller.state.runs[state.runId]?.run
  return run?.interactions.find((candidate) => candidate.interactionId === state.interactionId)
}

// ---------------------------------------------------------------------------------------------------------------
// Saved Workflow choice
// ---------------------------------------------------------------------------------------------------------------

async function pickSaved(
  loop: Loop,
  controller: WorkflowController,
  ps: PanelState,
  listing: WorkflowListing,
  originSessionID: string,
  serverID: string | undefined,
): Promise<void> {
  const ctx = loop.ctx
  const runInSession = "run-in-session"
  const startNow = "start-now"
  const startable = savedArgs(listing).startable
  const choice = await ctx.GetService("Dialog").SelectAsync({
    title: t(ctx, "saved.runTitle", { key: listing.key }),
    options: [
      { value: runInSession, label: t(ctx, "action.runInSession"), description: listing.description },
      ...(startable ? [{ value: startNow, label: t(ctx, "action.startNow") }] : []),
    ],
  })
  if (choice === runInSession) {
    await useSaved(ctx, listing, originSessionID, serverID)
    return
  }
  if (choice === startNow) {
    const runId = await startSaved(ctx, controller, listing)
    if (runId) {
      ps.nav = push(ps.nav, { kind: "run", runId })
      void controller.open(runId).catch(() => {})
      loop.changed()
    }
  }
}

function openSession(loop: Loop, serverID: string | undefined, sessionID: string): void {
  if (serverID) loop.ctx.GetService("Tabs").Open({ server: serverID, sessionId: sessionID, focus: true })
}

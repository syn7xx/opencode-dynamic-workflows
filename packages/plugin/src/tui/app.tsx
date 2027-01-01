/**
 * TUI setup: connect to the workflow service over plugin RPC, keep the location's Runs current, say "a person
 * is here" (attach heartbeat), and register every surface — the `/workflows` page, the session panel, the
 * composer strip, the sidebar block, commands and keybinds, toasts and attention.
 */
import type { Context } from "@opencode/plugin/tui/context"
import { createSignal } from "solid-js"
import { Show } from "solid-js"

import { formatClock } from "../progress"
import type { PendingInteraction, Run, Unit, WorkflowListing } from "../protocol"
import { isTerminal } from "../runs"
import { WorkflowRpc } from "../service/rpc"
import { formAnswer, findForm } from "../ui/answer"
import { bindApi, errorText } from "../ui/api"
import {
  cleanupPending,
  cleanupRun,
  cleanupTargets,
  fetchHelperSessions,
  pendingVolume,
  unitOnlyDiscovery,
  type ListSessions,
} from "../ui/cleanup"
import { savedArgs, savedCommand, shortId, workflowName } from "../ui/format"
import type { ConfigEntry } from "../ui/settings-source"
import {
  anyLive,
  emptyState,
  libraryEntries,
  sessionEntries,
  waitingRuns,
  type Effect,
  type SyncState,
} from "../ui/state"
import { WorkflowSync } from "../ui/sync"
import { SettingsPage } from "./settings"
import { SettingsScreen } from "./settings-view"
import { LibraryPage, PANEL, RunPanel, SidebarRuns, Strip, type Actions, type Wf } from "./views"

export const ROUTE = "workflows"
const HEARTBEAT_MS = 20_000
const ATTACH_TTL_MS = 45_000

export function setupWorkflowsTui(context: Context): () => void {
  const location = context.location ?? context.data.location.default()
  const { api, events } = bindApi(context.client.rpc(WorkflowRpc as never), location)
  const surface = `tui:${crypto.randomUUID().slice(0, 8)}`

  const [state, setState] = createSignal<SyncState>(emptyState())
  const [error, setError] = createSignal<string | null>(null)
  const [now, setNow] = createSignal(Date.now())
  const [panelTarget, setPanelTarget] = createSignal<{ runId?: string; answer?: boolean } | undefined>(undefined)
  const [panelFocus, setPanelFocus] = createSignal(false)
  const [savedWorkflows, setSavedWorkflows] = createSignal<readonly WorkflowListing[]>([])
  type Route = ReturnType<Context["ui"]["router"]["current"]>
  /** Where "back" goes, one frame per plugin route entered: the session or library you came from. A stack, so
   * session → library → back → session unwinds in order. (Settings is a dialog, not a route: it never touches it.) */
  const returnStack: Route[] = []
  const returnTo = () => returnStack.at(-1) ?? null

  const toast = (
    message: string,
    variant: "info" | "success" | "warning" | "error" = "info",
    extra: { title?: string; sessionID?: string; duration?: number } = {},
  ) => context.ui.toast.show({ message, variant, ...extra })

  const runOf = (runId: string): Run | null => sync.current.runs[runId]?.run ?? null

  const onNotice = (effect: Extract<Effect, { kind: "waiting" | "ended" }>) => {
    const run = runOf(effect.runId)
    if (!run) return
    const name = workflowName(run)
    if (effect.kind === "waiting") {
      const interaction = effect.interaction
      const question = interaction.questions[0]
      const what =
        interaction.kind === "approval"
          ? interaction.approval?.action === "save"
            ? "wants approval to be saved"
            : "wants approval to run"
          : interaction.kind === "permission"
            ? `needs a permission: ${interaction.permission?.action ?? ""}`
            : `asks: ${question?.prompt ?? question?.header ?? ""}`
      toast(`${name} ${what} — /workflows answer`, "warning", {
        title: "Workflow waiting",
        sessionID: run.parentSessionID,
        duration: 10_000,
      })
      void context.attention
        .notify({
          title: `Workflow ${name}`,
          message: `${name} ${what}`,
          sound: { name: interaction.kind === "question" ? "question" : "permission" },
          notification: { when: "blurred" },
        })
        .catch(() => {})
      return
    }
    const ok = run.status === "succeeded"
    toast(
      `${name} ${run.status}${run.resultPreview ? ` — ${run.resultPreview}` : ""}`,
      ok ? "success" : run.status === "failed" ? "error" : "info",
      { title: "Workflow finished", sessionID: run.parentSessionID },
    )
    void context.attention
      .notify({
        title: `Workflow ${name}`,
        message: `${name} ${run.status}`,
        sound: { name: ok ? "done" : "error", when: "blurred" },
        notification: { when: "blurred" },
      })
      .catch(() => {})
  }

  const sync = new WorkflowSync({ api, events, onState: setState, onNotice, onError: setError })

  const sessionInView = () => {
    const route = context.ui.router.current()
    return route.type === "session" ? route.sessionID : undefined
  }
  /** The session the user came from: the one in view, or the one `/workflows` was opened over. */
  const originSession = () => {
    const back = returnTo()
    return sessionInView() ?? (back?.type === "session" ? back.sessionID : undefined)
  }

  // Loads can overlap (start, page open, refresh, save): only the newest one's answer is kept.
  let savedLoads = 0
  const loadSaved = async () => {
    const load = ++savedLoads
    try {
      const { workflows } = await api.listWorkflows()
      if (load === savedLoads) setSavedWorkflows(workflows)
    } catch (err) {
      if (load === savedLoads) setError(`saved Workflows: ${errorText(err)}`)
    }
  }

  const heartbeat = async () => {
    const sessionID = sessionInView()
    try {
      await api.attach({ surface, ...(sessionID ? { sessionID } : {}), ttlMs: ATTACH_TTL_MS })
    } catch (err) {
      setError(`attach: ${errorText(err)}`)
    }
    await sync.poll()
  }

  void heartbeat()
  void loadSaved()
  void sync.start().then(() => {
    const waiting = waitingRuns(sync.current)
    if (waiting.length > 0)
      toast(
        `${waiting.length} workflow${waiting.length === 1 ? " is" : "s are"} waiting for an answer — /workflows answer`,
        "warning",
        { title: "Workflows" },
      )
  })
  const beat = setInterval(() => void heartbeat(), HEARTBEAT_MS)
  const tick = setInterval(() => {
    if (anyLive(state())) setNow(Date.now())
  }, 1_000)

  // --- actions -------------------------------------------------------------------------------------------------

  const attempt = async <T,>(label: string, work: () => Promise<T>): Promise<T | null> => {
    try {
      return await work()
    } catch (err) {
      toast(`${label}: ${errorText(err)}`, "error")
      return null
    }
  }

  const ask = async (title: string, message: string, confirmLabel: string) =>
    (await context.ui.dialog.confirm({ title, message, label: { confirm: confirmLabel, cancel: "Cancel" } })) === true

  // The honest volume both confirm texts state: only helpers discovery found — marker-matched forks and orphans as
  // targets, plus parentID children removed by the cascade with their Unit. Found by neither = not promised.
  const volumeClause = (units: number, marked: number, cascade: number) => {
    const helpers = marked + cascade
    return (
      `${units} Unit session${units === 1 ? "" : "s"} and ${helpers} helper session${helpers === 1 ? "" : "s"}` +
      ` (${marked} marker-matched + ${cascade} Unit children removed by the cascade)`
    )
  }

  // The shared cleanupRun passes where the session lives (unit.location ?? run.location); a worktree Unit's
  // session must be deleted there, not in the window's routed directory.
  const removeSession = async (sessionID: string, directory?: string) => {
    const at = directory ? { headers: { "x-opencode-directory": encodeURIComponent(directory) } } : undefined
    await context.client.session.remove({ sessionID }, at)
  }

  // The listing half of cleanup discovery: the same client the removal half uses, scoped per directory.
  const listSessions: ListSessions = (input) => context.client.session.list(input)

  /** Push the current route as the "back" target when it differs from the plugin route we are entering. */
  const rememberReturn = (name: string, stack: Route[]) => {
    const route = context.ui.router.current()
    if (route.type === "plugin" && route.name === name) return
    stack.push(route)
  }

  const openRoute = (target: { runId?: string; unitId?: string; answer?: boolean } = {}) => {
    rememberReturn(ROUTE, returnStack)
    context.ui.router.navigate({ type: "plugin", name: ROUTE, data: { ...target, at: Date.now() } })
  }

  const leaveRoute = () => {
    const target = returnStack.pop() ?? null
    if (!target) {
      context.ui.router.navigate({ type: "home" })
      return
    }
    // The library is a plugin route: go back to it in place.
    if (target.type === "plugin" && target.name === ROUTE) {
      context.ui.router.navigate({ type: "plugin", name: ROUTE })
      return
    }
    // A session: focus its existing window/tab instead of opening a new one (`router.navigate` would create a
    // second view of the same session). Fall back to the route only when tabs are unavailable.
    if (target.type === "session" && context.ui.tabs.enabled() && context.ui.tabs.focus(target.sessionID)) return
    if (target.type !== "plugin") context.ui.router.navigate(target)
    else context.ui.router.navigate({ type: "home" })
  }

  /** The Run a session panel should show: waiting first, then live, then the latest. */
  const bestRunFor = (sessionID: string): string | undefined => {
    const entries = sessionEntries(state(), sessionID)
    return (entries.find((entry) => entry.live && entry.waiting) ?? entries.find((entry) => entry.live) ?? entries[0])
      ?.runId
  }

  const openPanel = (runId?: string, sessionID?: string, answer = false) => {
    const inView = sessionID ?? sessionInView()
    const runFor = runId ?? (inView ? bestRunFor(inView) : undefined)
    const run = runFor ? sync.current.runs[runFor]?.entry : undefined
    // A panel belongs to a session: show a Run in its own session's panel, or on the page outside one.
    if (run && run.parentSessionID !== sessionInView()) {
      if (context.ui.tabs.enabled() && context.data.session.get(run.parentSessionID)) {
        context.ui.tabs.focus(run.parentSessionID)
      } else {
        openRoute({ runId: run.runId, answer })
        return
      }
    }
    setPanelTarget(runFor ? { runId: runFor, answer } : undefined)
    setPanelFocus(true)
    if (!context.ui.panel.open(PANEL)) openRoute(runFor ? { runId: runFor, answer } : {})
  }

  const answerFirst = () => {
    const waiting = waitingRuns(state())
    const first = waiting.find((run) => run.parentSessionID === sessionInView()) ?? waiting[0]
    if (!first) {
      toast("No workflow is waiting for an answer.", "info")
      return
    }
    openPanel(first.runId, first.parentSessionID, true)
  }

  const replyForm = async (
    run: Run,
    interaction: PendingInteraction,
    answers: string[][] | null,
  ): Promise<string | null> => {
    const formID = interaction.form!.formID
    const unit = run.units.find((candidate) => candidate.unitId === interaction.unitId)
    const at = { directory: unit?.location ?? run.location }
    await context.data.session.form.sync(interaction.sessionID, at)
    const form = findForm(context.data.session.form.list(interaction.sessionID, at), formID)
    if (!form) return "the form is no longer pending"
    if (answers === null) {
      await context.data.session.form.cancel({ sessionID: interaction.sessionID, formID }, at)
      return null
    }
    const mapped = formAnswer(form.fields, answers)
    if ("error" in mapped) return mapped.error
    await context.data.session.form.reply({ sessionID: interaction.sessionID, formID, answer: mapped.answer }, at)
    return null
  }

  const actions: Actions = {
    async stopRun(run) {
      if (
        !(await ask(
          "Stop Run?",
          `Stop ${workflowName(run)} (${shortId(run.runId)})? Running Units are interrupted.`,
          "Stop",
        ))
      )
        return
      if (await attempt("Stop", () => api.stopRun({ runId: run.runId }))) toast(`Stopping ${workflowName(run)}.`)
    },
    async resumeRun(run) {
      const out = await attempt("Resume", () => api.resumeRun({ runId: run.runId }))
      if (out)
        toast(
          `Resumed ${workflowName(run)} as ${shortId(out.runId)}: finished Units replay, the rest run live.`,
          "success",
        )
      return out?.runId ?? null
    },
    async saveRun(run) {
      const name = await context.ui.dialog.prompt({
        title: "Save as a durable Workflow",
        description: "Writes the Run's script to .opencode/workflows/<name>.ts",
        placeholder: run.workflow.name,
        value: run.workflow.provenance === "inline" ? run.workflow.name : `${run.workflow.name}-copy`,
      })
      if (!name) return
      const saved = await attempt("Save", () => api.saveRun({ runId: run.runId, name }))
      if (!saved) return
      toast(`Saved as "${saved.key}" (${saved.path}).`, "success")
      void loadSaved()
    },
    async cleanupRun(run) {
      if (!isTerminal(run.status)) {
        toast("Stop the Run before deleting its Unit sessions.", "warning")
        return
      }
      // Discovery before the confirm: the text's numbers are exactly what cleanupRun then deletes (passed through).
      // A failed listing falls back to Unit sessions only — a broken listing must not block what is reachable.
      const discovery =
        (await attempt("Clean up", () => fetchHelperSessions(run, listSessions))) ?? unitOnlyDiscovery(run)
      if (discovery.targets.length === 0) {
        toast("This Run has no Unit sessions to delete.")
        return
      }
      const marked = discovery.targets.length - cleanupTargets(run).length
      if (
        !(await ask(
          "Delete Unit and helper sessions?",
          `Delete ${volumeClause(cleanupTargets(run).length, marked, discovery.cascadeCount)} of ${workflowName(run)}? Their transcripts leave OpenCode; the Run's record stays.`,
          "Delete",
        ))
      )
        return
      const outcome = await attempt("Clean up", () =>
        cleanupRun(run, { api, remove: removeSession, list: listSessions }, discovery),
      )
      if (!outcome) return
      toast(
        `Deleted ${outcome.deleted} session${outcome.deleted === 1 ? "" : "s"}${outcome.failures.length ? `; ${outcome.failures.length} failed (${outcome.failures[0]!.error})` : ""}.`,
        outcome.failures.length ? "warning" : "success",
      )
      await sync.hydrate(run.runId)
    },
    async cleanupPending() {
      const finished = libraryEntries(state()).filter((entry) => isTerminal(entry.status))
      if (finished.length === 0) {
        toast("No finished Runs.")
        return
      }
      // Discovery over every terminal pending Run, summed — the bulk confirm states the same total, and the
      // discoveries are reused by the deletion below so the bulk action lists each Run once.
      const volume = await attempt("Clean up", () => pendingVolume(finished, { api, list: listSessions }))
      if (!volume) return
      if (volume.runs === 0 || volume.units + volume.marked + volume.cascade === 0) {
        toast("No finished Run is marked for cleanup.")
        return
      }
      if (
        !(await ask(
          "Clean up finished Runs?",
          `Delete ${volumeClause(volume.units, volume.marked, volume.cascade)} of ${volume.runs} finished Run${volume.runs === 1 ? "" : "s"} marked for cleanup (retention: pending)? Runs not marked are left alone; their transcripts leave OpenCode.`,
          "Clean up",
        ))
      )
        return
      const outcomes = await attempt("Clean up", () =>
        cleanupPending(finished, { api, remove: removeSession, list: listSessions }, volume.discoveries),
      )
      if (!outcomes) return
      const deleted = outcomes.reduce((sum, outcome) => sum + outcome.deleted, 0)
      const failed = outcomes.reduce((sum, outcome) => sum + outcome.failures.length, 0)
      toast(
        outcomes.length === 0
          ? "No finished Run is marked for cleanup."
          : `Cleaned up ${outcomes.length} Run${outcomes.length === 1 ? "" : "s"}: ${deleted} session${deleted === 1 ? "" : "s"} deleted${failed ? `, ${failed} failed` : ""}.`,
        failed ? "warning" : "success",
      )
      await sync.resync("cleanup")
    },
    async stopUnit(run, unit: Unit) {
      if (await attempt("Stop Unit", () => api.stopUnit({ runId: run.runId, unitId: unit.unitId })))
        toast("Unit stopped.")
    },
    async restartUnit(run, unit: Unit) {
      if (await attempt("Restart Unit", () => api.restartUnit({ runId: run.runId, unitId: unit.unitId })))
        toast("Unit restarting in its own session.")
    },
    openTranscript(sessionID) {
      if (context.ui.tabs.enabled() && context.ui.tabs.focus(sessionID)) return
      context.ui.router.navigate({ type: "session", sessionID })
    },
    async reply(run, interaction, answers) {
      try {
        if (interaction.form) return await replyForm(run, interaction, answers)
        await api.replyInteraction({ runId: run.runId, interactionId: interaction.interactionId, answers })
        return null
      } catch (err) {
        return errorText(err)
      }
    },
    async dismiss(run, interaction) {
      try {
        if (interaction.form) return await replyForm(run, interaction, null)
        await api.cancelInteraction({ runId: run.runId, interactionId: interaction.interactionId })
        return null
      } catch (err) {
        return errorText(err)
      }
    },
    async pair() {
      const out = await attempt("Pair", () => api.pair())
      if (!out) return
      await context.ui.dialog.alert({
        title: "Pair a browser",
        message: `Open ${out.url} on the other device and enter the code:\n\n    ${out.code}\n\nOne use; expires at ${formatClock(out.expiresAt)}.`,
      })
    },
    async refresh() {
      await Promise.all([sync.resync("refresh"), loadSaved()])
    },
    loadSaved,
    async useSaved(listing) {
      const { required } = savedArgs(listing)
      const request = await context.ui.dialog.prompt({
        title: `Run ${listing.key}`,
        description: `${listing.description}\nSay what you want: the agent builds the args${required.length ? ` (${required.join(", ")})` : ""} and runs it.`,
        placeholder: listing.whenToUse ?? "What should it do?",
      })
      if (request === undefined) return
      const origin = originSession()
      const sessionID =
        origin ??
        (await attempt("New session", () => context.client.session.create({ title: listing.key, location } as never)))
          ?.id
      if (!sessionID) return
      const command = savedCommand(listing.key, request)
      const sent = await attempt("Run", () =>
        context.client.session.command({ sessionID, ...command, delivery: "queue" } as never),
      )
      if (sent === null) return
      returnStack.length = 0
      context.ui.router.navigate({ type: "session", sessionID })
      toast(`Sent /${command.name} to the session.`, "success")
    },
    async startSaved(listing) {
      const origin = originSession()
      const out = await attempt("Start", () =>
        api.startRun({ name: listing.key, args: {}, ...(origin ? { parentSessionID: origin } : {}) }),
      )
      if (out) toast(`Started ${listing.key}.`, "success")
      return out?.runId ?? null
    },
    openInBrowser(url) {
      const command =
        process.platform === "darwin"
          ? ["open", url]
          : process.platform === "win32"
            ? ["cmd", "/c", "start", "", url]
            : ["xdg-open", url]
      const fallback = () => toast(`Could not open a browser. Open ${url} yourself.`, "warning")
      try {
        const child = Bun.spawn(command, { stdin: "ignore", stdout: "ignore", stderr: "ignore" })
        // Never keep OpenCode alive for the opener (xdg-open can outlive the click).
        child.unref()
        void child.exited.then((code) => (code === 0 ? toast(`Opened ${url}`) : fallback()), fallback)
      } catch {
        fallback()
      }
    },
    openPanel: (runId, sessionID) => openPanel(runId, sessionID),
    openRoute: (target) => openRoute(target),
    openSettings: () => openSettings(),
  }

  const wf: Wf = {
    context,
    state,
    now,
    error,
    saved: savedWorkflows,
    open: (runId) => sync.open(runId),
    loadUnit: async (runId, unitId) => (await attempt("Load Unit", () => api.getUnit({ runId, unitId })))?.unit ?? null,
    actions,
  }

  // --- the settings page -----------------------------------------------------------------------------------------

  const [settingsVersion, setSettingsVersion] = createSignal(0)
  const settings = new SettingsPage({
    api,
    // The config documents of this location, lowest → highest — the same entries the desktop page reads
    // (`GET /api/config`). The page only needs the plugin record of each, so its narrow `ConfigEntry` fits.
    config: async () =>
      (await context.client.config.get(
        location ? { location: { directory: location.directory } } : {},
      )) as unknown as ConfigEntry[],
    providers: async () => {
      await context.data.location.provider.sync(location)
      return (context.data.location.provider.list(location) ?? []).map((provider) => ({
        id: provider.id,
        name: provider.name ?? provider.id,
      }))
    },
    directory: location?.directory,
    toast: (message, variant = "info") => toast(message, variant),
    changed: () => setSettingsVersion((version) => version + 1),
    onSaved: () => context.ui.dialog.clear(),
    // The host rebuilds every loaded location from the config on disk: the plugin's options are read once per setup,
    // so this is what makes a saved `gateway.port`/`bind`/`auth` take effect without restarting OpenCode.
    reloadLocations: () => context.client.location.reload(),
  })

  const openSettings = () => {
    // A dialog, not a router page: the chat behind it stays in place, and closing it needs no route bookkeeping —
    // Esc closes the dialog and the person is exactly where they were.
    // Refresh a clean page (another surface may have written the file since); a page with unsaved edits keeps its
    // draft, so closing the dialog and reopening it does not silently throw the draft away. The predicate is the pure
    // dirty signal, not `canDiscard` (which folds `!loading` in and would read as "clean" mid-refresh).
    if (!settings.loading && !settings.dirty) void settings.load()
    // The dialog's overlay closes on mouse-up anywhere outside the dialog box: opening it from a mouse-down handler
    // would make the same click's release land on the fresh overlay and shut it at once. Callers open on mouse-up.
    context.ui.dialog.show(
      () => (
        <SettingsScreen
          context={context}
          page={settings}
          version={settingsVersion}
          active={() => true}
          onExit={() => context.ui.dialog.clear()}
        />
      ),
      // A host-side close (an overlay click) never runs `onExit`: abort whatever sub-mode is open, so a pending
      // "return to global?" question is answered "no" instead of leaking its promise and resurfacing later.
      () => settings.closeMode(),
    )
    // Centred, and only as tall as its content: `large` (88 columns) is a comfortable panel width for the rows, and
    // `centered` puts it in the middle of the screen instead of hanging under the header.
    context.ui.dialog.set({ size: "large", centered: true })
  }

  // --- the `/workflows` command ----------------------------------------------------------------------------------

  const runCommand = async (input?: string) => {
    const [sub = "", ...rest] = (input ?? "").trim().split(/\s+/)
    switch (sub.toLowerCase()) {
      case "":
      case "library":
        openRoute()
        return
      case "panel":
        openPanel()
        return
      case "answer":
        answerFirst()
        return
      case "cleanup":
        await actions.cleanupPending()
        return
      case "pair":
        await actions.pair()
        return
      case "settings":
        openSettings()
        return
      case "refresh":
        await actions.refresh()
        return
      default: {
        const needle = [sub, ...rest].join(" ").toLowerCase()
        const match = libraryEntries(state()).find(
          (entry) =>
            entry.runId.startsWith(needle) ||
            entry.runId.replace(/-/g, "").startsWith(needle) ||
            workflowName(entry).toLowerCase() === needle,
        )
        if (match) openRoute({ runId: match.runId })
        else
          toast(
            `/workflows [panel | answer | cleanup | pair | settings | refresh | <run id or workflow>] — no Run matches "${needle}".`,
            "warning",
          )
      }
    }
  }

  function Commands() {
    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "workflows.library",
          title: "Workflows: open the run library",
          description: "/workflows [panel | answer | cleanup | pair | settings | refresh | <run>]",
          group: "Workflows",
          bind: "<leader>f",
          palette: true,
          slash: { name: "workflows", arguments: true },
          run: (input) => void runCommand(input),
        },
        {
          id: "workflows.panel",
          title: "Workflows: open the run panel",
          group: "Workflows",
          palette: true,
          run: () => openPanel(),
        },
        {
          id: "workflows.answer",
          title: "Workflows: answer a waiting question",
          group: "Workflows",
          palette: true,
          suggested: () => waitingRuns(state()).length > 0,
          run: answerFirst,
        },
        {
          id: "workflows.cleanup",
          title: "Workflows: delete Unit and helper sessions of finished runs",
          group: "Workflows",
          palette: true,
          run: () => void actions.cleanupPending(),
        },
        {
          id: "workflows.pair",
          title: "Workflows: pair a browser (web app)",
          group: "Workflows",
          palette: true,
          run: () => void actions.pair(),
        },
        {
          id: "workflows.settings",
          title: "Workflows: open settings",
          description: "Options of the plugin, written to the global or the project's opencode.json(c)",
          group: "Workflows",
          palette: true,
          run: () => openSettings(),
        },
      ],
    }))
    return null
  }

  const disposers = [
    context.ui.router.register({
      name: ROUTE,
      render: (input) => (
        <LibraryPage
          wf={wf}
          data={() => input.data as { runId?: string; unitId?: string; answer?: boolean } | undefined}
          onExit={leaveRoute}
        />
      ),
    }),
    context.ui.slot({
      append: "session.composer.top",
      render: (input) => <Strip wf={wf} sessionID={input.sessionID} />,
    }),
    context.ui.slot({
      append: "sidebar.content",
      render: (input) => <SidebarRuns wf={wf} sessionID={input.sessionID} />,
    }),
    context.ui.slot({
      append: "session.panel",
      render: (panel) => (
        <Show when={panel.name === PANEL}>
          <RunPanel
            wf={wf}
            panel={panel}
            target={() =>
              panelTarget() ??
              (() => {
                const runId = bestRunFor(panel.sessionID)
                return runId ? { runId } : undefined
              })()
            }
            focusOnOpen={() => {
              const focus = panelFocus()
              setPanelFocus(false)
              return focus
            }}
          />
        </Show>
      ),
    }),
    context.ui.slot({ append: "app", render: () => <Commands /> }),
  ]

  return () => {
    clearInterval(beat)
    clearInterval(tick)
    sync.stop()
    // Detach at once rather than leaving the service to believe someone is watching for another 45 s.
    void api.detach({ surface }).catch(() => {})
    for (const dispose of disposers) dispose()
  }
}

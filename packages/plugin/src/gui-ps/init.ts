/**
 * The Workflows GUI plugin's window half (`plugin.toml` `entry`): the Psychoscript port of the old Electron bundle.
 * `setup` runs once per desktop window and registers the side panel, the session-header strip, the composer badge,
 * the "+"-menu item and the commands — the same surface the legacy renderer built, on the declarative `ui.*` API.
 *
 * Each window keeps its own attach heartbeat ("a person is here"), event subscription and toasts. Controllers are
 * shared per location directory, so several sessions of one project share one subscription. Everything reactive flows
 * through `loop.changed` (a host script signal): a handler mutates a controller or the panel state, then fires it, and
 * every render whose memo key includes the version rebuilds.
 */
import plugin from "@opencode/plugin"
import ui from "@opencode/ui"

import type { PendingInteraction, Run } from "../protocol"
import { workflowName } from "../ui/format"
import { sessionEntries } from "../ui/state"
import { cleanupPending, pairDevice } from "./flows"
import type { ServerLike } from "./host"
import { plural, t } from "./i18n"
import { WorkflowController } from "./model"
import { SettingsController, settingsEntries } from "./settings"
import { renderStrip } from "./strip"
import { renderPanel, type Loop } from "./views"

/** The panel's tab id; the host key is `<plugin>:runs`. */
export const PANEL = "runs"

export default plugin.defineWindow((ctx) => {
  const server = ctx.GetService("Server") as unknown as ServerLike
  const changed = ctx.CreateSignal<[]>()
  // Contributions whose `show`/`render`/`list` read live state and must re-run when it changes (the host re-runs them
  // after a signal fires only if we ask via `Refresh`; `changed` drives both the signal and these refreshes).
  const refreshers: { Refresh(): void }[] = []
  const changedAndRefresh = () => {
    changed.Fire()
    for (const contribution of refreshers) contribution.Refresh()
  }

  const loop: Loop = {
    ctx,
    server,
    controllers: new Map<string, WorkflowController>(),
    panels: new Map(),
    signal: changed,
    answerEditor: ctx.CreateEditor(),
    controllerFor: (directory) => {
      const key = directory ?? ""
      const existing = loop.controllers.get(key)
      if (existing) return existing
      const controller = new WorkflowController({
        server,
        directory,
        pluginId: ctx.id,
        onNotice: (notice) => notify(loop, notice),
        onChange: () => changedAndRefresh(),
      })
      controller.start()
      loop.controllers.set(key, controller)
      return controller
    },
    changed: () => changedAndRefresh(),
  }

  // A controller for the window's default location, so commands work before any panel has opened.
  const defaultController = () => loop.controllerFor(ctx.GetService("Sessions").Routed()?.directory)

  // What a panel should open on, per session: the composer badge and the answer command seed it, the mounted panel
  // reads it. `at` (a fresh timestamp) makes re-clicking the same target a distinct change.
  type Target = { runId?: string; answer?: boolean; at?: number } | undefined
  const targets = new Map<string, Target>()
  const seedTarget = (sessionId: string, target: { runId?: string; answer?: boolean } | undefined): void => {
    targets.set(sessionId, target ? { ...target, at: Date.now() } : undefined)
  }
  const targetFor = (sessionId: string) => targets.get(sessionId)

  const openPanel = () => {
    const session = ctx.GetService("Sessions").Routed()
    if (!session) {
      ctx.GetService("Toast").Show({ title: t(ctx, "panel.title"), description: t(ctx, "toast.nothingWaiting") })
      return
    }
    seedTarget(session.id, undefined)
    void loop.controllerFor(session.directory)
    ctx.GetService("Layout").OpenPanel(PANEL, { sessionId: session.id, mode: "select" })
  }

  /** Open the panel on a Run's session, seeding which Run to show (and enter answer mode). */
  const openPanelFor = (sessionId: string, target?: { runId?: string; answer?: boolean }) => {
    seedTarget(sessionId, target)
    const sessions = ctx.GetService("Sessions")
    const ref = sessions.Get(sessionId)
    if (!ref) {
      const current = sessions.Routed()
      if (current) ctx.GetService("Tabs").Open({ server: current.serverId, sessionId, focus: true })
      return
    }
    void loop.controllerFor(ref.directory)
    ctx.GetService("Tabs").Open({ server: ref.serverId, sessionId, focus: true })
    ctx.GetService("Layout").OpenPanel(PANEL, { sessionId, mode: "select" })
  }

  ctx.AddPanel({
    id: PANEL,
    title: t(ctx, "panel.title"),
    description: t(ctx, "command.openPanel"),
    icon: "task",
    wide: true,
    // `launcher: true` (the default) already lists the panel in the "+" menu and the New tab view; the `session.panel`
    // menu item below reopens it too, so a launcher would show the same "Workflows" row twice. Every built-in panel
    // that contributes a `session.panel` item (Review, Open file, Terminal, Session details) turns its launcher off for
    // the same reason. The narrow-window `mobile` row stays: it is the More drawer, not the "+" menu.
    launcher: false,
    mobile: { title: t(ctx, "panel.title"), order: 40, kind: "menu", icon: "task" },
    // Ported from the legacy renderer's `panelTab`: the tab strip draws the same icon and title the panel declares,
    // side by side. `PanelSpec.title` alone would leave the host's default composition, which reads differently next
    // to the built-in tabs. No memo version of our own: the host redraws a label as the interface language changes.
    label: () =>
      ui.row({ align: "center", gap: 6 }, [
        ui.icon("task", { size: 12 }),
        ui.text(t(ctx, "panel.title"), { size: 12, truncate: true }),
      ]),
    render: (view, props) =>
      renderPanel(
        view,
        loop,
        props,
        () => targetFor(props.sessionId),
        () => ctx.GetService("Layout").ClosePanel(PANEL, { sessionId: props.sessionId }),
      ),
  })

  // A compact strip on the session header: the live Runs of the session in view.
  refreshers.push(
    ctx.AddSlot({
      id: "strip",
      at: "session.header",
      render: (_view, props) => renderStrip(loop, props.sessionId, props.directory, () => openPanel()),
    }),
  )

  // The side region's "+" menu item: how the panel is reopened after it is closed.
  refreshers.push(
    ctx.AddMenuItem({
      id: "open",
      menu: "session.panel",
      title: t(ctx, "panel.title"),
      icon: "task",
      order: 10,
      keybind: `${ctx.id}.open`,
      // Ported from the legacy renderer: the host marks the row when the panel already shows in this session, so the
      // person can tell "open it" from "it is already open". Re-read on every refresh (the contribution is one of
      // `refreshers`), because the open state changes without an event of ours.
      opened: (sessionId) => ctx.GetService("Layout").PanelState(PANEL, sessionId) !== "closed",
      run: (sessionId) => (sessionId ? openPanelFor(sessionId) : openPanel()),
    }),
  )

  // A persistent badge above the composer, shown ONLY while the session in view has a Waiting Run.
  refreshers.push(
    ctx.AddComposerPill({
      id: "waiting",
      order: 20,
      show: (props) => {
        const waiting = sessionEntries(loop.controllerFor(props.directory).state, props.sessionId).filter(
          (entry) => entry.waiting,
        )
        if (waiting.length === 0) return undefined
        return {
          label: plural(ctx, "pill.waiting", waiting.length),
          icon: "warning",
          tone: "warning",
          title: t(ctx, "pill.title"),
          rows: waiting.map((entry) => ({
            id: entry.runId,
            label: workflowName(entry),
            icon: "task" as const,
            tone: "warning" as const,
            ...(entry.currentPhase ? { detail: entry.currentPhase } : {}),
            run: () => openPanelFor(props.sessionId, { runId: entry.runId, answer: true }),
          })),
        }
      },
    }),
  )

  const group = () => t(ctx, "panel.title")
  ctx.AddCommand({
    id: "open",
    title: t(ctx, "command.open"),
    group: group(),
    keywords: "workflow run panel library",
    // The default keybind, editable in Settings › Shortcuts. Deliberately NOT `mod+shift+w`: Desktop's own window menu
    // already binds that to Close Window (alongside `mod+alt+shift+w` for Close All Windows). `ctrl+alt+w` is free on
    // every platform and reads the same on macOS (Ctrl+Option+W) and Windows/Linux (Ctrl+Alt+W).
    bind: "ctrl+alt+w",
    slash: { name: "workflows" },
    run: openPanel,
  })
  ctx.AddCommand({
    id: "answer",
    title: t(ctx, "command.answer"),
    group: group(),
    keywords: "workflow answer waiting question",
    run: () => {
      const session = ctx.GetService("Sessions").Routed()
      if (!session) {
        ctx.GetService("Toast").Show({ title: t(ctx, "panel.title"), description: t(ctx, "toast.nothingWaiting") })
        return
      }
      const waiting = sessionEntries(loop.controllerFor(session.directory).state, session.id).find(
        (entry) => entry.waiting,
      )
      openPanelFor(session.id, waiting ? { runId: waiting.runId, answer: true } : undefined)
    },
  })
  ctx.AddCommand({
    id: "cleanup",
    title: t(ctx, "command.cleanup"),
    group: group(),
    keywords: "workflow cleanup delete sessions",
    run: () => void cleanupPending(ctx, defaultController()),
  })
  ctx.AddCommand({
    id: "pair",
    title: t(ctx, "command.pair"),
    group: group(),
    keywords: "workflow pair browser device",
    run: () => void pairDevice(ctx, defaultController()),
  })

  // Desktop Settings › Workflows: status and options, editable per scope (global / this project). The
  // controller loads outside of renders; its contribution joins `refreshers`, so a state change also
  // re-runs the page.
  const settings = new SettingsController({ ctx, server, changed: changedAndRefresh })
  // `title` and `entries` are strings frozen at registration (the host indexes `entries` without drawing the
  // page), so a language change must re-register — but only that: `refreshers` fires on every Run event and
  // keystroke, and a Withdraw + Add there tears the page down mid-typing (the fields stop accepting input).
  // The quota page's guard: re-register on a signature change, else keep the contribution (the render memo
  // still picks up controller state).
  let settingsPage: ReturnType<typeof ctx.AddSettingsPage> | null = null
  let settingsSignature = ""
  const registerSettingsPage = (): void => {
    const signature = JSON.stringify([
      t(ctx, "panel.title"),
      t(ctx, "settings.description"),
      settings.out?.inlineApproval === true,
      settings.gatewayOn,
    ])
    if (settingsPage !== null && signature === settingsSignature) return
    settingsSignature = signature
    settingsPage?.Withdraw()
    settingsPage = ctx.AddSettingsPage({
      id: "settings",
      title: t(ctx, "panel.title"),
      description: t(ctx, "settings.description"),
      icon: "task",
      entries: settingsEntries(ctx, settings.out?.inlineApproval === true, settings.gatewayOn),
      render: (view) => settings.render(view),
      renderActions: (view) => settings.renderActions(view),
    })
  }
  registerSettingsPage()
  refreshers.push({ Refresh: registerSettingsPage })

  // The page shows the project it was opened from: Settings detaches the routed session, so remember the
  // last routed directory while it stays defined (the quota page's trick) and re-read on a change.
  const routed = ctx.GetService("Sessions").Routed()?.directory
  if (routed) settings.directory = routed
  ctx.GetService("Sessions").RoutedChanged.Connect((session) => {
    const directory = session?.directory
    if (!directory || directory === settings.directory) return
    settings.directory = directory
    void settings.load()
  })
  void settings.load()

  ctx.AddCommand({
    id: "settings",
    title: t(ctx, "command.openSettings"),
    group: group(),
    keywords: "workflow settings options config",
    run: () => ctx.GetService("Layout").OpenSettings("settings"),
  })

  ctx.Disposing.Connect(() => {
    for (const controller of loop.controllers.values()) controller.dispose()
    loop.controllers.clear()
    loop.panels.clear()
  })
})

/**
 * What a Run raised: a toast for a Run that ended; for a waiting question, only a system notification (the waiting
 * state itself is carried by the composer badge and the header strip).
 */
function notify(loop: Loop, notice: { run: Run; interaction?: PendingInteraction; ended: boolean }): void {
  const { ctx } = loop
  const { run, interaction, ended } = notice
  const name = workflowName(run)
  const title = t(ctx, "toast.notification", { name })
  if (ended) {
    const variant = run.status === "succeeded" ? "success" : run.status === "failed" ? "error" : "default"
    ctx.GetService("Toast").Show({ title: t(ctx, "toast.finished", { name, status: run.status }), variant })
    ctx
      .GetService("Notifications")
      .Notify({ title, body: `${name} ${run.status}`, id: run.runId, sessionId: run.parentSessionID })
    return
  }
  const message = interaction?.questions[0]?.prompt ?? interaction?.kind ?? t(ctx, "toast.needsYou")
  const ref = ctx.GetService("Sessions").Get(run.parentSessionID)
  ctx.GetService("Notifications").Notify({
    title,
    body: message,
    id: `${run.runId}:${interaction?.interactionId ?? ""}`,
    ...(ref ? { sessionId: ref.id, server: ref.serverId } : {}),
  })
}

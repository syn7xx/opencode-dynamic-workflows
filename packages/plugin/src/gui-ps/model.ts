/**
 * The Psychoscript GUI plugin's data layer: one controller per location, over the workflow RPC (protocol v1).
 *
 * Reuses the host-agnostic core the TUI does (`src/ui/`): `GuiSync` (a task-free port of `WorkflowSync`) keeps a
 * `SyncState` current and the actions call the same RPC methods. Two things differ from the old Electron bundle:
 *  - I/O goes through the host services (`./host.ts`) rather than an OpenCode client.
 *  - Timers come from the host's `task` library (the VM has no `setInterval`), and redraws go through a version
 *    counter a render reads in its memo key — writes to plain fields are invisible to the host.
 */
import type { PendingInteraction, Run, Unit, WorkflowListing } from "../protocol"
import { errorText } from "../ui/api"
import {
  cleanupPending as runCleanupPending,
  cleanupRun as runCleanupRun,
  fetchHelperSessions,
  type CleanupDiscovery,
  type CleanupOutcome,
  type ListSessions,
} from "../ui/cleanup"
import { emptyState, type SyncState } from "../ui/state"
import { createApi, subscribeEvents, type ServerLike } from "./host"
import { GuiSync } from "./sync"

const HEARTBEAT_SECONDS = 20
const ATTACH_TTL_MS = 45_000

export interface ControllerDeps {
  readonly server: ServerLike
  /** The canonical location directory; undefined binds the RPC to the server's default location. */
  readonly directory: string | undefined
  /** A stable per-window id prefix for the attach surface. */
  readonly pluginId: string
  /** What a Run raised: a question awaiting a person (with the interaction), or a Run that ended. */
  readonly onNotice?: (notice: { run: Run; interaction?: PendingInteraction; ended: boolean }) => void
  /** Called after any state change, so the surface can ask the host to redraw. */
  readonly onChange: () => void
}

/** A one-use pairing code from `workflow.pair`. */
export type PairingCode = { code: string; expiresAt: number; url: string }

export class WorkflowController {
  state: SyncState = emptyState()
  error: string | null = null
  saved: readonly WorkflowListing[] = []
  now: number = Date.now()
  webUrl: string | null = null
  /** Bumped on every change; a render reads it in its memo key so the frame rebuilds. */
  version = 0

  /** The canonical location directory this controller reads (undefined = the server's default location). */
  readonly directory: string | undefined

  private readonly deps: ControllerDeps
  private readonly api: ReturnType<typeof createApi>
  private readonly surface: string
  private sync!: GuiSync
  private started = false
  private stopped = false
  private savedLoads = 0

  constructor(deps: ControllerDeps) {
    this.deps = deps
    this.directory = deps.directory
    this.surface = `gui:${deps.pluginId}:${Math.random().toString(36).slice(2, 10)}`
    this.api = createApi(deps.server, deps.directory)
  }

  private changed(): void {
    this.version += 1
    this.deps.onChange()
  }

  /** Start reading the location: subscribe, snapshot, heartbeat and the elapsed-time tick. */
  start(): void {
    if (this.started) return
    this.started = true
    this.sync = new GuiSync({
      api: this.api,
      onState: (next) => {
        this.state = next
        this.webUrl = next.webUrl ?? null
        this.changed()
      },
      onNotice: (effect) => {
        const run = this.state.runs[effect.runId]?.run
        if (!run) return
        this.deps.onNotice?.({
          run,
          ...(effect.kind === "waiting" ? { interaction: effect.interaction } : {}),
          ended: effect.kind === "ended",
        })
      },
      onError: (message) => {
        this.error = message
        this.changed()
      },
    })

    const unsubscribe = subscribeEvents(this.deps.server, (event) => this.sync.receive(event))
    this.sync.start()
    void this.loadSaved()

    const beat = () => {
      if (this.stopped) return
      void this.heartbeat()
      task.delay(HEARTBEAT_SECONDS, beat)
    }
    task.delay(HEARTBEAT_SECONDS, beat)

    const move = () => {
      if (this.stopped) return
      if (Object.values(this.state.runs).some((slot) => slot.entry.live)) {
        this.now = Date.now()
        this.changed()
      }
      task.delay(1, move)
    }
    task.delay(1, move)

    task.signal.addEventListener(
      "abort",
      () => {
        this.stopped = true
        unsubscribe()
        this.sync.stop()
        void this.api.detach({ surface: this.surface }).catch(() => {})
      },
      { once: true },
    )
  }

  dispose(): void {
    this.stopped = true
    this.sync?.stop()
  }

  // --- reads -------------------------------------------------------------------------------------------------

  async refresh(): Promise<void> {
    await Promise.all([this.sync.resync("refresh"), this.loadSaved()])
  }

  open(runId: string): Promise<void> {
    return this.sync.open(runId)
  }

  /** Reload a Unit with its full output (the snapshot may elide it). Null when the read fails. */
  async loadUnit(runId: string, unitId: string): Promise<Unit | null> {
    try {
      return (await this.api.getUnit({ runId, unitId })).unit
    } catch {
      return null
    }
  }

  /** Re-read the saved (durable) Workflows; keeps only the newest overlapping load's answer. */
  async loadSaved(): Promise<void> {
    const load = ++this.savedLoads
    try {
      const { workflows } = await this.api.listWorkflows()
      if (load !== this.savedLoads) return
      this.saved = workflows
      this.changed()
    } catch (error) {
      if (load === this.savedLoads) {
        this.error = `saved Workflows: ${errorText(error)}`
        this.changed()
      }
    }
  }

  // --- actions -----------------------------------------------------------------------------------------------

  private async heartbeat(): Promise<void> {
    try {
      await this.api.attach({ surface: this.surface, ttlMs: ATTACH_TTL_MS })
    } catch (error) {
      if (!this.stopped) {
        this.error = `attach: ${errorText(error)}`
        this.changed()
      }
    }
    await this.sync.poll()
  }

  /** Run `work`, reporting a failure on the shared error line; undefined on failure. */
  private async guard<T>(label: string, work: () => Promise<T>): Promise<T | undefined> {
    try {
      return await work()
    } catch (error) {
      this.error = `${label}: ${errorText(error)}`
      this.changed()
      return undefined
    }
  }

  async startSaved(name: string, parentSessionID?: string): Promise<string | null> {
    return (
      (
        await this.guard("Start", () =>
          this.api.startRun({ name, args: {}, ...(parentSessionID ? { parentSessionID } : {}) }),
        )
      )?.runId ?? null
    )
  }

  async stopRun(runId: string): Promise<void> {
    await this.guard("Stop", () => this.api.stopRun({ runId }))
  }

  async resumeRun(runId: string): Promise<string | null> {
    return (await this.guard("Resume", () => this.api.resumeRun({ runId })))?.runId ?? null
  }

  /** Save the Run's script as a durable Workflow, then reload the saved list. Null on failure. */
  async saveRun(runId: string, name?: string): Promise<{ key: string; path: string } | null> {
    const saved = await this.guard("Save", () => this.api.saveRun({ runId, ...(name ? { name } : {}) }))
    if (saved) await this.loadSaved()
    return saved ?? null
  }

  async stopUnit(runId: string, unitId: string): Promise<void> {
    await this.guard("Stop Unit", () => this.api.stopUnit({ runId, unitId }))
  }

  async restartUnit(runId: string, unitId: string): Promise<void> {
    await this.guard("Restart Unit", () => this.api.restartUnit({ runId, unitId }))
  }

  /** Discover a terminal Run's helpers before its confirm dialog; the error line reports a failure. */
  async discoverCleanup(run: Run, list: ListSessions): Promise<CleanupDiscovery | null> {
    return (await this.guard("Clean up", () => fetchHelperSessions(run, list))) ?? null
  }

  /** Delete one terminal Run's Unit and helper sessions; `io` is the host's delete-session and list calls. */
  async cleanupRun(
    run: Run,
    io: { remove: (sessionID: string, directory: string | undefined) => Promise<void>; list: ListSessions },
    discovery?: CleanupDiscovery,
  ): Promise<CleanupOutcome | null> {
    const outcome = await this.guard("Clean up", () => runCleanupRun(run, { api: this.api, ...io }, discovery))
    if (outcome) await this.sync.hydrate(run.runId)
    return outcome ?? null
  }

  /** Delete the Unit and helper sessions of every finished Run marked for cleanup. Null on failure. */
  async cleanupPending(io: {
    remove: (sessionID: string, directory: string | undefined) => Promise<void>
    list: ListSessions
  }): Promise<CleanupOutcome[] | null> {
    const finished = Object.values(this.state.runs)
      .map((slot) => slot.entry)
      .filter((entry) => !entry.live)
    const outcomes = await this.guard("Clean up", () => runCleanupPending(finished, { api: this.api, ...io }))
    if (outcomes) await this.sync.resync("cleanup")
    return outcomes ?? null
  }

  async pair(): Promise<PairingCode | null> {
    return (await this.guard("Pair", () => this.api.pair())) ?? null
  }

  /** Answer a pending interaction. Resolves to an error message, or null when the answer was accepted. */
  async reply(runId: string, interactionId: string, answers: string[][]): Promise<string | null> {
    try {
      await this.api.replyInteraction({ runId, interactionId, answers })
      return null
    } catch (error) {
      return errorText(error)
    }
  }

  /** Dismiss a pending interaction. Resolves to an error message, or null when it was dismissed. */
  async dismiss(runId: string, interactionId: string): Promise<string | null> {
    try {
      await this.api.cancelInteraction({ runId, interactionId })
      return null
    } catch (error) {
      return errorText(error)
    }
  }
}

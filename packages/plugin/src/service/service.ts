/**
 * The workflow service — the single application boundary for one location (project directory).
 *
 * Every surface goes through these handlers: the `workflow` / `workflow_inline` tools, the TUI (over plugin
 * RPC), the web app and third parties (over the Gateway). Handlers speak protocol v1 types and throw
 * {@link WorkflowProtocolError} for expected failures, so every transport renders the same error.
 *
 * The service lives in the process-wide location slot: a plugin reload re-binds hooks and tools around the SAME
 * service, so Runs in flight keep their store, broker and stop handles.
 */
import { existsSync } from "node:fs"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"

import manifest from "../../package.json" with { type: "json" }
import type { Broker } from "../broker"
import type { ReplayPlan, ReplayUnit } from "../context"
import { runSlot, runSlotsFull, unitSlot } from "../engine-global"
import { RESTART_TURN_PREFIX } from "../helper-marker"
import { formatModel, toHostModel, type EngineHost, type HostMessage, type HostModelRef } from "../host"
import { sessionGoneMessage } from "../interaction-text"
import { intersectIsolation } from "../isolation"
import { ownerAlive, type Journal } from "../journal"
import { hasRelativeImports, loadWorkflow, loadWorkflowConfig, sha256 } from "../loader"
import { runWorkflow, type RunWorkflowOutput } from "../orchestrator"
import {
  PROTOCOL_VERSION,
  WorkflowProtocolError,
  type ActivityEntry,
  type GetTranscriptOutput,
  type InfoOutput,
  type TranscriptMessage,
  type LibraryEntry,
  type ListRunsInput,
  type ListWorkflowsOutput,
  type ProtocolEvent,
  type Run,
  type Unit,
  type WorkflowIdentity,
} from "../protocol"
import { buildRegistry, globalConfigDir } from "../registry"
import { MAX_RESTARTS } from "../runner"
import { elideEvent, elideRun, isTerminal, newRun, toLibraryEntry, type RunStore } from "../runs"
import { toJsonSchema } from "../schema-bridge"
import type { UnitIndex } from "../units"
import type { DefineWorkflowConfig, IsolationPolicy } from "../workflow"
import { DEFAULT_CONFIG, type PluginConfig } from "./config"
import {
  PACKAGE_DIR,
  defaultConfigFile,
  projectConfigEnabled,
  type SaveSettingsInput,
  type SettingsOutput,
} from "./settings"
import { SettingsFileError, assertConfigTarget, realish, saveOptions } from "./settings-file"

export const PLUGIN_NAME = "@syn7xx/opencode-dynamic-workflows"
export const PLUGIN_VERSION: string = manifest.version

/**
 * How many ancestor journals a resume reads at most when looking for the Run that actually recorded a Unit's session.
 * Each hop is one resume, so a longer chain means a very unlucky Run; the walk is best-effort and simply stops.
 */
const MAX_RESUME_HOPS = 32

/**
 * The session each Unit of `run` was ORIGINALLY recorded with, by ordinal.
 *
 * A resumed Run journals its replayed Units with `sessionID: null` — correct, they did not run there — so resuming
 * that Run again finds no session and a receipt falls back to `[]`. The evidence still exists one or more hops back,
 * so walk `resumeOf` until a Run that actually ran the Unit supplies its session. Matching is on ordinal AND prompt:
 * a divergent resume runs a Unit live, and that Run then records its own session, which wins at the first hop; a
 * changed prompt at the same ordinal is a different Unit and is never matched.
 *
 * Best-effort and bounded: a missing, cleaned-up or unreadable ancestor journal just means no session — exactly what
 * a resume did before this existed. Nothing here can fail a resume.
 */
export async function originalSessions(journal: Journal, run: Run): Promise<Map<number, string>> {
  const sessions = new Map<number, string>()
  const promptOf = new Map<number, string>()
  for (const unit of run.units) {
    promptOf.set(unit.ordinal, unit.prompt)
    if (unit.sessionID) sessions.set(unit.ordinal, unit.sessionID)
  }
  const visited = new Set<string>([run.runId])
  let hop = run.resumeOf
  // `visited` already holds the Run being resumed, so this reads at most MAX_RESUME_HOPS ancestor journals.
  while (hop && !visited.has(hop) && visited.size <= MAX_RESUME_HOPS) {
    visited.add(hop)
    const ancestor = await journal.read(hop).catch(() => null)
    if (!ancestor) break
    for (const unit of ancestor.run.units) {
      if (!unit.sessionID || sessions.has(unit.ordinal)) continue
      if (promptOf.get(unit.ordinal) !== unit.prompt) continue
      sessions.set(unit.ordinal, unit.sessionID)
    }
    if ([...promptOf.keys()].every((ordinal) => sessions.has(ordinal))) break
    hop = ancestor.run.resumeOf
  }
  return sessions
}

export interface ServiceDeps {
  location: string
  host: EngineHost
  index: UnitIndex
  store: RunStore
  journal: Journal
  broker: Broker
  config: PluginConfig
  instance: string
  opencodeVersion: string
  cacheDir?: string
  /** Project-level "always allow inline Workflows here" flag (backed by plugin storage). */
  approvals: { get(): Promise<boolean>; set(): Promise<void>; clear(): Promise<void> }
  gatewayUrl: () => string | null
  /** Whether the running Gateway serves the web app (it is shared by every location, with its own settings). */
  gatewayWeb?: () => boolean
  /**
   * Names of every MCP server the process knows, for `meta.isolation.mcp`. Called at Run start so
   * `ctx.mcp.list()` reflects the live set. Absent (or throwing) → MCP isolation is skipped, never fails the Run.
   */
  mcpServers?: () => Promise<string[]>
}

export interface StartOptions {
  background?: boolean
  /** Abort signal of a foreground caller (the tool's signal). */
  signal?: AbortSignal
  surface?: string
  replay?: ReplayPlan
  resumeOf?: string | null
  identity?: WorkflowIdentity
  /**
   * Isolation override for this Run, from a tool call. Intersected with `meta.isolation` (narrow-only): a caller can
   * tighten a Workflow's policy, never widen it.
   */
  isolation?: IsolationPolicy
  /**
   * The caller's model to record and inherit, overriding what `parentSessionID` would resolve to. Resume passes the
   * value journaled with the original Run, so a Unit with `model: "inherit"` keeps the caller's model even when the
   * launching session is gone.
   */
  callerModel?: HostModelRef | null
  /**
   * Resume-only: how to load the journaled script. `executionSource` is the Run's own executable snapshot;
   * `sourcePath` anchors the relative imports of a record journaled before that snapshot existed. Resume reads
   * both from the journal — no caller outside this service supplies them.
   */
  resume?: { sourcePath?: string; executionSource?: string }
}

export interface StartedRun {
  runId: string
  /** Settles when the Run is terminal. Never rejects. */
  done: Promise<{ output?: RunWorkflowOutput; error?: string; run: Run }>
}

interface LiveRun {
  stop: (reason?: string) => void
  units: Map<string, () => void>
  result?: unknown
}

/** Why an input `args` might arrive as a JSON string (a provider quirk); parse only what looks like JSON. */
export function normalizeArgs(args: unknown): unknown {
  if (typeof args !== "string") return args
  const trimmed = args.trim()
  if (!(trimmed.startsWith("{") || trimmed.startsWith("["))) return args
  try {
    return JSON.parse(trimmed)
  } catch {
    return args
  }
}

export function argsSchemaOf(schema: unknown): Record<string, unknown> | null {
  if (!schema) return null
  try {
    return toJsonSchema(schema as Parameters<typeof toJsonSchema>[0])
  } catch {
    return null
  }
}

const ACTIVITY_PER_RUN = 1_000
const CLIP = 20_000

function textOf(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value === "string") return value
  if (Array.isArray(value)) {
    const texts = value
      .map((entry) =>
        entry && typeof entry === "object" && "text" in entry ? String((entry as { text: unknown }).text) : "",
      )
      .filter(Boolean)
    if (texts.length > 0) return texts.join("")
  }
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

/** Map a session's messages to the protocol's transcript shape, clipping large parts. */
export function toTranscript(sessionID: string, messages: readonly HostMessage[]): GetTranscriptOutput {
  let clipped = false
  const clip = (text: string | undefined) => {
    if (text === undefined || text.length <= CLIP) return text
    clipped = true
    return `${text.slice(0, CLIP)}… (${text.length - CLIP} more characters)`
  }
  const out: TranscriptMessage[] = messages.map((message) => ({
    role: message.type === "user" || message.type === "assistant" || message.type === "system" ? message.type : "other",
    model: formatModel(message.model),
    error: message.error?.message ?? null,
    parts: (message.content ?? []).map((part) => {
      if (part.type === "text" || part.type === "reasoning") {
        const text = clip(part.text)
        return { kind: part.type, ...(text !== undefined ? { text } : {}) } as TranscriptMessage["parts"][number]
      }
      if (part.type === "tool") {
        const input = clip(textOf(part.state?.input))
        const output = clip(textOf(part.state?.content))
        return {
          kind: "tool" as const,
          tool: {
            name: part.name ?? "tool",
            status: part.state?.status ?? "unknown",
            ...(input !== undefined ? { input } : {}),
            ...(output !== undefined ? { output } : {}),
            ...(part.state?.error?.message ? { error: part.state.error.message } : {}),
          },
        }
      }
      return { kind: "other" as const, text: part.type }
    }),
  }))
  return { sessionID, messages: out, clipped }
}

/**
 * Where each turn starts in a session's transcript, keyed by the Unit's ordinal.
 *
 * The engine opens every turn with a `user` message carrying that turn's prompt (`host.session.prompt({ text })`),
 * and a session runs one turn at a time, so walking the Units in ordinal order and matching the next `user` message
 * whose text is that prompt finds each boundary. Text comparison is on the exact prompt; when a prompt repeats
 * verbatim the search continues from the previous boundary, which is what makes "re-check" twice in a row work.
 *
 * A Unit whose opening message cannot be found gets no entry: the caller then falls back to the whole session rather
 * than showing the wrong slice.
 */
export function turnBoundaries(
  messages: readonly TranscriptMessage[],
  turns: ReadonlyArray<{ ordinal: number; prompt: string }>,
): Map<number, number> {
  const starts = new Map<number, number>()
  let from = 0
  for (const turn of turns) {
    for (let cursor = from; cursor < messages.length; cursor++) {
      const message = messages[cursor]!
      if (message.role !== "user") continue
      const text = message.parts.map((part) => ("text" in part ? (part.text ?? "") : "")).join("")
      // The sent message is the prompt either verbatim (Runs started before the helper-session directive
      // existed), with that directive as a suffix joined by a blank line (runner.ts), or with the restart
      // prefix before it (a restarted Unit re-opens with "The workflow operator restarted this task…"). A
      // bare prefix — a user reply that merely starts with the prompt text — is not a turn opening.
      if (
        text !== turn.prompt &&
        !text.startsWith(`${turn.prompt}\n\n`) &&
        !text.startsWith(`${RESTART_TURN_PREFIX}${turn.prompt}\n\n`)
      )
        continue
      starts.set(turn.ordinal, cursor)
      from = cursor + 1
      break
    }
  }
  return starts
}

/** The name an inline Run shows until it is approved and its script says its real name. */
const UNAPPROVED_NAME = "unapproved script"

export class WorkflowService {
  readonly deps: ServiceDeps
  private readonly live = new Map<string, LiveRun>()
  private readonly results = new Map<string, unknown>()
  private readonly activity = new Map<string, ActivityEntry[]>()
  private readonly surfaces = new Map<string, { expires: number; sessionID: string | null }>()
  private readonly started = new Map<string, string>()

  constructor(deps: ServiceDeps) {
    this.deps = deps
    deps.store.subscribe((event) => this.observe(event))
  }

  /** Swap the host after a plugin reload; Units already running keep the one they started with. */
  setHost(host: EngineHost): void {
    this.deps.host = host
  }

  get location(): string {
    return this.deps.location
  }

  private observe(event: ProtocolEvent): void {
    if (event.type !== "activity.appended" || !event.runId) return
    const list = this.activity.get(event.runId) ?? []
    list.push(event.data as ActivityEntry)
    if (list.length > ACTIVITY_PER_RUN) list.splice(0, list.length - ACTIVITY_PER_RUN)
    this.activity.set(event.runId, list)
  }

  // ------------------------------------------------------------------------------------------------------------
  // Surfaces
  // ------------------------------------------------------------------------------------------------------------

  /** A surface says "I am watching" for `ttlMs`. Surfaces re-attach periodically. */
  attach(surface: string, ttlMs = 45_000, sessionID?: string): void {
    this.surfaces.set(surface, { expires: Date.now() + ttlMs, sessionID: sessionID ?? null })
  }

  /** Sessions currently in view on an attached surface. */
  watchedSessions(): string[] {
    return this.attached()
      ? [...this.surfaces.values()].map((entry) => entry.sessionID).filter((id): id is string => !!id)
      : []
  }

  detach(surface: string): void {
    this.surfaces.delete(surface)
  }

  attached(): boolean {
    const now = Date.now()
    let any = false
    for (const [surface, entry] of this.surfaces) {
      if (entry.expires > now) {
        any = true
        continue
      }
      this.surfaces.delete(surface)
    }
    return any
  }

  // ------------------------------------------------------------------------------------------------------------
  // Queries
  // ------------------------------------------------------------------------------------------------------------

  info(): InfoOutput {
    return {
      protocol: PROTOCOL_VERSION,
      plugin: { name: PLUGIN_NAME, version: PLUGIN_VERSION },
      opencode: this.deps.opencodeVersion,
      location: this.deps.location,
      capabilities: [
        "runs",
        "units",
        "interactions",
        "resume",
        "restart-unit",
        "save",
        "cleanup",
        "events",
        "inline-approval",
      ],
      limits: {
        ...this.deps.config.limits,
        maxConcurrentUnits: this.deps.config.maxConcurrentUnits,
        maxConcurrentRuns: this.deps.config.maxConcurrentRuns,
        providerConcurrency: { ...this.deps.config.providerConcurrency },
      },
      gateway: { url: this.deps.gatewayUrl(), web: this.deps.gatewayWeb?.() ?? false },
    }
  }

  // ------------------------------------------------------------------------------------------------------------
  // Settings page (desktop Settings › Workflows)
  // ------------------------------------------------------------------------------------------------------------

  /** Everything the settings page shows: effective options, defaults, project approval, and the config files. */
  async settings(): Promise<SettingsOutput> {
    return {
      config: this.deps.config,
      defaults: DEFAULT_CONFIG,
      inlineApproval: await this.deps.approvals.get(),
      packageDir: PACKAGE_DIR,
      defaultFile: defaultConfigFile(),
      globalDir: realish(globalConfigDir()),
      ...(process.env.OPENCODE_CONFIG_DIR ? { configDir: realish(process.env.OPENCODE_CONFIG_DIR) } : {}),
      location: this.deps.location,
      projectConfig: projectConfigEnabled(),
    }
  }

  /** Forget "always allow inline Workflows for this project": the inline gate asks a person again. */
  async resetInlineApproval(): Promise<void> {
    await this.deps.approvals.clear()
  }

  /**
   * Write (or remove) the plugin's options entry in a config file the page may edit. A `forbidden`,
   * `invalid_args` or `invalid_state` failure is thrown as {@link WorkflowProtocolError} and never writes.
   */
  async saveSettings(input: SaveSettingsInput): Promise<{ ok: true; file: string }> {
    try {
      assertConfigTarget(input.file, { location: this.deps.location })
      saveOptions(input.file, input.removeEntry ? { removeEntry: true } : { patch: input.patch ?? {} }, PACKAGE_DIR)
    } catch (error) {
      if (error instanceof SettingsFileError) throw new WorkflowProtocolError(error.code, error.message)
      throw error
    }
    return { ok: true, file: input.file }
  }

  async listRuns(input: ListRunsInput = {}): Promise<LibraryEntry[]> {
    const live = this.deps.store
      .list()
      .map((run) => toLibraryEntry(run, this.live.has(run.runId) || !isTerminal(run.status)))
    const seen = new Set(live.map((entry) => entry.runId))
    const history = (await this.deps.journal.list()).filter((entry) => !seen.has(entry.runId))
    let entries = [...live, ...history]
    if (input.status?.length) entries = entries.filter((entry) => input.status!.includes(entry.status))
    if (input.parentSessionID) entries = entries.filter((entry) => entry.parentSessionID === input.parentSessionID)
    if (input.since !== undefined) entries = entries.filter((entry) => entry.startedAt >= input.since!)
    if (input.search) {
      const needle = input.search.toLowerCase()
      entries = entries.filter((entry) =>
        [entry.runId, entry.workflow.name, entry.workflow.key ?? "", entry.workflow.description].some((field) =>
          field.toLowerCase().includes(needle),
        ),
      )
    }
    entries.sort((a, b) => b.startedAt - a.startedAt || a.runId.localeCompare(b.runId))
    return entries.slice(0, input.limit ?? 200)
  }

  /** The full Run (outputs elided when large), live or from the journal. */
  async getRun(runId: string): Promise<{ run: Run; live: boolean }> {
    const live = this.deps.store.get(runId)
    if (live) return { run: elideRun(live), live: !isTerminal(live.status) }
    const record = await this.deps.journal.read(runId)
    if (!record) throw new WorkflowProtocolError("not_found", `No Run "${runId}" in this location.`)
    return { run: elideRun(record.run), live: false }
  }

  async getUnit(runId: string, unitId: string): Promise<Unit> {
    const run = this.deps.store.get(runId) ?? (await this.deps.journal.read(runId))?.run
    if (!run) throw new WorkflowProtocolError("not_found", `No Run "${runId}" in this location.`)
    const unit = run.units.find((candidate) => candidate.unitId === unitId)
    if (!unit) throw new WorkflowProtocolError("not_found", `Run "${runId}" has no Unit "${unitId}".`)
    return unit
  }

  /**
   * A Unit's transcript. A Unit that continued an earlier Unit's session (`agent(prompt, { session })`) gets ONLY its
   * own turn by default, with `earlier` saying how much came before; `whole: true` returns the full conversation.
   */
  async getTranscript(runId: string, unitId: string, options: { whole?: boolean } = {}): Promise<GetTranscriptOutput> {
    const run = this.deps.store.get(runId) ?? (await this.deps.journal.read(runId))?.run
    if (!run) throw new WorkflowProtocolError("not_found", `No Run "${runId}" in this location.`)
    const unit = run.units.find((candidate) => candidate.unitId === unitId)
    if (!unit) throw new WorkflowProtocolError("not_found", `Run "${runId}" has no Unit "${unitId}".`)
    if (!unit.sessionID)
      throw new WorkflowProtocolError(
        "not_found",
        `Unit "${unitId}" has no session (it never started, or was replayed).`,
      )
    let messages: readonly HostMessage[]
    try {
      messages = await this.deps.host.session.context({ sessionID: unit.sessionID })
    } catch (error) {
      throw new WorkflowProtocolError("not_found", sessionGoneMessage(error))
    }
    const whole = toTranscript(unit.sessionID, messages)
    // A session can carry several Units (`agent(prompt, { session })`): one conversation, several turns. The
    // engine writes each turn's prompt as the user message that opens it, and turns run strictly one after another
    // in one session, so the boundaries are recoverable from the transcript itself — no extra state to journal.
    const turns = run.units
      .filter((candidate) => candidate.sessionID === unit.sessionID)
      .toSorted((a, b) => a.ordinal - b.ordinal)
    if (turns.length <= 1) return whole
    if (options.whole) return { ...whole, turns: turns.length }
    const bounds = turnBoundaries(whole.messages, turns)
    const start = bounds.get(unit.ordinal)
    if (start === undefined) return { ...whole, turns: turns.length }
    // The Unit's own turn: from its opening user message up to the next turn's (or the end).
    const next = turns.find((candidate) => candidate.ordinal > unit.ordinal)
    const end = next ? (bounds.get(next.ordinal) ?? whole.messages.length) : whole.messages.length
    return {
      ...whole,
      messages: whole.messages.slice(start, end),
      ...(start > 0 ? { earlier: start } : {}),
      turns: turns.length,
    }
  }

  async getResult(runId: string): Promise<{ runId: string; status: Run["status"]; result: unknown }> {
    const live = this.deps.store.get(runId)
    if (live && !isTerminal(live.status)) {
      throw new WorkflowProtocolError("invalid_state", `Run "${runId}" has not finished yet.`, { retryable: true })
    }
    if (this.results.has(runId)) return { runId, status: live!.status, result: this.results.get(runId) }
    const record = await this.deps.journal.read(runId)
    if (!record) throw new WorkflowProtocolError("not_found", `No Run "${runId}" in this location.`)
    return { runId, status: record.run.status, result: record.result ?? null }
  }

  async getActivity(runId: string): Promise<ActivityEntry[]> {
    const entries = this.activity.get(runId)
    if (entries) return entries.map((entry) => ({ ...entry }))
    const run = (await this.getRun(runId)).run
    return run.logs.map((message) => ({ kind: "log" as const, message, time: run.startedAt, unitId: null }))
  }

  async listWorkflows(): Promise<ListWorkflowsOutput> {
    const registry = await buildRegistry({
      directory: this.deps.location,
      ...(this.deps.cacheDir ? { cacheDir: this.deps.cacheDir } : {}),
    })
    return {
      workflows: [...registry.entries.values()]
        .toSorted((a, b) => a.key.localeCompare(b.key))
        .map((entry) => ({
          key: entry.key,
          name: entry.meta.name,
          description: entry.meta.description,
          whenToUse: entry.meta.whenToUse ?? null,
          phases: (entry.meta.phases ?? []).map((phase) => ({ title: phase.title, detail: phase.detail ?? null })),
          args: argsSchemaOf(entry.meta.args),
          path: entry.absPath,
          scope: entry.scope,
        })),
      collisions: registry.collisions.map((c) => ({
        key: c.key,
        kept: c.kept,
        shadowed: c.shadowed,
        sameScope: c.sameScope,
      })),
      failures: registry.failures.map((f) => ({ path: f.absPath, error: f.error })),
    }
  }

  eventsSince(after = 0, epoch?: string) {
    const tail = this.deps.store.eventsSince(after, epoch)
    return {
      events: tail.events.map((event) => elideEvent(event)),
      complete: tail.complete,
      latest: tail.latest,
      epoch: tail.epoch,
    }
  }

  // ------------------------------------------------------------------------------------------------------------
  // Commands
  // ------------------------------------------------------------------------------------------------------------

  /**
   * Start a Run. Resolves as soon as the Run exists (its `runId` is addressable); `done` settles when it ends.
   * Throws {@link WorkflowProtocolError} when nothing could be started (unknown name, invalid source, …).
   */
  async startRun(
    input: { name?: string; source?: string; args?: unknown; parentSessionID?: string; requestId?: string },
    options: StartOptions = {},
  ): Promise<StartedRun> {
    if (input.requestId && this.started.has(input.requestId)) {
      const runId = this.started.get(input.requestId)!
      return { runId, done: Promise.resolve({ run: this.deps.store.get(runId)! }) }
    }
    if (!!input.name === !!input.source) {
      throw new WorkflowProtocolError(
        "invalid_args",
        "Provide exactly one of `name` (a durable Workflow) or `source` (inline).",
      )
    }
    const args = normalizeArgs(input.args)
    const parentSessionID =
      input.parentSessionID ?? (await this.starterSession(input.name ?? "inline", options.surface))
    // The caller's model, for `agent(…, { model: "inherit" })` and a bare `agent(…, { effort })`. Resume passes the
    // value journaled with the original Run (`options.callerModel`), so the inheritance survives a gone session;
    // otherwise it is resolved live from `parentSessionID`. Best-effort: a session that cannot be read (gone,
    // another machine) or a synthetic starter yields `null`, and inheritance is refused with a Run log line rather
    // than a crash — the Run itself does not depend on it.
    const callerModel =
      options.callerModel !== undefined ? options.callerModel : await this.callerModelOf(parentSessionID)

    let source: string
    let sourcePath: string | undefined = options.resume?.sourcePath
    // Filled by `load()` for a Workflow with local imports, and journaled with the Run so resume reads none of them.
    let executionSource: string | undefined = options.resume?.executionSource
    let identity: WorkflowIdentity
    if (input.name) {
      const registry = await buildRegistry({
        directory: this.deps.location,
        ...(this.deps.cacheDir ? { cacheDir: this.deps.cacheDir } : {}),
      })
      const entry = registry.entries.get(input.name)
      if (!entry) {
        const known = Array.from(registry.entries.keys()).toSorted()
        throw new WorkflowProtocolError(
          "not_found",
          `No durable Workflow named "${input.name}". Registered: ${known.length ? known.join(", ") : "(none)"}.`,
          {
            details: { known },
          },
        )
      }
      source = await readFile(entry.absPath, "utf8")
      sourcePath = entry.absPath
      identity = options.identity ?? {
        key: entry.key,
        name: entry.meta.name,
        description: entry.meta.description,
        provenance: "durable",
      }
    } else {
      source = input.source!
      // The script's own name comes from running it, so until it is approved the Run has a placeholder name.
      identity = options.identity ?? {
        key: null,
        name: UNAPPROVED_NAME,
        description: "An inline Workflow waiting for approval",
        provenance: "inline",
      }
    }

    // Loading a module runs its top-level code. A durable Workflow is trusted and loads now; inline source loads
    // only after it is approved (below), on every path including resume: a rejected Run keeps its script.
    const load = async (): Promise<DefineWorkflowConfig> => {
      try {
        const loaded = await loadWorkflow(source, {
          ...(this.deps.cacheDir ? { cacheDir: this.deps.cacheDir } : {}),
          ...(sourcePath ? { sourcePath } : {}),
          ...(executionSource !== undefined ? { executionSource } : {}),
        })
        if (loaded.executionSource !== undefined) executionSource = loaded.executionSource
        return loaded.config
      } catch (error) {
        throw new WorkflowProtocolError(
          "invalid_args",
          `The Workflow did not load: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
    }
    const inline = identity.provenance === "inline"
    let config: DefineWorkflowConfig | null = inline ? null : await load()

    const runId = crypto.randomUUID()
    if (input.requestId) this.started.set(input.requestId, runId)
    const store = this.deps.store
    store.create(
      newRun({
        runId,
        workflow: identity,
        location: this.deps.location,
        parentSessionID,
        phases: (config?.meta.phases ?? []).map((phase) => phase.title),
        background: options.background ?? false,
        resumeOf: options.resumeOf ?? null,
        status: "queued",
      }),
    )
    // Journaled while still queued: a Run refused or stopped before it starts keeps its script (resumable) and a
    // terminal record. The orchestrator's own `begin` later rewrites the same files.
    await this.deps.journal.begin(store.get(runId)!, {
      source,
      args,
      instance: this.deps.instance,
      ...(executionSource !== undefined ? { executionSource } : {}),
      callerModel: formatModel(callerModel ?? undefined),
    })
    const live: LiveRun = { stop: () => {}, units: new Map() }
    const queuedStop = new AbortController()
    live.stop = (reason) => queuedStop.abort(new Error(reason ?? "stopped"))
    this.live.set(runId, live)
    const signal = options.signal ? AbortSignal.any([options.signal, queuedStop.signal]) : queuedStop.signal

    let releaseRun: () => void = () => {}
    const done = (async (): Promise<{ output?: RunWorkflowOutput; error?: string; run: Run }> => {
      try {
        if (inline) {
          const verdict = await this.approveInline(runId, source, parentSessionID, signal)
          if (verdict !== true) {
            await this.endQueued(runId, verdict)
            return { error: verdict, run: store.get(runId)! }
          }
          // Approved (possibly by policy, with no wait): a request cancelled meanwhile never loads the script.
          if (signal.aborted) {
            await this.endQueued(runId, "stopped before it started", "stopped")
            return { error: "stopped before it started", run: store.get(runId)! }
          }
          try {
            config = await load()
          } catch (error) {
            const reason = error instanceof Error ? error.message : String(error)
            await this.endQueued(runId, reason)
            return { error: reason, run: store.get(runId)! }
          }
          if (identity.name === UNAPPROVED_NAME)
            identity = { ...identity, name: config.meta.name, description: config.meta.description }
          store.apply({
            type: "run.patch",
            runId,
            patch: { workflow: identity, phases: (config.meta.phases ?? []).map((phase) => phase.title) },
          })
        }
        if (!config) throw new Error("the Workflow was not loaded")
        // Isolation is intersected (narrow-only): the Workflow's `meta.isolation` ∩ the caller's override.
        // Any preset/manifest policy already reached `meta` through an ordinary JSON import in the Workflow file.
        const effectiveIsolation = intersectIsolation(config.meta.isolation, options.isolation)
        if (signal.aborted) {
          await this.endQueued(runId, "stopped before it started", "stopped")
          return { error: "stopped before it started", run: store.get(runId)! }
        }
        // At most maxConcurrentRuns Runs execute at once; this one waits, queued, for a slot.
        if (runSlotsFull()) {
          store.apply({
            type: "run.log",
            runId,
            value: `waiting: ${this.deps.config.maxConcurrentRuns} Runs are already running (maxConcurrentRuns)`,
            kind: "engine",
          })
        }
        try {
          releaseRun = await runSlot(signal)
        } catch {
          await this.endQueued(runId, "stopped before it started", "stopped")
          return { error: "stopped before it started", run: store.get(runId)! }
        }
        const output = await runWorkflow({
          config,
          source,
          ...(executionSource !== undefined ? { executionSource } : {}),
          identity,
          args,
          host: this.deps.host,
          index: this.deps.index,
          broker: this.deps.broker,
          store,
          journal: this.deps.journal,
          runId,
          parentSessionID,
          callerModel,
          location: this.deps.location,
          instance: this.deps.instance,
          signal,
          // "0 = off" turns into "no deadline" here, once, before runWorkflow — a 0 must not become an instant timer.
          pluginGraceMs: this.deps.config.askGraceMinutes > 0 ? this.deps.config.askGraceMinutes * 60_000 : null,
          background: options.background ?? false,
          limits: this.deps.config.limits,
          slot: unitSlot,
          maxConcurrency: this.deps.config.maxConcurrentUnits,
          // Isolation: meta ∩ caller, resolved by the service; the orchestrator applies it as-is.
          ...(effectiveIsolation ? { isolation: effectiveIsolation } : {}),
          // MCP isolation needs the process's server list; fetched only when the effective policy restricts MCP.
          ...(effectiveIsolation?.mcp !== undefined ? { mcpServers: await this.mcpServerNames() } : {}),
          resolveWorkflow: (name) => this.resolveDurable(name),
          existingRun: true,
          ...(identity.provenance === "inline" && !this.deps.config.inlineCapabilities
            ? {
                capabilities: {
                  disabled:
                    "inline Workflows have no capabilities in this project (plugin option inlineCapabilities: false)",
                },
              }
            : {}),
          ...(options.replay ? { replay: options.replay } : {}),
          ...(options.resumeOf ? { resumeOf: options.resumeOf } : {}),
          onRegister: (_id, stop) => {
            live.stop = stop
          },
          onUnitSession: (_id, unitId, _sessionID, stop) => {
            live.units.set(unitId, stop)
          },
          onResult: (id, result) => {
            this.results.set(id, result)
          },
          onSettled: (run) => {
            if (run.status === "succeeded" && this.deps.config.retention === "delete-on-success") {
              store.apply({ type: "run.patch", runId, patch: { cleanup: "pending" } })
              void this.deps.journal.update(store.get(runId)!)
            }
          },
        })
        return { output, run: store.get(runId)! }
      } catch (error) {
        return { error: error instanceof Error ? error.message : String(error), run: store.get(runId)! }
      } finally {
        releaseRun()
        this.live.delete(runId)
      }
    })()
    return { runId, done }
  }

  /**
   * Server names for `meta.isolation.mcp`, or `[]` when the host gives no list. Never throws: an unavailable host or
   * a listing error just means "hide nothing", which is the pre-isolation behavior.
   */
  private async mcpServerNames(): Promise<string[]> {
    try {
      return (await this.deps.mcpServers?.()) ?? []
    } catch {
      return []
    }
  }

  /** Load a saved Workflow by key (for `ctx.workflow`). */
  private async resolveDurable(name: string): Promise<DefineWorkflowConfig> {
    const registry = await this.buildRegistry()
    const entry = registry.entries.get(name)
    if (!entry)
      throw new Error(
        `ctx.workflow: no saved Workflow named "${name}" (known: ${Array.from(registry.entries.keys()).toSorted().join(", ") || "none"})`,
      )
    const source = await readFile(entry.absPath, "utf8")
    return (
      await loadWorkflow(source, {
        sourcePath: entry.absPath,
        ...(this.deps.cacheDir ? { cacheDir: this.deps.cacheDir } : {}),
      })
    ).config
  }

  /** The live registry for this location, with the service's cache dir. */
  private buildRegistry() {
    return buildRegistry({
      directory: this.deps.location,
      ...(this.deps.cacheDir ? { cacheDir: this.deps.cacheDir } : {}),
    })
  }

  /** The session a surface-started Run is attributed to. */
  private async starterSession(workflow: string, surface = "a workflow surface"): Promise<string> {
    const info = await this.deps.host.session.create({
      title: `⟡ wf · ${workflow} (started from ${surface})`,
      metadata: { workflow: { protocol: PROTOCOL_VERSION, starter: true } },
      permissions: [],
    })
    return info.id
  }

  /**
   * The model of the session that launched a Run, as a {@link HostModelRef}, or `null` when it cannot be known.
   *
   * Best-effort and never throws: an unreadable session (gone, another machine) or a starter with no model both
   * yield `null`. The Run logs a line where inheritance was requested so the absence is legible, and runs on the
   * subagent's own model instead.
   */
  private async callerModelOf(sessionID: string): Promise<HostModelRef | null> {
    try {
      const info = await this.deps.host.session.get({ sessionID })
      return info.model ?? null
    } catch {
      return null
    }
  }

  /** End a Run that never started running. Journaled first, announced second (the orchestrator's rule). */
  private async endQueued(runId: string, reason: string, status: Run["status"] = "failed"): Promise<void> {
    const run = this.deps.store.get(runId)
    if (!run || isTerminal(run.status)) return
    this.deps.store.apply({ type: "run.log", runId, value: reason, kind: "engine" })
    const current = this.deps.store.get(runId)!
    const patch: Partial<Run> = { status, endedAt: Date.now(), ...(status === "succeeded" ? {} : { error: reason }) }
    await this.deps.journal.finish({ ...current, ...patch, revision: current.revision + 1 }, null)
    if (!isTerminal(this.deps.store.get(runId)?.status ?? "failed"))
      this.deps.store.apply({ type: "run.ended", runId, patch })
  }

  /** Plugin policy and project approval: `true` passes, a string refuses, `null` means a person must decide. */
  private async inlineGate(): Promise<true | string | null> {
    const policy = this.deps.config.inline
    if (policy === "allow") return true
    if (policy === "deny") return 'inline Workflows are disabled for this project (plugin option inline: "deny")'
    if (await this.deps.approvals.get()) return true
    return null
  }

  /** The inline gate: project approval, plugin policy, or a person — never silent. */
  private async approveInline(
    runId: string,
    source: string,
    sessionID: string,
    signal: AbortSignal,
    request: { action: "run" | "save"; target: string | null } = { action: "run", target: null },
  ): Promise<true | string> {
    const gate = await this.inlineGate()
    if (gate !== null) return gate
    const verdict = await this.deps.broker.approval({
      runId,
      sessionID,
      detail: {
        action: request.action,
        target: request.target,
        sha256: sha256(source),
        bytes: Buffer.byteLength(source),
        source,
        requestingSessionID: sessionID,
      },
      signal,
    })
    if (verdict === "once") return true
    if (verdict === "project") {
      await this.deps.approvals.set()
      return true
    }
    const what = request.action === "save" ? "saving the inline Workflow" : "the inline Workflow"
    if (verdict === "reject") return `${what} was rejected by the user`
    return signal.aborted
      ? "stopped before it started"
      : `no one approved ${what} (no workflow surface is attached). Open the TUI or the web app and retry, approve inline runs for this project, or set the plugin option inline: "allow".`
  }

  stopRun(runId: string, reason = "stopped by the user"): void {
    const live = this.live.get(runId)
    if (!live) {
      const run = this.deps.store.get(runId)
      if (run && !isTerminal(run.status)) {
        void this.endQueued(runId, reason, "stopped")
        return
      }
      throw new WorkflowProtocolError("invalid_state", `Run "${runId}" is not running.`)
    }
    live.stop(reason)
  }

  stopUnit(runId: string, unitId: string): void {
    const stop = this.live.get(runId)?.units.get(unitId)
    const binding = this.deps.index.all().find((candidate) => candidate.runId === runId && candidate.unitId === unitId)
    if (!stop || !binding || binding.settled)
      throw new WorkflowProtocolError("invalid_state", `Unit "${unitId}" is not running.`)
    stop()
  }

  async restartUnit(runId: string, unitId: string): Promise<void> {
    const binding = this.deps.index.all().find((candidate) => candidate.runId === runId && candidate.unitId === unitId)
    if (!binding || binding.settled)
      throw new WorkflowProtocolError(
        "invalid_state",
        `Unit "${unitId}" is not running; resume the Run to re-run finished Units.`,
      )
    if (binding.restarts >= MAX_RESTARTS)
      throw new WorkflowProtocolError("invalid_state", `Unit "${unitId}" was already restarted ${MAX_RESTARTS} times.`)
    if (binding.restart) throw new WorkflowProtocolError("conflict", `Unit "${unitId}" is already restarting.`)
    if (!binding.turnActive) {
      throw new WorkflowProtocolError(
        "invalid_state",
        `Unit "${unitId}" is finishing its turn; a restart only takes effect while it is working. Try again, or resume the Run later.`,
        { retryable: true },
      )
    }
    binding.restart = true
    await this.deps.host.session.interrupt({ sessionID: binding.sessionID })
    this.deps.store.apply({
      type: "run.log",
      runId,
      value: `restarted a Unit in its own session`,
      kind: "engine",
      unitId,
    })
  }

  /** Resume a finished or interrupted Run: replay what it finished, run the rest live. */
  async resumeRun(runId: string, rerunFailed = true, options: StartOptions = {}): Promise<StartedRun> {
    const live = this.deps.store.get(runId)
    if (live && !isTerminal(live.status))
      throw new WorkflowProtocolError("invalid_state", `Run "${runId}" is still running.`)
    const record = await this.deps.journal.read(runId)
    if (!record || !record.source)
      throw new WorkflowProtocolError("not_found", `Run "${runId}" has no journaled script to resume.`)
    // Another process (a second OpenCode, `opencode run`) may still be running it: never start a second copy.
    if (
      !isTerminal(record.run.status) &&
      record.owner &&
      ownerAlive(record.owner) &&
      !(record.owner.pid === process.pid)
    ) {
      throw new WorkflowProtocolError(
        "invalid_state",
        `Run "${runId}" is still running in another OpenCode process (pid ${record.owner.pid}).`,
        { retryable: true },
      )
    }
    const run = record.run
    // A replayed Unit is journaled with `sessionID: null` (it did not run in that Run), so resuming a RESUME would see
    // no session at all and its receipt would report `[]` — the very gap this closes. Walk the resume chain back to the
    // Run that actually ran each Unit and take its session from there.
    const original = await originalSessions(this.deps.journal, run)
    const units = new Map<number, ReplayUnit>()
    for (const unit of run.units) {
      const sessionID = original.get(unit.ordinal)
      units.set(unit.ordinal, {
        prompt: unit.prompt,
        status: unit.status,
        ...(unit.output !== undefined ? { output: unit.output } : {}),
        schema: unit.schema,
        subagent: unit.subagent,
        // The session the Unit was ORIGINALLY recorded with, so a replayed Unit's receipt can still read the evidence
        // it left. The replayed Unit itself keeps `sessionID: null` (it did not run in this Run): this is the receipt's
        // source only, never the Unit's.
        ...(sessionID ? { sessionID } : {}),
      })
    }
    // One entry per `ctx.ask` the script got past, in order. An ask released because the Run stopped is not a
    // decision (skip it: ask again); a person handing one back chose the fallback (null replays the fallback).
    const answers = run.resolved
      .filter((entry) => entry.origin === "script" && !(entry.by === "automation" && entry.outcome === "cancelled"))
      .toSorted((a, b) => a.raisedAt - b.raisedAt)
      .map((entry) => (entry.answers.length > 0 ? entry.answers : null))
    const replay: ReplayPlan = { units, answers, rerunFailed, diverged: false }
    // A Workflow with local imports resumes from its own journal: `execution.ts` (the bundled module, imports
    // inlined) is imported directly, so none of the original files are read — resume works even if they were
    // edited, moved or removed. Records journaled before `execution.ts` existed fall back to re-bundling, using
    // the durable file's path only to locate its relative imports: the entry bytes bundled are still the
    // journaled `record.source`, so an edited file cannot change what a resume runs. When the file is gone and
    // its imports cannot be located, the resume fails with a clear error rather than running different code.
    let executionSource: string | undefined
    let sourcePath: string | undefined
    if (record.executionSource !== undefined) {
      executionSource = record.executionSource
    } else if (record.run.workflow.provenance === "durable" && hasRelativeImports(record.source)) {
      const key = record.run.workflow.key
      const entry = key ? (await this.buildRegistry()).entries.get(key) : undefined
      if (!entry) {
        throw new WorkflowProtocolError(
          "invalid_state",
          `Run "${runId}" was journaled before Workflows kept their bundled script, and its durable file ` +
            `(${key ?? record.run.workflow.name}) is no longer registered. It cannot be resumed.`,
        )
      }
      sourcePath = entry.absPath
    }
    // The journaled script, not the file on disk: a resume replays the Run that happened, even if the durable
    // file was edited since (a changed script diverges and runs live from the first changed Unit).
    return this.startRun(
      {
        source: record.source,
        args: record.args,
        ...(run.parentSessionID ? { parentSessionID: run.parentSessionID } : {}),
      },
      {
        ...options,
        callerModel: toHostModel(record.callerModel ?? undefined) ?? null,
        replay,
        resumeOf: runId,
        identity: run.workflow,
        resume: {
          ...(sourcePath ? { sourcePath } : {}),
          ...(executionSource !== undefined ? { executionSource } : {}),
        },
      },
    )
  }

  /** Native OpenCode forms are answered through OpenCode's own form API (the TUI does), not through the engine. */
  private refuseNativeForm(runId: string, interactionId: string): void {
    const pending = this.deps.store
      .get(runId)
      ?.interactions.find((candidate) => candidate.interactionId === interactionId)
    if (pending?.form) {
      throw new WorkflowProtocolError(
        "unsupported",
        "This is a native OpenCode form; answer or dismiss it in the OpenCode TUI (/workflows).",
      )
    }
  }

  async replyInteraction(runId: string, interactionId: string, answers: string[][]): Promise<void> {
    this.refuseNativeForm(runId, interactionId)
    const outcome = await this.deps.broker.reply(runId, interactionId, answers)
    if (outcome === "not_pending") {
      throw new WorkflowProtocolError("conflict", "That interaction is not pending.")
    }
    if (outcome === "bad_answers") {
      throw new WorkflowProtocolError("conflict", "The answer does not fit this interaction's options.")
    }
    if (outcome === "undeliverable") {
      throw new WorkflowProtocolError(
        "conflict",
        "The answer could not be delivered; the question is still pending — try again.",
      )
    }
  }

  async cancelInteraction(runId: string, interactionId: string): Promise<void> {
    this.refuseNativeForm(runId, interactionId)
    if (!(await this.deps.broker.cancel(runId, interactionId))) {
      throw new WorkflowProtocolError("conflict", "That interaction is not pending.")
    }
  }

  /** Promote a Run's script to a durable Workflow in `<project>/.opencode/workflows/`. */
  async saveRun(runId: string, name?: string): Promise<{ key: string; path: string }> {
    const record = await this.deps.journal.read(runId)
    if (!record?.source) throw new WorkflowProtocolError("not_found", `Run "${runId}" has no journaled script.`)
    if (record.run.workflow.provenance === "durable" && !name) {
      throw new WorkflowProtocolError(
        "conflict",
        `${record.run.workflow.key ?? record.run.workflow.name} is already a durable Workflow.`,
      )
    }
    const save = name ?? record.run.workflow.name
    // A durable Workflow's source is already trusted; inline source that a person approved to run (this exact
    // text) saves without asking again. Anything else — a refused Run, say — asks, as a new save does.
    const approvedBefore =
      record.run.workflow.provenance === "durable" ||
      record.run.resolved.some(
        (interaction) =>
          interaction.kind === "approval" &&
          interaction.approval?.action === "run" &&
          interaction.approval.sha256 === sha256(record.source!) &&
          ["Run once", "Always for this project"].includes(interaction.answers[0]?.[0] ?? ""),
      )
    if (approvedBefore) return this.writeDurable(record.source, this.saveTarget(save))
    return this.saveInline(record.source, save, record.run.parentSessionID)
  }

  /**
   * Save inline source as a durable Workflow (`workflow_inline({ save })`). A saved Workflow later runs by name with
   * no approval, so saving needs the same approval as running, and the source is not loaded (its code does not
   * run) before it is approved. The request is held by a queued Run that ends when the save is decided.
   */
  async saveInline(
    source: string,
    save: string,
    parentSessionID: string,
    signal: AbortSignal = new AbortController().signal,
  ): Promise<{ key: string; path: string }> {
    const target = this.saveTarget(save)
    const gate = await this.inlineGate()
    if (typeof gate === "string") throw new WorkflowProtocolError("forbidden", gate)
    const cancelled = () => new WorkflowProtocolError("invalid_state", "The save was cancelled before it was written.")
    if (gate === true) {
      if (signal.aborted) throw cancelled()
      return this.writeDurable(source, target)
    }

    const runId = crypto.randomUUID()
    const store = this.deps.store
    const relative = path.relative(this.deps.location, target)
    store.create(
      newRun({
        runId,
        workflow: { key: null, name: `save ${save}`, description: `Save as ${relative}`, provenance: "inline" },
        location: this.deps.location,
        parentSessionID,
        phases: [],
        background: false,
        resumeOf: null,
        status: "queued",
      }),
    )
    await this.deps.journal.begin(store.get(runId)!, { source, args: null, instance: this.deps.instance })
    const stop = new AbortController()
    this.live.set(runId, { stop: (reason) => stop.abort(new Error(reason ?? "stopped")), units: new Map() })
    try {
      const verdict = await this.approveInline(runId, source, parentSessionID, AbortSignal.any([signal, stop.signal]), {
        action: "save",
        target: relative,
      })
      if (verdict !== true) {
        await this.endQueued(runId, verdict)
        throw new WorkflowProtocolError("forbidden", verdict)
      }
      if (signal.aborted) {
        await this.endQueued(runId, "cancelled before it was written", "stopped")
        throw cancelled()
      }
      try {
        const saved = await this.writeDurable(source, target)
        await this.endQueued(runId, `saved as "${saved.key}" at ${relative}`, "succeeded")
        return saved
      } catch (error) {
        await this.endQueued(runId, error instanceof Error ? error.message : String(error))
        throw error
      }
    } finally {
      this.live.delete(runId)
    }
  }

  /** Where a save name lands, checked without touching the source. */
  private saveTarget(save: string): string {
    const rel = save.replace(/\.ts$/, "")
    const root = path.join(this.deps.location, ".opencode", "workflows")
    const target = path.join(root, `${rel}.ts`)
    if (!path.resolve(target).startsWith(path.resolve(root) + path.sep)) {
      throw new WorkflowProtocolError(
        "invalid_args",
        `The save name must stay within .opencode/workflows (got ${JSON.stringify(save)}).`,
      )
    }
    if (rel.split(/[/\\]/)[0] === "runs")
      throw new WorkflowProtocolError("invalid_args", "`runs/` is reserved for the run journal.")
    if (existsSync(target)) throw new WorkflowProtocolError("conflict", `A Workflow file already exists at ${target}.`)
    return target
  }

  /** Load (its code runs) and write an approved or trusted source as a durable Workflow. */
  private async writeDurable(source: string, target: string): Promise<{ key: string; path: string }> {
    let meta: DefineWorkflowConfig["meta"]
    try {
      meta = (await loadWorkflowConfig(source, this.deps.cacheDir ? { cacheDir: this.deps.cacheDir } : {})).meta
    } catch (error) {
      throw new WorkflowProtocolError(
        "invalid_args",
        `The source is not a Workflow: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    if (existsSync(target)) throw new WorkflowProtocolError("conflict", `A Workflow file already exists at ${target}.`)
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(target, source, "utf8")
    let key = meta.name
    try {
      const registry = await buildRegistry({
        directory: this.deps.location,
        ...(this.deps.cacheDir ? { cacheDir: this.deps.cacheDir } : {}),
      })
      key =
        [...registry.entries.values()].find((entry) => path.resolve(entry.absPath) === path.resolve(target))?.key ?? key
    } catch {
      // Report meta.name.
    }
    return { key, path: target }
  }

  /**
   * Retention for one Run's Unit sessions. The server plugin cannot delete sessions: a surface with a full
   * client deletes them and reports `deleted`; without that, the Run is marked `cleanup: pending`.
   */
  async cleanupRun(runId: string, deleted: string[] = []): Promise<{ deleted: number; pending: number }> {
    const live = this.deps.store.get(runId)
    const run = live ?? (await this.deps.journal.read(runId))?.run
    if (!run) throw new WorkflowProtocolError("not_found", `No Run "${runId}" in this location.`)
    if (!isTerminal(run.status))
      throw new WorkflowProtocolError("invalid_state", "Stop the Run before deleting its Unit sessions.")
    const sessions = new Set(run.units.map((unit) => unit.sessionID).filter((id): id is string => !!id))
    for (const id of deleted) sessions.delete(id)
    const cleanup: Run["cleanup"] = sessions.size === 0 ? "done" : "pending"
    const updated = { ...run, cleanup }
    if (live) this.deps.store.apply({ type: "run.patch", runId, patch: { cleanup } })
    await this.deps.journal.update(live ? this.deps.store.get(runId)! : updated)
    return { deleted: deleted.length, pending: sessions.size }
  }

  /**
   * Called once per process when the location's service is first created: a journaled Run still marked
   * running whose owner process is gone was killed mid-run. Mark it interrupted so a surface can offer resume.
   */
  async reconcileJournal(): Promise<number> {
    let marked = 0
    for (const entry of await this.deps.journal.list({ status: ["running", "queued"] })) {
      if (this.deps.store.get(entry.runId)) continue
      const record = await this.deps.journal.read(entry.runId)
      if (!record) continue
      const owner = record.owner
      if (owner && owner.pid !== process.pid && ownerAlive(owner)) continue
      if (owner && owner.pid === process.pid && owner.instance === this.deps.instance) continue
      await this.deps.journal.update({
        ...record.run,
        status: "interrupted",
        endedAt: record.run.endedAt ?? Date.now(),
        error: "the OpenCode service stopped while this Run was running; resume it",
      })
      marked += 1
    }
    if (marked > 0)
      this.deps.store.emit("resync.required", { reason: `${marked} interrupted Run(s) found in the journal` })
    return marked
  }

  liveRuns(): number {
    return this.live.size
  }
}

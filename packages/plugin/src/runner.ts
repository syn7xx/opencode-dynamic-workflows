/**
 * The Unit runner — one `agent()` call, one Unit session, on OpenCode V2's public session API.
 *
 *     create (title, agent, model, create-time metadata, ruleset) → prompt → wait → context → (repair) → result
 *
 * Decisions:
 *
 * - The Unit is an ordinary, unlinked session. Its identity goes in `metadata.workflow` at create time —
 *   the plugin cannot update metadata later — and in the process-wide Unit index.
 * - `prompt` only admits; `wait` resolves when the session settles. Stopping a Unit is `interrupt`.
 * - Typed results come from the plugin-owned `workflow_result` tool (validated in the tool itself, so the model
 *   can correct itself within the same turn). If the model answers in text instead, the JSON in that text is
 *   tried next, then a short repair turn in the SAME session, then — last — an extraction call. Every attempt
 *   is recorded, and every turn stays visible in the Unit's transcript.
 * - The runner never throws: a failed Unit is a value, recorded by the context in `ctx.errors`.
 */
import type { z } from "zod"

import { helperPromptDirective, RESTART_TURN_PREFIX } from "./helper-marker"
import {
  finalAssistant,
  type EngineHost,
  type HostModelRef,
  type HostPermissionRule,
  type HostSessionInfo,
} from "./host"
import { isolationRules } from "./isolation"
import { addUsage, emptyUsage, type ResultPath, type UnitAttempt, type Usage } from "./protocol"
import { modelJsonSchema } from "./schema-bridge"
import { formatIssues, type UnitBinding, type UnitIndex } from "./units"
import type { IsolationPolicy } from "./workflow"

/** Default subagent when a Unit names none — OpenCode V2's built-in general-purpose subagent. */
export const DEFAULT_SUBAGENT = "general"

/** Extra repair turns for a typed Unit (the first turn is not counted). */
export const DEFAULT_RETRIES = 2

/** Model requests one Unit may make before the engine stops it (runaway guard; a looping model has made 170 in 40 s). */
export const DEFAULT_MAX_UNIT_STEPS = 250

/** How many times one Unit may be restarted from a surface. */
export const MAX_RESTARTS = 5

/** Rules every Unit session carries after the author's: typed results always work, recursion never does. */
export const ENGINE_UNIT_RULES: HostPermissionRule[] = [
  { action: "workflow_result", resource: "*", effect: "allow" },
  // Units ask through the broker via the plugin's `workflow_question` tool, never through a native form: a form
  // raised in a headless Run would wait forever. The `context` hook also hides `question` from the Unit's toolset;
  // this rule keeps that guarantee even for a subagent whose own rules would allow it.
  { action: "workflow_question", resource: "*", effect: "allow" },
  { action: "question", resource: "*", effect: "deny" },
  { action: "workflow", resource: "*", effect: "deny" },
  { action: "workflow_inline", resource: "*", effect: "deny" },
]

export const QUESTION_INSTRUCTION =
  "To ask a person something, call the `workflow_question` tool — the native `question` tool is not available in a " +
  "Unit. When the Run is unattended the tool reports that nobody is available; proceed with your best judgement and " +
  "state the assumption you made."

export const RESULT_INSTRUCTION =
  "You are a workflow Unit. When your work is complete, call the `workflow_result` tool exactly once with your " +
  "final answer. Its input must match the tool's schema exactly. If the tool returns a validation error, fix the " +
  "input and call it again. Do not put the final answer in plain text."

export const RESULT_INSTRUCTION_REPAIR =
  "Your task is not complete until you call the `workflow_result` tool. Call it now with your final answer. Do not " +
  "redo the work and do not change your conclusions — only submit them in the required shape."

export interface UnitSpec {
  runId: string
  unitId: string
  workflow: string
  /** The Run's location; also the Unit's unless `unitLocation` names another directory (a worktree). */
  location: string
  unitLocation?: string
  parentSessionID: string
  ordinal: number
  prompt: string
  subagent: string
  label: string | null
  /**
   * Run this turn in an EXISTING session instead of creating one (`agent(prompt, { session })`). The session keeps
   * what it decided at create time — agent, model, directory, ruleset — so `subagent`/`model`/`unitLocation` are
   * not sent, and the Unit's usage is what THIS turn spent, not the session's cumulative total.
   */
  continueSessionID?: string
  model?: HostModelRef
  schema?: z.ZodType
  retries?: number
  timeoutMs?: number
  signal?: AbortSignal
  maxSteps?: number
  /** Author rules (workflow-level then unit-level); engine rules are appended after them. */
  permissions?: HostPermissionRule[]
  /** Isolation policy; its rules are appended LAST (after engine rules) so they always win. Absent ⇒ unrestricted. */
  isolation?: IsolationPolicy
  /** MCP servers this Unit must not use (from `meta.isolation.mcp`); hidden + denied. Absent ⇒ unrestricted. */
  hiddenMcpServers?: readonly string[]
  /** Every MCP server name the process knows, to resolve `<server>_<tool>` → server. */
  knownMcpServers?: readonly string[]
  ask: UnitBinding["ask"]
  permissionPolicy: UnitBinding["permissionPolicy"]
  /** Called once the session exists, with a handle that stops this Unit and the model the session resolved. */
  onSession?: (
    sessionID: string,
    stop: () => void,
    model: HostModelRef | undefined,
    location: string | undefined,
  ) => void
  /** Called when the Unit moves into repair turns. */
  onRepairing?: () => void
  /** For a Unit in another directory: null when it may run there, else why not. Checked once its session exists. */
  checkLocation?: (directory: string) => Promise<string | null>
  /** Take process-wide slots for this Unit (provider, then global). Absent: no cross-Run limit. */
  slot?: (providerID: string | undefined, signal: AbortSignal) => Promise<() => void>
  /**
   * Hard budget: may this Unit spend more? Receives the output tokens the Unit has used so far. Checked before
   * every repair turn and before extraction, so a typed Unit cannot overrun a hard budget on its own.
   */
  mayContinue?: (unitOutputTokens: number) => boolean
}

/**
 * The slice of the session's transcript this Unit's turn occupies, `[start, end)`.
 *
 * Recorded when the turn ends, not derived when a receipt is read: a receipt's `toolCalls` is a lazy getter that may
 * be read after the NEXT turn has already added messages, and a turn can be several prompts (repair turns), so "the
 * last user message" is not a turn boundary. `null` when the transcript could not be measured — a receipt then falls
 * back to the whole session, which is honest for a Unit that owns it.
 */
export interface TurnSlice {
  start: number
  end: number
}

export type UnitRunResult =
  | {
      ok: true
      value: unknown
      sessionID: string
      usage: Usage
      model: HostModelRef | undefined
      path: ResultPath
      attempts: UnitAttempt[]
      /** Messages this turn added to its session, so its receipt can read exactly its own evidence. */
      slice: TurnSlice | null
    }
  | {
      ok: false
      error: string
      stopped: boolean
      sessionID: string | null
      usage: Usage
      model: HostModelRef | undefined
      attempts: UnitAttempt[]
      slice: TurnSlice | null
    }

export function stringifyError(error: unknown): string {
  if (error == null) return "unknown error"
  if (typeof error === "string") return error
  if (error instanceof Error) return error.message
  try {
    return JSON.stringify(error)
  } catch {
    return String(error)
  }
}

export function unitTitle(workflow: string, label: string | null, subagent: string): string {
  return `⟡ wf · ${workflow} · ${label ?? subagent}`
}

/** Pull a JSON object out of a model's reply: a fenced block first, then the outermost braces of the text. */
export function parseJsonFromText(text: string): { ok: true; value: unknown } | { ok: false; error: string } {
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/)
  for (const candidate of [fence?.[1], text]) {
    if (!candidate) continue
    for (const [open, close] of [
      ["{", "}"],
      ["[", "]"],
    ] as const) {
      const start = candidate.indexOf(open)
      const end = candidate.lastIndexOf(close)
      if (start < 0 || end <= start) continue
      try {
        return { ok: true, value: JSON.parse(candidate.slice(start, end + 1)) }
      } catch {
        // try the next shape
      }
    }
  }
  return { ok: false, error: "no parseable JSON object found in the reply" }
}

export function usageFromSession(info: HostSessionInfo | undefined): Usage {
  if (!info?.tokens && info?.cost === undefined) return emptyUsage()
  const tokens = info.tokens ?? {}
  return {
    tokens: {
      input: tokens.input ?? 0,
      output: tokens.output ?? 0,
      reasoning: tokens.reasoning ?? 0,
      cacheRead: tokens.cache?.read ?? 0,
      cacheWrite: tokens.cache?.write ?? 0,
    },
    cost: info.cost ?? 0,
  }
}

/** How many child-session pages a single scan follows before giving up (a runaway tree is not worth a stall). */
const CHILD_SCAN_PAGES = 20

/** How long the whole child walk may take, so a hung listing cannot outlive the Unit's own bounded host calls. */
const CHILD_SCAN_MS = 5_000

/**
 * Everything the Unit's session spent, its own tokens PLUS everything its descendant sessions spent.
 *
 * A Unit's model can spawn work of its own — a subagent through its own `task` tool, an MCP server that calls back,
 * a nested workflow — and the host bills those CHILD sessions separately: `session.get` on the Unit's session reports
 * only that session's totals. Counting just the parent is what made the Run's token figure an undercount.
 *
 * Spelled out by walking the tree (breadth first, every level) rather than summing one page of direct children,
 * because a subagent may itself spawn subagents, and because a host pages its listings. Each walk is scoped to the
 * directory the session lives in — a child inherits its parent's cwd, and a listing that ignored the directory could
 * miss a worktree Unit's children (or pick up a same-id session elsewhere).
 *
 * Best-effort: a listing that fails on one parent loses that parent's children, never the Unit's result. The walk
 * is bounded in time as well as depth — a hung listing answers with what was gathered so far, like every other host
 * call on this path.
 */
export async function usageFromSessionTree(
  host: EngineHost,
  sessionID: string,
  own: Usage,
  directory?: string,
): Promise<Usage> {
  const list = host.session.children
  if (!list) return own
  const deadline = Date.now() + CHILD_SCAN_MS
  let total = own
  let level: string[] = [sessionID]
  // Guards a host that lists a session as its own child, or a cycle no real host should have.
  const seen = new Set(level)
  for (let depth = 0; level.length > 0 && depth < 8; depth++) {
    const next: string[] = []
    for (const parentID of level) {
      let cursor: string | undefined
      for (let page = 0; page < CHILD_SCAN_PAGES; page++) {
        if (Date.now() >= deadline) return total
        let batch: readonly HostSessionInfo[]
        try {
          const listed = await raceDeadline(
            list({ parentID, ...(directory ? { directory } : {}), ...(cursor ? { cursor } : {}) }),
            deadline,
          )
          if (!listed) return total
          batch = listed.data
          cursor = listed.cursor?.next ?? undefined
        } catch {
          break
        }
        for (const child of batch) {
          const childID = child.id
          if (!childID || seen.has(childID)) continue
          seen.add(childID)
          total = addUsage(total, usageFromSession(child))
          next.push(childID)
        }
        if (!cursor) break
      }
    }
    level = next
  }
  return total
}

/** `promise`, or `null` when the deadline passes first: a late answer is ignored, not awaited. */
function raceDeadline<T>(promise: Promise<T>, deadline: number): Promise<T | null> {
  const remaining = deadline - Date.now()
  if (remaining <= 0) return Promise.resolve(null)
  return Promise.race([promise.then((value) => value as T | null), Bun.sleep(remaining).then(() => null)])
}

type Settle = "settled" | "stopped" | "aborted" | "timeout" | "steps" | { error: string }
type Interrupted = Exclude<Settle, "settled">

/** How long to wait for a session to go quiet after `interrupt`, before reading its final usage. */
const DRAIN_MS = 5_000

function interruptedBeforeSession(why: Settle): string {
  if (typeof why === "object") return why.error
  if (why === "timeout") return "unit exceeded its timeout while its session was being created"
  if (why === "stopped") return "unit stopped before its session existed"
  return "unit aborted before its session existed"
}

/** Rough token count for host calls that report no usage (`generate.text` on 2.1.0): ~4 characters a token. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4)
}

function repairText(binding: UnitBinding, lastError: string | undefined): string {
  const reason = lastError
    ? `Your previous result did not match the required schema:\n${lastError}`
    : "You have not submitted your final answer with the `workflow_result` tool."
  return `${reason}\n\n${RESULT_INSTRUCTION_REPAIR}${binding.jsonSchema ? `\n\nRequired schema:\n${JSON.stringify(binding.jsonSchema)}` : ""}`
}

/**
 * Run one Unit to a result. Never throws.
 */
/** What a Unit had set up, so the backstop can clean up and report it whatever point the failure came from. */
interface UnitTrace {
  sessionID: string | null
  attempts: UnitAttempt[]
  release: (() => void) | null
  /**
   * A continuation's session totals BEFORE this turn, so the backstop can report what the turn spent instead of the
   * session's lifetime total. `null` for a session this Unit created (its totals are the Unit's from zero).
   */
  baseline: Usage | null
  /**
   * Where this turn sits in the session's transcript, measured as messages arrive. Kept on the trace because a
   * receipt may be read long after the turn ended — and after later turns added messages.
   */
  slice: TurnSlice | null
}

/** Turn a session's lifetime totals into what THIS turn spent, given a baseline taken before it started. */
function subtractUsage(current: Usage, base: Usage): Usage {
  const delta = (now: number, before: number) => Math.max(0, now - before)
  return {
    tokens: {
      input: delta(current.tokens.input, base.tokens.input),
      output: delta(current.tokens.output, base.tokens.output),
      reasoning: delta(current.tokens.reasoning, base.tokens.reasoning),
      cacheRead: delta(current.tokens.cacheRead, base.tokens.cacheRead),
      cacheWrite: delta(current.tokens.cacheWrite, base.tokens.cacheWrite),
    },
    cost: Math.max(0, current.cost - base.cost),
  }
}

export async function runUnit(host: EngineHost, index: UnitIndex, spec: UnitSpec): Promise<UnitRunResult> {
  const trace: UnitTrace = { sessionID: null, attempts: [], release: null, baseline: null, slice: null }
  try {
    return await runUnitUnsafe(host, index, spec, trace)
  } catch (error) {
    // The contract is "never throws": a failed Unit is a value. This is the backstop for host surprises:
    // unbind the Unit, stop its session, and report what is known about it.
    trace.release?.()
    let usage = emptyUsage()
    if (trace.sessionID) {
      const sessionID = trace.sessionID
      await Promise.resolve()
        .then(() => host.session.interrupt({ sessionID }))
        .catch(() => {})
      usage = await Promise.resolve()
        .then(() => host.session.get({ sessionID }))
        .then(
          // A continuation's session carries earlier turns' totals: report only what THIS turn spent, exactly like
          // the normal path does. Without this a crash would bill the whole conversation to one Unit.
          async (info) => {
            const total = await usageFromSessionTree(host, sessionID, usageFromSession(info), info.location?.directory)
            return trace.baseline ? subtractUsage(total, trace.baseline) : total
          },
          () => emptyUsage(),
        )
    }
    return {
      ok: false,
      error: `the Unit failed unexpectedly: ${stringifyError(error)}`,
      stopped: false,
      sessionID: trace.sessionID,
      usage,
      model: spec.model,
      attempts: trace.attempts,
      slice: trace.slice,
    }
  }
}

async function runUnitUnsafe(
  host: EngineHost,
  index: UnitIndex,
  spec: UnitSpec,
  trace: UnitTrace,
): Promise<UnitRunResult> {
  const attempts = trace.attempts
  let sessionID: string | null = null
  let model: HostModelRef | undefined = spec.model
  const fail = (error: string, stopped = false, usage: Usage = emptyUsage()): UnitRunResult => ({
    ok: false,
    error,
    stopped,
    sessionID,
    usage,
    model,
    attempts,
    slice: trace.slice,
  })

  let jsonSchema: Record<string, unknown> | undefined
  if (spec.schema) {
    try {
      jsonSchema = modelJsonSchema(spec.schema)
    } catch (error) {
      return fail(`agent({ schema }) is not a valid zod schema: ${stringifyError(error)}`)
    }
  }
  if (spec.signal?.aborted) return fail("unit aborted before it started", true)

  // The Unit's deadline and stop signals start before its session exists: a slow create is part of the Unit.
  const stop = new AbortController()
  const stepLimit = new AbortController()
  const timeout =
    spec.timeoutMs && Number.isFinite(spec.timeoutMs) && spec.timeoutMs > 0
      ? AbortSignal.timeout(spec.timeoutMs)
      : undefined
  const guards = [spec.signal, stop.signal, stepLimit.signal, timeout].filter(
    (signal): signal is AbortSignal => !!signal,
  )
  const guard = AbortSignal.any(guards)

  const reason = (): Interrupted =>
    stop.signal.aborted ? "stopped" : stepLimit.signal.aborted ? "steps" : timeout?.aborted ? "timeout" : "aborted"
  const aborted = new Promise<Interrupted>((resolve) => {
    if (guard.aborted) resolve(reason())
    else guard.addEventListener("abort", () => resolve(reason()), { once: true })
  })

  let info: HostSessionInfo
  if (spec.continueSessionID) {
    // A continuation: the session already exists, and what it decided at create time (agent, model, directory,
    // ruleset) is not the host's to change — `session.prompt` takes an id and text. Its model is whatever the
    // session resolved, reported by `session.get`.
    if (guard.aborted) return fail(interruptedBeforeSession(reason()), true)
    sessionID = spec.continueSessionID
    trace.sessionID = sessionID
    try {
      info = await host.session.get({ sessionID })
    } catch (error) {
      return fail(
        `could not read the session this turn continues (${spec.continueSessionID}): ${stringifyError(error)}`,
        guard.aborted,
      )
    }
  } else {
    try {
      // Link the Unit to its parent so desktop keeps it out of the top-level list. The parent may be gone
      // (deleted since the Run started): any read failure creates the Unit unlinked, exactly as before.
      // A Unit with its own location (a worktree or an explicit `location`) is never linked: OpenCode ignores
      // `location` when `parentID` is set and creates the child in the parent's directory, which would silently run
      // the Unit in the launching session's checkout instead of its own. Such a Unit stays a top-level session,
      // as it was before linking existed.
      // The read is raced against abort: a hung parent read must not outlive the Unit's deadline.
      const reading = Promise.resolve(host.session.get({ sessionID: spec.parentSessionID })).then(
        (parent) => ({ parent }),
        () => ({ parent: null }),
      )
      const read = await Promise.race([reading, aborted.then((why) => ({ why }))])
      if ("why" in read)
        return fail(interruptedBeforeSession(read.why), read.why === "stopped" || read.why === "aborted")
      const link = read.parent && !spec.unitLocation
      const creating = Promise.resolve(
        host.session.create({
          title: unitTitle(spec.workflow, spec.label, spec.subagent),
          agent: spec.subagent,
          ...(spec.model ? { model: spec.model } : {}),
          ...(link ? { parentID: spec.parentSessionID } : {}),
          metadata: {
            workflow: {
              protocol: 1,
              runId: spec.runId,
              unitId: spec.unitId,
              ordinal: spec.ordinal,
              attempt: 1,
              parentSessionID: spec.parentSessionID,
              workflow: spec.workflow,
              location: spec.location,
            },
          },
          permissions: [
            ...(spec.permissions ?? []),
            ...ENGINE_UNIT_RULES,
            // Isolation goes LAST: last match wins, so it narrows anything the author or engine allowed above.
            ...isolationRules(spec.isolation),
          ],
          ...(spec.unitLocation ? { location: { directory: spec.unitLocation } } : {}),
        }),
      )
      const created = await Promise.race([creating.then((value) => ({ value })), aborted.then((why) => ({ why }))])
      if ("why" in created) {
        // Stopped while OpenCode was still creating it: stop that session whenever it appears.
        void creating
          .then((late) => (late.id ? host.session.interrupt({ sessionID: late.id }) : undefined))
          .catch(() => {})
        return fail(interruptedBeforeSession(created.why), created.why === "stopped" || created.why === "aborted")
      }
      info = created.value
    } catch (error) {
      return fail(`could not create the Unit session: ${stringifyError(error)}`, guard.aborted)
    }
  }
  sessionID = info.id ?? sessionID
  if (!sessionID) return fail("session.create returned no session id")
  trace.sessionID = sessionID

  const binding: UnitBinding = {
    sessionID,
    runId: spec.runId,
    unitId: spec.unitId,
    location: spec.location,
    workflow: spec.workflow,
    ...(spec.schema ? { schema: spec.schema, jsonSchema } : {}),
    toolCalls: 0,
    invalidCalls: 0,
    steps: 0,
    maxSteps: spec.maxSteps ?? DEFAULT_MAX_UNIT_STEPS,
    repairing: false,
    settled: false,
    restart: false,
    restarts: 0,
    turnActive: false,
    onStepLimit: () => stepLimit.abort(),
    ask: spec.ask,
    permissionPolicy: spec.permissionPolicy,
    ...(spec.hiddenMcpServers && spec.hiddenMcpServers.length > 0 ? { hiddenMcpServers: spec.hiddenMcpServers } : {}),
    ...(spec.knownMcpServers ? { knownMcpServers: spec.knownMcpServers } : {}),
  }
  const unbind = index.bind(binding)
  trace.release = () => {
    binding.settled = true
    unbind()
  }
  model = info.model ?? model
  spec.onSession?.(sessionID, () => stop.abort(), model, info.location?.directory)

  /** Stop the session and give it a bounded moment to go quiet, so its usage is final and no work outlives the Unit. */
  const halt = async (id: string) => {
    // Both steps are bounded: a hung host call must not keep the Unit (and its concurrency slot) forever.
    await Promise.race([
      Promise.resolve()
        .then(() => host.session.interrupt({ sessionID: id }))
        .catch(() => {}),
      Bun.sleep(DRAIN_MS),
    ])
    await Promise.race([Promise.resolve(host.session.wait({ sessionID: id })).catch(() => {}), Bun.sleep(DRAIN_MS)])
  }

  /** Admit a prompt, racing the stop signals; a rejection or a stop halts the session (it may have started). */
  const admit = async (id: string, text: string): Promise<Settle> => {
    if (guard.aborted) {
      await halt(id)
      return reason()
    }
    const outcome = await Promise.race([
      Promise.resolve(host.session.prompt({ sessionID: id, text })).then(
        () => "settled" as const,
        (error: unknown) => ({ error: `could not prompt the Unit session: ${stringifyError(error)}` }),
      ),
      aborted,
    ])
    if (outcome !== "settled") await halt(id)
    return outcome
  }

  const settle = async (id: string): Promise<Settle> => {
    if (guard.aborted) {
      await halt(id)
      return reason()
    }
    const outcome = await Promise.race([
      Promise.resolve(host.session.wait({ sessionID: id })).then(
        () => "settled" as const,
        (error: unknown) => ({ error: `waiting for the Unit session failed: ${stringifyError(error)}` }),
      ),
      aborted,
    ])
    if (outcome !== "settled") await halt(id)
    return outcome
  }

  /** Output tokens and cost of host calls the session does not count (extraction). */
  let extra = emptyUsage()

  /**
   * A continuation's session already spent tokens in earlier turns, and `session.get` reports the session's
   * lifetime totals. What this Unit reports — its usage, its budget share, what the Run adds up — is only THIS
   * turn, so a baseline is taken before the first prompt and subtracted. `null` for a session this Unit created
   * (its totals are the Unit's from zero).
   */
  const baseline: Usage | null = spec.continueSessionID
    ? // Same basis as `readUsage`: the whole session TREE's totals before this turn, so a subagent that ran in an
      // earlier turn is not billed to this one, and one spawned during this turn is.
      await usageFromSessionTree(host, sessionID, usageFromSession(info), info.location?.directory)
    : null
  trace.baseline = baseline

  /**
   * The session's transcript length right now, or `null` when it cannot be read. Bounded like every other host call
   * (a hung `session.context` must not hold a Unit or its concurrency slot forever), so a stall is `null` rather than
   * a hang — and the caller decides what an unmeasurable transcript means.
   */
  const transcriptLength = async (id: string): Promise<number | null> => {
    try {
      return (await host.session.context({ sessionID: id })).length
    } catch {
      return null
    }
  }

  /**
   * A continuation's turn start, with ONE deadline shared by the attempt and its retry: a retry does not buy a second
   * window, so a hung host fails the turn in about {@link DRAIN_MS} rather than twice that. The deadline is a real
   * cancellation point — a late read is ignored, not awaited.
   */
  const measureTurnStart = async (id: string): Promise<number | null> => {
    const deadline = Date.now() + DRAIN_MS
    for (let attempt = 0; attempt < 2; attempt++) {
      const remaining = deadline - Date.now()
      if (remaining <= 0) return null
      const read = transcriptLength(id)
      const won = await Promise.race([
        read.then((length) => ({ length })),
        Bun.sleep(remaining).then(() => ({ timeout: true as const })),
      ])
      if ("length" in won && won.length !== null) return won.length
      // A fast failure (a rejected read) is worth one immediate retry — a transient host hiccup. A stall already spent
      // the shared budget, so there is nothing left to retry with.
      if ("timeout" in won) return null
      if (attempt === 1) return null
    }
    return null
  }

  /**
   * Where this turn starts in the session's transcript. A session this Unit created is empty, so this is 0 and costs
   * nothing — the "a Workflow that never asks pays nothing" promise stays true. A continuation's session already holds
   * earlier turns, so its length is read ONCE here, before the first prompt.
   *
   * Measured here (not when a receipt is read) because a receipt is a lazy getter: by the time the author reads it,
   * the next turn may already have added messages.
   */
  let turnStart: number | null = spec.continueSessionID ? null : 0
  /** The transcript length after the last thing this turn wrote, taken from the read the answer needs anyway. */
  let turnEnd: number | null = null
  if (turnStart === null) {
    // A continuation MUST know where its turn starts: without it, "read the transcript" means the whole conversation,
    // and a turn that produced no text would be answered with the PREVIOUS turn's text as a success. One retry for a
    // transient host hiccup, then the turn fails rather than guessing.
    turnStart = await measureTurnStart(sessionID)
    // Nothing has run yet, so there is no usage to report — the turn failed before its first prompt.
    if (turnStart === null)
      return fail(
        "could not read the transcript of the session this turn continues, so the turn could not be scoped to its own messages",
      )
  }
  /**
   * Where the NEXT prompt will land: the length of the transcript after the last read. Nothing but this Unit writes to
   * the session between prompts, so the previous read's length is exactly where the next prompt starts — no extra read.
   */
  let promptStart: number | null = turnStart

  /** Record the measured slice once the turn is over. A receipt reads this, never a boundary re-derived later. */
  const captureSlice = (): void => {
    trace.slice = turnStart === null || turnEnd === null ? null : { start: turnStart, end: turnEnd }
  }

  const readUsage = async (): Promise<Usage> => {
    try {
      const current = await Promise.race([
        Promise.resolve(host.session.get({ sessionID: sessionID! })),
        Bun.sleep(DRAIN_MS).then(() => {
          throw new Error("session.get timed out")
        }),
      ])
      model = current.model ?? model
      const total = await usageFromSessionTree(host, sessionID!, usageFromSession(current), current.location?.directory)
      return addUsage(baseline ? subtractUsage(total, baseline) : total, extra)
    } catch {
      // A `session.get` that fails or times out loses the session-reported part of this turn. Report what the engine
      // counted itself (`extra`) rather than the session's lifetime totals: an undercount is honest, and a
      // continuation billed for the whole conversation would be wrong by design.
      return extra
    }
  }

  const interruptedMessage = (outcome: Exclude<Settle, "settled">): string => {
    if (typeof outcome === "object") return outcome.error
    if (outcome === "stopped") return "unit stopped before completion"
    if (outcome === "steps") return `unit exceeded its step limit (${binding.maxSteps} model requests) and was stopped`
    if (outcome === "timeout")
      return `unit exceeded its ${spec.timeoutMs}ms timeout and was cancelled — raise or remove the deadline with meta.unitTimeout or agent({ timeoutMs })`
    return "unit aborted before completion"
  }

  // Cross-Run limits: wait for a slot now that the provider is known. The session exists but is idle.
  let releaseSlot: () => void = () => {}
  if (spec.slot) {
    try {
      releaseSlot = await spec.slot(model?.providerID, guard)
    } catch {
      await halt(sessionID)
      binding.settled = true
      unbind()
      return fail(interruptedMessage(reason()), reason() === "stopped" || reason() === "aborted", await readUsage())
    }
  }
  const releaseOnce = trace.release
  trace.release = () => {
    releaseSlot()
    releaseOnce?.()
  }

  try {
    const retries = spec.schema ? Math.max(0, spec.retries ?? DEFAULT_RETRIES) : 0
    // The helper-session convention rides on every prompt (see helper-marker.ts): this is the only place the
    // Unit's own session id and the Run's id are known together.
    let text = `${spec.prompt}\n\n${helperPromptDirective(spec.runId, sessionID)}`
    let lastText: string | undefined
    let lastError: string | undefined

    const overBudget = async (): Promise<Usage | null> => {
      if (!spec.mayContinue) return null
      const usage = await readUsage()
      return spec.mayContinue(usage.tokens.output) ? null : usage
    }

    for (let turn = 0; turn <= retries; turn++) {
      if (turn > 0) {
        const spent = await overBudget()
        if (spent)
          return fail(
            `budget exhausted before repair turn ${turn}: ${lastError ?? "workflow_result was not called"}`,
            false,
            spent,
          )
      }
      binding.turnActive = true
      const admitted = await admit(sessionID, text)
      if (admitted !== "settled") {
        return fail(interruptedMessage(admitted), admitted === "stopped" || admitted === "aborted", await readUsage())
      }
      // Another directory is its own OpenCode location, booted by this first prompt (with its plugins). Without
      // this plugin there, typed results and the Unit policy would silently not apply: stop early instead.
      if (turn === 0 && binding.restarts === 0 && spec.unitLocation && spec.checkLocation) {
        const refused = await spec.checkLocation(spec.unitLocation)
        if (refused) {
          await halt(sessionID)
          return fail(refused, false, await readUsage())
        }
      }
      const outcome = await settle(sessionID)
      binding.turnActive = false
      if (outcome === "settled" && binding.restart && binding.restarts >= MAX_RESTARTS) {
        // Never read an interrupted turn as a finished one.
        binding.restart = false
        return fail(`the Unit was restarted more than ${MAX_RESTARTS} times`, true, await readUsage())
      }
      if (outcome === "settled" && binding.restart) {
        binding.restart = false
        binding.result = undefined
        binding.lastError = undefined
        binding.restarts += 1
        // The restart text is built from the raw prompt, so the directive goes here too.
        text = `${RESTART_TURN_PREFIX}${spec.prompt}\n\n${helperPromptDirective(spec.runId, sessionID)}`
        turn -= 1
        continue
      }
      if (outcome !== "settled") {
        return fail(interruptedMessage(outcome), outcome === "stopped" || outcome === "aborted", await readUsage())
      }

      let final: ReturnType<typeof finalAssistant>
      try {
        // ONLY this prompt's messages. A continuation's session also holds every earlier turn, and `finalAssistant`
        // answers with the last assistant text it finds — so reading the whole transcript would return the PREVIOUS
        // turn's answer (a false success when this turn produced nothing, and a swallowed provider error).
        const messages = await host.session.context({ sessionID })
        // Where THIS prompt landed: everything the transcript held before this prompt was sent. A repair turn is a
        // separate prompt inside the same Unit, so the answer is read from this prompt's own messages — "the last user
        // message" would move with a repair and could drift if the host added a user message of its own.
        const from = promptStart
        promptStart = messages.length
        turnEnd = messages.length
        final = finalAssistant(from === null ? messages : messages.slice(from))
      } catch (error) {
        return fail(`could not read the Unit transcript: ${stringifyError(error)}`, false, await readUsage())
      }
      model = final.model ?? model
      lastText = final.text ?? lastText
      // This prompt's messages are now in the transcript; the slice must reach them.
      captureSlice()
      // Stopped while the turn was being read: the stop wins over the answer.
      if (guard.aborted)
        return fail(interruptedMessage(reason()), reason() === "stopped" || reason() === "aborted", await readUsage())

      if (!spec.schema) {
        if (final.text !== undefined) {
          attempts.push({ turn, path: "text", ok: true })
          return {
            ok: true,
            value: final.text,
            sessionID,
            usage: await readUsage(),
            model,
            path: "text",
            attempts,
            slice: trace.slice,
          }
        }
        if (binding.result) {
          attempts.push({ turn, path: "tool", ok: true })
          return {
            ok: true,
            value: binding.result.value,
            sessionID,
            usage: await readUsage(),
            model,
            path: "tool",
            attempts,
            slice: trace.slice,
          }
        }
        attempts.push({ turn, path: "text", ok: false, error: final.error ?? "no assistant text" })
        return fail(final.error ?? "the Unit produced no assistant text", false, await readUsage())
      }

      // Typed Unit: the tool result first.
      if (binding.result) {
        attempts.push({ turn, path: "tool", ok: true })
        return {
          ok: true,
          value: binding.result.value,
          sessionID,
          usage: await readUsage(),
          model,
          path: "tool",
          attempts,
          slice: trace.slice,
        }
      }
      attempts.push({ turn, path: "tool", ok: false, error: binding.lastError ?? "workflow_result was not called" })

      // Then JSON in the reply text (a model that ignores the tool but answers correctly).
      if (final.text !== undefined) {
        const parsed = parseJsonFromText(final.text)
        if (parsed.ok) {
          const valid = spec.schema.safeParse(parsed.value)
          if (valid.success) {
            attempts.push({ turn, path: "text-json", ok: true })
            return {
              ok: true,
              value: valid.data,
              sessionID,
              usage: await readUsage(),
              model,
              path: "text-json",
              attempts,
              slice: trace.slice,
            }
          }
          lastError = formatIssues(valid.error)
          attempts.push({ turn, path: "text-json", ok: false, error: lastError })
        }
      }
      lastError = binding.lastError ?? lastError
      if (final.error && final.text === undefined && binding.toolCalls === 0) {
        // The provider failed the turn outright (no text, no tool call): repairing would re-hit the same failure.
        return fail(final.error, false, await readUsage())
      }
      if (turn < retries) {
        binding.repairing = true
        spec.onRepairing?.()
        text = repairText(binding, lastError)
      }
    }

    // Last resort: extract JSON from the final reply with a plain generation call.
    const spentBeforeExtract = lastText && host.generateText && model ? await overBudget() : null
    if (spentBeforeExtract) {
      return fail(
        `budget exhausted before extraction: ${lastError ?? "workflow_result was never called"}`,
        false,
        spentBeforeExtract,
      )
    }
    if (lastText && host.generateText && model) {
      try {
        const prompt =
          "Extract the answer below into ONE JSON value that matches this JSON Schema. Output only the JSON.\n" +
          `Schema: ${JSON.stringify(jsonSchema)}\n\nAnswer:\n${lastText}`
        const extracting = await Promise.race([
          Promise.resolve(host.generateText({ model, prompt })).then((value) => ({ value })),
          aborted.then((why) => ({ why })),
        ])
        if ("why" in extracting)
          return fail(
            interruptedMessage(extracting.why),
            extracting.why === "stopped" || extracting.why === "aborted",
            await readUsage(),
          )
        const generated = extracting.value
        // The host reports no usage for this call; count an estimate so budgets and totals are not blind to it.
        extra = addUsage(extra, {
          ...emptyUsage(),
          tokens: { ...emptyUsage().tokens, input: estimateTokens(prompt), output: estimateTokens(generated.text) },
        })
        const parsed = parseJsonFromText(generated.text)
        const valid = parsed.ok ? spec.schema!.safeParse(parsed.value) : undefined
        if (valid?.success) {
          attempts.push({
            turn: attempts.length,
            path: "extract",
            ok: true,
            note: "usage estimated (the host reports none for extraction)",
          })
          return {
            ok: true,
            value: valid.data,
            sessionID,
            usage: await readUsage(),
            model,
            path: "extract",
            attempts,
            slice: trace.slice,
          }
        }
        attempts.push({
          turn: attempts.length,
          path: "extract",
          ok: false,
          error: valid && !valid.success ? formatIssues(valid.error) : parsed.ok ? "invalid" : parsed.error,
        })
      } catch (error) {
        attempts.push({ turn: attempts.length, path: "extract", ok: false, error: stringifyError(error) })
      }
    }
    return fail(
      `structured output failed after ${retries} repair turn(s): ${lastError ?? "workflow_result was never called"}`,
      false,
      await readUsage(),
    )
  } finally {
    releaseSlot()
    binding.settled = true
    unbind()
  }
}

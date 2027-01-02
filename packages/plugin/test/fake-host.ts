/**
 * A deterministic in-memory OpenCode for engine tests: the V2 session API (`create`, `prompt`, `wait`, `context`,
 * `interrupt`, `get`, `children`) with scripted model behaviour and a record of every call.
 *
 * A scripted reply can do what a real model does in a Unit session: answer in text, call `workflow_result`
 * (routed through the real {@link UnitIndex}, exactly as the tool's `execute` does), fail, or hang until
 * interrupted. Replies are consumed per prompt, so a test can script a bad first answer and a good repair.
 */
import { helperPromptDirective } from "../src/helper-marker"
import type { EngineHost, HostCreateInput, HostMessage, HostSessionInfo } from "../src/host"
import type { UnitIndex } from "../src/units"

/** One tool call a scripted reply records in its assistant message (the host's own `tool` content part). */
export interface FakeToolPart {
  name: string
  input?: unknown
  content?: unknown
  /** Defaults to `"completed"`. */
  status?: string
  /** An error message, recorded as the part's `state.error`. */
  error?: string
  /**
   * Extras a real host records on the call that `host.ts` does not declare — a shell call's `metadata: { exit: 1 }`
   * is the real one, since `session.context` is a passthrough. Recorded verbatim so a test can pin what the engine
   * does with them; the cast below is the point: the narrow host slice does not name this field, and nothing in the
   * engine reads it.
   */
  metadata?: Record<string, unknown>
}

export type FakeReply =
  | { text: string }
  | { result: unknown; text?: string }
  /** Call workflow_result with each payload in order (invalid ones get the validation error back). */
  | { results: unknown[]; text?: string }
  /** An assistant turn whose tool parts are exactly these calls, as a real session would record them. */
  | { tools: FakeToolPart[]; text?: string }
  | { error: string }
  | { hang: true }
  | { none: true }
  /** Ask a question through the Unit's question tool; the answer ends up in the reply text. */
  | { question: { header: string; prompt: string; options: string[] } }

export interface FakeHostOptions {
  /** Reply per prompt; a function receives the prompt text and the session. Default echoes the prompt. */
  reply?: FakeReply | ((call: PromptCall) => FakeReply)
  /** Per-prompt queue (overrides `reply`); the last entry repeats once exhausted. */
  replies?: FakeReply[]
  delayMs?: number
  outputTokens?: number
  cost?: number
  /** Model reported as resolved on assistant messages. */
  model?: { providerID: string; id: string }
  /** Make `create` fail. */
  createError?: string
  /** Hold `create` open this long (lets a test stop the Run while the session is being created). */
  createDelayMs?: number
  /** `prompt` never resolves (a hung admission). */
  promptHang?: boolean
  /** `prompt` rejects with this message. */
  promptError?: string
  /** `wait` rejects with this message. */
  waitError?: string
  /** `context` rejects with this message (a transcript read failure). */
  contextError?: string
  /**
   * With `contextError`: fail only from the Nth `session.context` read on (1-based), so an earlier read still
   * succeeds. Lets a test break a RECEIPT's read while the Unit's own transcript read is fine.
   */
  contextErrorFrom?: number
  /**
   * With `contextError`: fail ONLY these `session.context` reads (1-based, matching {@link FakeHost.contexts}), leaving
   * every other read working. This is what a transient host hiccup looks like, and it is the only shape that can tell
   * "the boundary was not measurable" apart from "the transcript was unreadable".
   *
   * Takes precedence over {@link contextErrorFrom} when both are set (it is the more specific form); setting both on
   * one host is a mistake, not a combination.
   */
  contextErrorAt?: number[]
  /** `interrupt` never resolves (and does not stop the session). */
  interruptHang?: boolean
  /** `get` never resolves (a hung parent-session read). */
  getHang?: boolean
  /** Worktree support: `changed` decides whether a Unit's worktree is kept; `active: false` = plugin not loaded there. */
  worktree?: { changed?: boolean; active?: boolean }
  /** Steps (model requests) each prompt takes — drives the step guard via the index. */
  stepsPerPrompt?: number
  /**
   * Sessions that already exist before the Run — a previous Run's Unit session, whose evidence a replayed Unit's
   * receipt should still be able to read (or fail to, when it is absent). `parentID` puts one under a Unit's session,
   * as a subagent a Unit spawned reports itself, so its tokens count toward that Unit.
   */
  seedSessions?: Array<{ id: string; messages?: HostMessage[]; parentID?: string }>
  /** Children listing: reject `children` with this message (a host that cannot answer the question). */
  childrenError?: string
  /** Extraction reply for `generateText`; absent ⇒ no extraction support. */
  generate?: (prompt: string) => string | Promise<string>
}

export interface PromptCall {
  sessionID: string
  /** What the host was sent: the authoring text with the engine's helper-session directive appended. */
  text: string
  /** The authoring text — what a scripted reply reads to answer the prompt the workflow wrote. */
  prompt: string
  turn: number
}

interface FakeSession {
  info: HostSessionInfo
  create: HostCreateInput
  messages: HostMessage[]
  running: Promise<void> | null
  interrupt: (() => void) | null
  turns: number
}

export interface FakeHost extends EngineHost {
  worktreeLog: string[]
  creates: HostCreateInput[]
  prompts: PromptCall[]
  interrupts: string[]
  generates: string[]
  /** Session ids read through `session.context`, in order. */
  contexts: string[]
  /** Parent ids asked of `session.children`, in order — one per page actually requested. */
  childListings: string[]
  sessions: Map<string, FakeSession>
  /**
   * Register a child session under `parentID` mid-turn, as a subagent a Unit's model spawns appears: the session
   * exists with these assistant messages, and `session.children` reports it from then on. Returns its id.
   * `running: true` keeps it unfinished (no outcome, a pending run), which the real host still lists.
   */
  spawnChild(parentID: string, messages: HostMessage[], id?: string, options?: { running?: boolean }): string
  meter: { active: number; peak: number }
}

export function createFakeHost(index: UnitIndex, options: FakeHostOptions = {}): FakeHost {
  const creates: HostCreateInput[] = []
  const prompts: PromptCall[] = []
  const interrupts: string[] = []
  const generates: string[] = []
  const contexts: string[] = []
  const childListings: string[] = []
  const sessions = new Map<string, FakeSession>()
  const meter = { active: 0, peak: 0 }
  let counter = 0
  let promptIndex = 0
  const model = options.model ?? { providerID: "fake", id: "model-1" }

  // A previous Run's Unit session: present but never created by this Run, so a replayed Unit's receipt can read its
  // evidence. Nothing reads `create` for it (this Run never created it), so a synthetic one keeps the shape honest.
  for (const seeded of options.seedSessions ?? []) {
    sessions.set(seeded.id, {
      info: {
        id: seeded.id,
        location: { directory: "/fake" },
        ...(seeded.parentID ? { parentID: seeded.parentID } : {}),
      },
      create: {
        title: seeded.id,
        metadata: {},
        permissions: [],
        ...(seeded.parentID ? { parentID: seeded.parentID } : {}),
      },
      messages: seeded.messages ?? [],
      running: null,
      interrupt: null,
      turns: 0,
    })
  }

  const pick = (call: PromptCall): FakeReply => {
    if (options.replies && options.replies.length > 0) {
      return options.replies[Math.min(promptIndex - 1, options.replies.length - 1)]!
    }
    if (typeof options.reply === "function") return options.reply(call)
    return options.reply ?? { text: call.prompt }
  }

  const assistant = (content: HostMessage["content"], extra: Partial<HostMessage> = {}): HostMessage => ({
    type: "assistant",
    content,
    model,
    tokens: { input: 10, output: options.outputTokens ?? 0 },
    cost: options.cost ?? 0,
    finish: "stop",
    ...extra,
  })

  /** What one session's own assistant messages add up to — the figures `session.get` and a listing report. */
  const totalsOf = (session: FakeSession): { cost: number; tokens: { input: number; output: number } } => {
    const assistants = session.messages.filter((message) => message.type === "assistant")
    return {
      cost: assistants.reduce((sum, message) => sum + (message.cost ?? 0), 0),
      tokens: {
        input: assistants.reduce((sum, message) => sum + (message.tokens?.input ?? 0), 0),
        output: assistants.reduce((sum, message) => sum + (message.tokens?.output ?? 0), 0),
      },
    }
  }

  const run = async (session: FakeSession, call: PromptCall, reply: FakeReply): Promise<void> => {
    const id = session.info.id
    const binding = () => index.get(id)
    for (let step = 0; step < (options.stepsPerPrompt ?? 1); step++) {
      const b = binding()
      if (b) {
        b.steps += 1
        if (b.steps > b.maxSteps) b.onStepLimit()
      }
    }
    if (options.delayMs) await new Promise((resolve) => setTimeout(resolve, options.delayMs))
    if ("hang" in reply) {
      await new Promise<void>((resolve) => {
        session.interrupt = resolve
      })
      session.messages.push(assistant([], { finish: "error", error: { type: "aborted", message: "Step interrupted" } }))
      session.info.outcome = "interrupted"
      return
    }
    if ("error" in reply) {
      session.messages.push(assistant([], { finish: "error", error: { type: "provider", message: reply.error } }))
      session.info.outcome = "failed"
      return
    }
    if ("none" in reply) {
      session.messages.push(assistant([{ type: "reasoning" }]))
      session.info.outcome = "succeeded"
      return
    }
    if ("question" in reply) {
      const b = binding()
      const answer = b
        ? await b.ask(
            [
              {
                header: reply.question.header,
                prompt: reply.question.prompt,
                options: reply.question.options.map((label) => ({ label, description: label })),
                multiple: false,
                custom: true,
              },
            ],
            new AbortController().signal,
          )
        : null
      session.messages.push(
        assistant([{ type: "text", text: answer ? `ANSWER: ${answer.answers[0]?.[0]}` : "ANSWER: none" }]),
      )
      session.info.outcome = "succeeded"
      return
    }
    if ("tools" in reply) {
      const content: NonNullable<HostMessage["content"]> = reply.tools.map((tool) => ({
        type: "tool",
        name: tool.name,
        state: {
          status: tool.status ?? "completed",
          input: tool.input,
          content: tool.content,
          ...(tool.error ? { error: { message: tool.error } } : {}),
          ...(tool.metadata ? { metadata: tool.metadata } : {}),
        } as NonNullable<HostMessage["content"]>[number]["state"],
      }))
      if (reply.text) content.push({ type: "text", text: reply.text })
      session.messages.push(assistant(content))
      session.info.outcome = "succeeded"
      return
    }
    if ("result" in reply || "results" in reply) {
      const payloads = "results" in reply ? reply.results : [reply.result]
      const content: NonNullable<HostMessage["content"]> = []
      for (const payload of payloads) {
        const outcome = index.submit(id, payload)
        content.push({ type: "tool", name: "workflow_result", state: { status: outcome.ok ? "completed" : "error" } })
      }
      if (reply.text) content.push({ type: "text", text: reply.text })
      session.messages.push(assistant(content))
      session.info.outcome = "succeeded"
      return
    }
    session.messages.push(assistant([{ type: "text", text: reply.text }]))
    session.info.outcome = "succeeded"
  }

  const worktreeLog: string[] = []
  const spawnChild = (
    parentID: string,
    messages: HostMessage[],
    id?: string,
    childOptions: { running?: boolean } = {},
  ): string => {
    counter += 1
    const childID = id ?? `ses_child_${counter}`
    const running = childOptions.running === true
    sessions.set(childID, {
      info: {
        id: childID,
        parentID,
        location: { directory: "/fake" },
        ...(running ? {} : { outcome: "succeeded" as const }),
      },
      create: { title: childID, metadata: {}, permissions: [], parentID },
      messages: messages.map((message) => structuredClone(message)),
      // A running child holds a pending run, exactly like an admitted but unfinished session.
      running: running ? Promise.resolve() : null,
      interrupt: null,
      turns: 0,
    })
    return childID
  }
  const host: FakeHost = {
    worktreeLog,
    spawnChild,
    ...(options.worktree
      ? {
          worktree: {
            async create(name: string) {
              worktreeLog.push(`create ${name}`)
              return { directory: `/wt/${name}`, branch: `wt-${name}`, base: "abc" }
            },
            async changed(directory: string) {
              worktreeLog.push(`changed ${directory}`)
              return options.worktree!.changed ?? false
            },
            async remove(directory: string) {
              worktreeLog.push(`remove ${directory}`)
            },
            async pluginActive() {
              return options.worktree!.active ?? true
            },
          },
        }
      : {}),
    creates,
    prompts,
    interrupts,
    generates,
    contexts,
    childListings,
    sessions,
    meter,
    session: {
      async create(input) {
        creates.push(structuredClone(input))
        if (options.createDelayMs) await new Promise((resolve) => setTimeout(resolve, options.createDelayMs))
        if (options.createError) throw new Error(options.createError)
        counter += 1
        const id = `ses_fake_${counter}`
        const info: HostSessionInfo = {
          id,
          metadata: input.metadata,
          location: input.location ?? { directory: "/fake" },
          ...(input.model ? { model: input.model } : {}),
        }
        sessions.set(id, { info, create: input, messages: [], running: null, interrupt: null, turns: 0 })
        return { ...info }
      },
      async prompt(input) {
        const session = sessions.get(input.sessionID)
        if (!session) throw new Error(`unknown session ${input.sessionID}`)
        if (options.promptHang) return new Promise(() => {})
        if (options.promptError) throw new Error(options.promptError)
        promptIndex += 1
        // The engine appends the helper-session directive (src/helper-marker.ts) to every Unit prompt: `text`
        // is what was sent, `prompt` strips it and its blank-line separator back off (the Run's binding carries
        // the runId) so replies read the text the workflow wrote.
        const runId = index.get(input.sessionID)?.runId
        const directive = runId ? `\n\n${helperPromptDirective(runId, input.sessionID)}` : null
        const call: PromptCall = {
          sessionID: input.sessionID,
          text: input.text,
          prompt:
            directive && input.text.endsWith(directive)
              ? input.text.slice(0, input.text.length - directive.length)
              : input.text,
          turn: session.turns++,
        }
        prompts.push(call)
        session.messages.push({ type: "user", content: [{ type: "text", text: input.text }] })
        const reply = pick(call)
        meter.active += 1
        meter.peak = Math.max(meter.peak, meter.active)
        session.running = run(session, call, reply).finally(() => {
          meter.active -= 1
          session.running = null
        })
        return { id: `msg_${promptIndex}` }
      },
      async wait(input) {
        if (options.waitError) throw new Error(options.waitError)
        const session = sessions.get(input.sessionID)
        await session?.running
      },
      async context(input) {
        contexts.push(input.sessionID)
        if (
          options.contextError &&
          (options.contextErrorAt
            ? options.contextErrorAt.includes(contexts.length)
            : options.contextErrorFrom === undefined || contexts.length >= options.contextErrorFrom)
        )
          throw new Error(options.contextError)
        const session = sessions.get(input.sessionID)
        if (!session) throw new Error(`Session not found: ${input.sessionID}`)
        return structuredClone(session.messages)
      },
      async interrupt(input) {
        interrupts.push(input.sessionID)
        if (options.interruptHang) return new Promise(() => {})
        const session = sessions.get(input.sessionID)
        session?.interrupt?.()
        return { interrupted: true }
      },
      async get(input) {
        if (options.getHang) return new Promise(() => {})
        const session = sessions.get(input.sessionID)
        if (!session) throw new Error(`Session not found: ${input.sessionID}`)
        return { ...session.info, model, ...totalsOf(session) }
      },
      async children(input) {
        if (options.childrenError) throw new Error(options.childrenError)
        childListings.push(input.parentID)
        // Direct children only, the way OpenCode's `session.list({ parentID })` answers; the engine walks the tree.
        // The real listing has no running/busy condition, so a child still at work IS listed with its usage so far —
        // the fake must not be stricter than the host in the one dimension this walk depends on.
        const data: HostSessionInfo[] = []
        for (const session of sessions.values()) {
          if (session.create.parentID !== input.parentID) continue
          // A directory filter behaves like the host's: a child in another location is not listed.
          if (input.directory && session.info.location?.directory !== input.directory) continue
          data.push({ ...session.info, parentID: input.parentID, ...totalsOf(session) })
        }
        return { data }
      },
    },
    ...(options.generate
      ? {
          async generateText(input: { prompt: string }) {
            generates.push(input.prompt)
            return { text: await options.generate!(input.prompt) }
          },
        }
      : {}),
  }
  return host
}

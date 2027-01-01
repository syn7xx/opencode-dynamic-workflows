import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

/**
 * Live harness for OpenCode V2 (2.1.0+): a private `opencode serve` with its own database, a throwaway project
 * that loads THIS plugin, and an authenticated client. No user configuration is touched.
 *
 * Environment:
 * - `WF_LIVE_MODEL` — model for every agent (default `claude-work/claude-opus-5-5`, subscription; `openai/gpt-6-sol` also allowed).
 * - `WF_LIVE_PLUGIN` — plugin package spec (default: this package by path; set a `git+file://…#<sha>` spec to
 *   test the installed-package path).
 * - `WF_LIVE_KEEP=1` — keep the project and database after the run.
 */
import { OpenCode } from "@opencode/client"

import type { Run } from "../../src/protocol"
import { WorkflowRpc } from "../../src/service/rpc"

export const LIVE_MODEL = process.env.WF_LIVE_MODEL ?? "claude-work/claude-opus-5-5"
export const PLUGIN_PATH = path.resolve(import.meta.dir, "..", "..")

export interface LiveServer {
  /** The scratch root: project, database, cache (`XDG_CACHE_HOME`) and state. */
  root: string
  url: string
  password: string
  project: string
  client: ReturnType<typeof OpenCode.make>
  workflow: ReturnType<ReturnType<typeof OpenCode.make>["rpc"]>
  gatewayPort: number
  logs: () => string
  /** Kill the service (default SIGKILL: a crash) and start it again on the same project and database. */
  restart(signal?: NodeJS.Signals): Promise<void>
  stop(): Promise<void>
}

export interface LiveOptions {
  /** Extra plugin options. */
  pluginOptions?: Record<string, unknown>
  /** Files to write into the project, relative path → contents. */
  files?: Record<string, string>
  agents?: string[]
  /** Plugin spec to configure (default: `WF_LIVE_PLUGIN`, else this package by path). */
  plugin?: string
  /** Commit the project files (worktrees check out the committed tree, so the plugin config must be in it). */
  commit?: boolean
  /** Extra `providers` block for the isolated config — e.g. the fake provider (`test/live/fake-provider.ts`). */
  providers?: Record<string, unknown>
}

function freePort(): number {
  const server = Bun.serve({ port: 0, fetch: () => new Response("") })
  const port = server.port!
  server.stop(true)
  return port
}

/**
 * A config directory for the test server: the machine's global config (providers, models) without its plugins,
 * so a copy of this plugin installed on the machine (say from npm, with other options) never loads beside the
 * one under test.
 */
async function isolatedConfig(root: string, providers?: Record<string, unknown>): Promise<string> {
  const home = path.join(root, "config")
  const target = path.join(home, "opencode")
  await mkdir(target, { recursive: true })
  const global = path.join(
    process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), ".config"),
    "opencode",
    "opencode.json",
  )
  const config = JSON.parse(await readFile(global, "utf8").catch(() => "{}")) as Record<string, unknown>
  delete config.plugins
  if (providers) config.providers = { ...(config.providers as Record<string, unknown>), ...providers }
  await writeFile(path.join(target, "opencode.json"), JSON.stringify(config, null, 2))
  return home
}

export async function startLive(options: LiveOptions = {}): Promise<LiveServer> {
  const root = await mkdtemp(path.join(await realTmp(), "wf-live-"))
  const project = path.join(root, "project")
  await mkdir(project, { recursive: true })
  await Bun.$`git init -q`.cwd(project).quiet()
  const gatewayPort = freePort()
  const agents = Object.fromEntries(
    (options.agents ?? ["build", "general", "explore", "plan"]).map((agent) => [agent, { model: LIVE_MODEL }]),
  )
  const plugin = options.plugin ?? process.env.WF_LIVE_PLUGIN ?? PLUGIN_PATH
  await writeFile(
    path.join(project, "opencode.json"),
    JSON.stringify(
      {
        $schema: "https://opencode.ai/config.json",
        model: LIVE_MODEL,
        agents,
        plugins: [{ package: plugin, options: { gateway: { port: gatewayPort }, ...options.pluginOptions } }],
      },
      null,
      2,
    ),
  )
  for (const [file, contents] of Object.entries(options.files ?? {})) {
    await mkdir(path.dirname(path.join(project, file)), { recursive: true })
    await writeFile(path.join(project, file), contents)
  }
  const configHome = await isolatedConfig(root, options.providers)
  if (options.commit)
    await Bun.$`git add -A && git -c user.email=live@test -c user.name=live commit -qm fixture`.cwd(project).quiet()
  let output = ""
  const boot = async () => {
    const port = freePort()
    const child = Bun.spawn(["opencode", "serve", "--hostname", "127.0.0.1", "--port", String(port), "--print-logs"], {
      cwd: project,
      env: {
        ...process.env,
        OPENCODE_DB: path.join(root, "opencode.db"),
        XDG_CACHE_HOME: path.join(root, "cache"),
        XDG_CONFIG_HOME: configHome,
        XDG_STATE_HOME: path.join(root, "state"),
      },
      stdout: "pipe",
      stderr: "pipe",
    })
    bootChild = child
    const pump = async (stream: ReadableStream<Uint8Array>) => {
      const decoder = new TextDecoder()
      for await (const chunk of stream) output += decoder.decode(chunk)
    }
    const mark = output.length
    void pump(child.stdout)
    void pump(child.stderr)
    const deadline = Date.now() + 30_000
    let password = ""
    while (Date.now() < deadline) {
      const tail = output.slice(mark)
      const match = tail.match(/server password (\S+)/)
      if (match && tail.includes("server listening")) {
        password = match[1]!
        break
      }
      await Bun.sleep(100)
    }
    if (!password) {
      child.kill()
      bootChild = undefined
      throw new Error(`opencode serve did not start:\n${output.slice(-2000)}`)
    }
    const url = `http://127.0.0.1:${port}`
    const client = OpenCode.make({
      baseUrl: url,
      headers: {
        authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`,
        "x-opencode-directory": project,
      },
    })
    bootChild = undefined
    return { child, url, password, client, workflow: client.rpc(WorkflowRpc as never) }
  }
  // A killed parent leaves `opencode serve` running (it reparents, ppid = 1) — kill it on SIGINT/SIGTERM and at
  // process exit; no automatic sweep by pid: that would risk the owner's `serve --service` daemon and live runs
  // of neighbouring worktrees. Registered before the first boot; the child is tracked in `bootChild` from the
  // spawn on, so a signal inside the boot window (before `boot()` resolves) kills it too.
  let current: Awaited<ReturnType<typeof boot>> | undefined
  let bootChild: Awaited<ReturnType<typeof boot>>["child"] | undefined
  const killChild = () => {
    try {
      ;(current?.child ?? bootChild)?.kill()
    } catch {
      // already exited (e.g. `stop()` ran first)
    }
  }
  const onSignal = () => {
    killChild()
    process.exit(130)
  }
  process.on("SIGINT", onSignal)
  process.on("SIGTERM", onSignal)
  process.on("exit", killChild)
  current = await boot()
  const server: LiveServer = {
    root,
    url: current.url,
    password: current.password,
    project,
    client: current.client,
    workflow: current.workflow,
    gatewayPort,
    logs: () => output,
    async restart(kill = "SIGKILL") {
      if (current) {
        current.child.kill(kill)
        await current.child.exited
      }
      current = await boot()
      Object.assign(server, {
        url: current.url,
        password: current.password,
        client: current.client,
        workflow: current.workflow,
      })
    },
    async stop() {
      if (current) {
        current.child.kill()
        await current.child.exited
      }
      if (!process.env.WF_LIVE_KEEP) await rm(root, { recursive: true, force: true })
    },
  }
  return server
}

/** `$TMPDIR/opencode` (the approved scratch area), resolved through symlinks so paths match the host's. */
async function realTmp(): Promise<string> {
  const { realpath } = await import("node:fs/promises")
  const dir = path.join(await realpath(os.tmpdir()), "opencode")
  await mkdir(dir, { recursive: true })
  return dir
}

/**
 * Boundary for one driven session turn: with `startMode: "sync"` a driver turn includes the whole run, so the
 * boundary must sit visibly below the 300s budgets of the tests that drive — a smaller one reports "stalled"
 * on a slow but live model, and without one a provider stall hangs the whole suite until the test timeout.
 */
const TURN_MS = 240_000

/**
 * Bounded wait for a session turn: the host may not finish the wait when the model provider stalls — without
 * the boundary it hangs the suite until the test's own timeout.
 */
export async function settle(server: LiveServer, id: string, ms = TURN_MS, kind = "session turn"): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const wait = server.client.session.wait({ sessionID: id } as never)
  wait.catch(() => {}) // race loser: once stop() kills the serve the connection rejects it — keep bun quiet about the late rejection
  try {
    await Promise.race([
      wait,
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`${kind} did not settle in ${ms}ms — the model provider stalled`)),
          ms,
        )
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Warm up the serve (2.7.0 loads config plugins lazily on the first session activity, not at boot): one bounded
 * model turn, retried once, then wait for the workflow RPC to answer. Bounded throughout — a stalled provider
 * or a plugin that never loads fails the hook with the cause, not the suite timeout.
 */
export async function warmUp(server: LiveServer): Promise<void> {
  let warmed = false
  for (let attempt = 0; attempt < 2 && !warmed; attempt++) {
    const warm = await server.client.session.create({ title: "warmup", agent: "build" } as never)
    try {
      await server.client.session.prompt({ sessionID: warm.id, text: "Reply with exactly: OK" } as never)
      await settle(server, warm.id, 90_000, "warm-up turn")
      warmed = true
    } catch (error) {
      console.log(`warm-up attempt ${attempt + 1} failed: ${error}`)
    }
  }
  if (!warmed) throw new Error("the warm-up turn failed twice — the model provider is not answering")
  try {
    await until(async () => {
      try {
        await server.workflow.getRun({ runId: "00000000-0000-0000-0000-000000000000" })
        return true
      } catch (error) {
        return !String(error).includes("unavailable")
      }
    }, 30_000)
  } catch {
    throw new Error("serve did not load the plugin after a warm-up turn")
  }
}

/** Create a driver session, prompt it, wait (bounded — see `settle`), and return its transcript. */
export async function drive(
  server: LiveServer,
  text: string,
  title = "live driver",
): Promise<{ sessionID: string; messages: any[] }> {
  const [providerID, raw] = LIVE_MODEL.split("/", 2) as [string, string]
  const [id, variant] = raw.split("#", 2)
  const session = await server.client.session.create({
    title,
    agent: "build",
    model: { providerID, id, variant },
    location: { directory: server.project },
  } as never)
  await server.client.session.prompt({ sessionID: session.id, text } as never)
  await settle(server, session.id, TURN_MS, "driver turn")
  const messages = await server.client.session.context({ sessionID: session.id })
  return { sessionID: session.id, messages: messages as any[] }
}

/** The text of the last tool part with this name in a transcript. */
export function toolOutput(messages: any[], name: string): string | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    for (const part of messages[i]?.content ?? []) {
      if (part.type === "tool" && part.name === name) {
        const content = part.state?.content
        return Array.isArray(content)
          ? content.map((c: any) => c.text ?? "").join("")
          : String(content ?? part.state?.error?.message ?? "")
      }
    }
  }
  return undefined
}

/** Poll until `check` returns a value (or throw after `ms`). */
export async function until<T>(
  check: () => Promise<T | undefined | null | false> | T | undefined | null | false,
  ms = 60_000,
  every = 250,
): Promise<T> {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    const value = await check()
    if (value) return value
    await Bun.sleep(every)
  }
  throw new Error(`timed out after ${ms}ms`)
}

/** `want` for `untilRun`: the Run must have ended `succeeded`. */
export const succeeded = (run: Run): Run | undefined => (run.status === "succeeded" ? run : undefined)

/**
 * Wait for a Run to go terminal and hand it to `want`; a `want` miss throws at once with both causes (`error` —
 * why the Run itself failed or stopped, `errors` — the Units' failures), not after hammering to the budget. A
 * `getRun` throw (the plugin is not loaded yet right after `restart()`) means "not yet": poll on.
 */
export async function untilRun<T>(
  server: LiveServer,
  runId: string,
  want: (run: Run) => T | undefined | null | false,
  ms = 60_000,
): Promise<T> {
  const deadline = Date.now() + ms
  let lastError: unknown
  while (Date.now() < deadline) {
    let run: Run
    try {
      ;({ run } = await server.workflow.getRun({ runId }))
    } catch (error) {
      lastError = error
      await Bun.sleep(250)
      continue
    }
    if (run.status === "queued" || run.status === "running") {
      await Bun.sleep(250)
      continue
    }
    const value = want(run)
    // Only `undefined` means "not what we wait for": a falsy `T` (`0`, `""`, `false`) is a legitimate match.
    if (value !== undefined && value !== null && value !== false) return value
    throw new Error(`run ${runId} ended as ${run.status}: ${run.error ?? ""} ${JSON.stringify(run.errors)}`)
  }
  throw new Error(
    `timed out after ${ms}ms waiting for run ${runId}${lastError === undefined ? "" : ` — last getRun error: ${lastError}`}`,
  )
}

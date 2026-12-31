/**
 * Live check for helper-session cleanup on a real OpenCode V2 host: a Unit creates helpers per the convention
 * (a `parentID` child and a marker-named fork), a foreign session stays untouched, and the surface's cleanup —
 * the same `ui/cleanup` code the TUI and GUI buttons run — deletes Units and helpers in both retention modes:
 * `keep` never marks, `delete-on-success` marks at settle and the bulk action deletes through the same discovery.
 *
 *     bun test ./packages/plugin/test/live/cleanup.live.ts --timeout 300000
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import path from "node:path"

import { bindApi, type WorkflowApi } from "../../src/ui/api"
import {
  cleanupPending,
  cleanupRun,
  fetchHelperSessions,
  pendingVolume,
  type CleanupDeps,
  type ListSessions,
} from "../../src/ui/cleanup"
import { startLive, until, type LiveServer } from "./harness"

// Units have no native session-create/fork tools — a helper-creating Unit uses its own opencode client (the
// Recipe-Master precedent this plan came from). The workflow hands the Unit the ready fixture client and one
// deterministic shell command (with this throwaway server's URL and password); the Unit takes its session id
// and marker from the prompt directive.
const HELPERS = (client: string, url: string, password: string) =>
  `import { defineWorkflow } from "@syn7xx/opencode-dynamic-workflows/workflow"
export default defineWorkflow({
  meta: { name: "helpers", description: "a Unit creates helper sessions per the convention" },
  async run({ agent }) {
    return agent(
      "Your prompt carries a 'Helper sessions:' directive: it names your own session id and a 'wf/<runId> ' marker. " +
        "Do exactly this and nothing else:\\n" +
        "Run this one shell command exactly (quote both quoted arguments; the second keeps its trailing space):\\n" +
        'bun ${client} "<your session id from the directive>" "<the wf/... marker prefix from the directive, copied exactly>" ${url} ${password}\\n' +
        "It prints DONE. Then reply with exactly: DONE",
    )
  },
})
`

const SIMPLE = `import { defineWorkflow } from "@syn7xx/opencode-dynamic-workflows/workflow"
export default defineWorkflow({
  meta: { name: "simple", description: "one Unit, no helpers" },
  async run({ agent }) {
    return agent("Reply with exactly: DONE")
  },
})
`

describe("helper-session cleanup (live)", () => {
  let server: LiveServer
  let api: WorkflowApi
  let remove: CleanupDeps["remove"]
  let list: ListSessions
  beforeAll(async () => {
    // retention defaults to `keep`; inline runs allowed so the RPC can start sources without an approval.
    server = await startLive({ pluginOptions: { inline: "allow" } })
    api = bindApi(server.workflow, { directory: server.project }).api
    // The two surface halves, built exactly as the TUI builds them (tui/app.tsx).
    remove = async (sessionID, directory) => {
      const at = directory ? { headers: { "x-opencode-directory": encodeURIComponent(directory) } } : undefined
      await server.client.session.remove({ sessionID }, at)
    }
    list = (input) => server.client.session.list(input)
    // 2.7.0 serve loads config plugins lazily on the first session activity, not at boot: give it one warm-up
    // turn (bounded — a stalled provider must not hang the hook), then wait for the workflow RPC to appear.
    const settle = async (id: string, ms: number): Promise<void> => {
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        await Promise.race([
          server.client.session.wait({ sessionID: id } as never),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error(`warm-up turn did not settle in ${ms}ms`)), ms)
          }),
        ])
      } finally {
        clearTimeout(timer)
      }
    }
    let warmed = false
    for (let attempt = 0; attempt < 2 && !warmed; attempt++) {
      const warm = await server.client.session.create({ title: "warmup", agent: "build" } as never)
      try {
        await server.client.session.prompt({ sessionID: warm.id, text: "Reply with exactly: OK" } as never)
        await settle(warm.id, 90_000)
        warmed = true
      } catch (error) {
        console.log(`warm-up attempt ${attempt + 1} failed: ${error}`)
      }
    }
    if (!warmed) throw new Error("the warm-up turn failed twice — the model provider is not answering")
    await until(async () => {
      try {
        await api.info()
        return true
      } catch {
        return false
      }
    }, 30_000)
  })
  afterAll(async () => {
    await server?.stop()
  })

  test("keep: nothing is marked or deleted on its own; the manual button deletes Units and helpers, foreign sessions stay", async () => {
    const foreign = await server.client.session.create({ title: "user's own session", agent: "build" } as never)
    const started = await api.startRun({
      source: HELPERS(path.resolve(import.meta.dir, "helper-client.ts"), server.url, server.password),
    })
    const run = await until(async () => {
      const { run: current } = await api.getRun({ runId: started.runId })
      if (current.status === "failed") throw new Error(`Run failed: ${current.error}`)
      return current.status === "succeeded" ? current : undefined
    }, 240_000)
    const unitID = run.units.map((unit) => unit.sessionID).find((id): id is string => !!id)!
    expect(unitID).toBeString()
    // keep: the finished Run is NOT marked for cleanup — nothing is deleted on its own.
    expect(run.cleanup).toBe("none")

    // Both helpers appear per the convention: a parentID child of the Unit and a marker-named fork.
    const helpers = await until(async () => {
      const marked = (await list({ directory: server.project })).data.filter((session) =>
        session.title?.startsWith(`wf/${run.runId} `),
      )
      const children = (await list({ parentID: unitID, directory: server.project })).data
      return marked.length > 0 && children.length > 0 ? { marked, children } : undefined
    }, 60_000)
    const fork = helpers.marked[0]!
    const child = helpers.children[0]!

    // The confirm's volume: Units first, the fork as a target, the child only as a cascade count.
    const discovery = await fetchHelperSessions(run, list)
    expect(discovery.targets).toEqual([unitID, fork.id])
    expect(discovery.cascadeCount).toBe(1)

    const outcome = await cleanupRun(run, { api, remove, list }, discovery)
    expect(outcome.failures).toEqual([])
    expect(outcome.deleted).toBe(2)
    expect(outcome.pending).toBe(0)

    const left = (await list({ directory: server.project })).data.map((session) => session.id)
    expect(left).not.toContain(unitID)
    expect(left).not.toContain(fork.id)
    expect(left).not.toContain(child.id)
    expect(left).toContain(foreign.id)

    // Every Unit session deleted → the Run's retention bookkeeping closes.
    const settled = await api.getRun({ runId: run.runId })
    expect(settled.run.cleanup).toBe("done")

    // A repeat press is idempotent: already-gone counts as deleted, nothing new is touched.
    const repeat = await fetchHelperSessions(settled.run, list)
    const again = await cleanupRun(settled.run, { api, remove, list }, repeat)
    expect(again.failures).toEqual([])
    expect(again.deleted).toBe(1)
  }, 300_000)

  test("delete-on-success: the finished Run is marked at settle; the bulk action deletes through the same discovery", async () => {
    await api.saveSettings({
      file: path.join(server.project, "opencode.json"),
      patch: { retention: "delete-on-success" },
    })
    const started = await api.startRun({ source: SIMPLE })
    const run = await until(async () => {
      const { run: current } = await api.getRun({ runId: started.runId })
      if (current.status === "failed") throw new Error(`Run failed: ${current.error}`)
      return current.status === "succeeded" ? current : undefined
    }, 240_000)
    // Marked, not deleted: deletion waits for a surface action.
    expect(run.cleanup).toBe("pending")

    const { runs } = await api.listRuns({})
    const entries = runs.filter((entry) => entry.runId === run.runId)
    const volume = await pendingVolume(entries, { api, list })
    expect(volume.runs).toBe(1)
    expect(volume.units).toBe(1)
    expect(volume.marked).toBe(0)
    expect(volume.cascade).toBe(0)

    const outcomes = await cleanupPending(entries, { api, remove, list }, volume.discoveries)
    expect(outcomes).toHaveLength(1)
    expect(outcomes[0]!.failures).toEqual([])
    expect(outcomes[0]!.deleted).toBe(1)

    const unitID = run.units[0]!.sessionID!
    const left = (await list({ directory: server.project })).data.map((session) => session.id)
    expect(left).not.toContain(unitID)
    const settled = await api.getRun({ runId: run.runId })
    expect(settled.run.cleanup).toBe("done")
  }, 300_000)
})

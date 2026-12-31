import { describe, expect, test } from "bun:test"

import { cleanupPending as cleanupPendingFlow, deleteUnits, removeSession } from "../../src/gui-ps/flows"
import type { ServerLike } from "../../src/gui-ps/host"
import { WorkflowController } from "../../src/gui-ps/model"
import type { PluginContext } from "../../src/gui-ps/types"
import { entry, run, unit } from "../tui/fixtures"

/**
 * The gui-ps cleanup flows against a fake host: `removeSession` must judge the `DELETE` response honestly
 * (204 resolves, a 404 is "already gone" and resolves, other failures throw the response's message)
 * and the controller's cleanup must delete each session at its own location (the Unit's for worktree
 * Units, the Run's otherwise), reporting failures instead of swallowing them.
 * Red test for the plan stage "удаление юнит-сессий: честный результат".
 */

/** The `Run.location` under test — differs from the window's routed session directory on purpose. */
const RUN_LOCATION = "/tmp/run-location"
const WINDOW_DIRECTORY = "/window/routed"

type ServerReply = { ok: boolean; status: number; text?: string; error?: string; json?: unknown }
type RecordedRequest = { method: string; path: string; directory?: string }

/** A fake `PluginContext`: only the services the cleanup flows call. */
function fakeCtx(respond: (req: { method: string; path: string }) => ServerReply) {
  const requests: RecordedRequest[] = []
  const toasts: Array<{ title: string; description?: string; variant?: string }> = []
  const confirms: Array<{ title: string; body: string }> = []
  const ctx = {
    GetService(name: string): unknown {
      switch (name) {
        case "Server":
          return {
            RequestAsync: async (method: string, path: string, _body: unknown, options?: { directory?: string }) => {
              requests.push({ method, path, directory: options?.directory })
              return { text: "", ...respond({ method, path }) }
            },
          }
        case "Sessions":
          return { Routed: () => ({ directory: WINDOW_DIRECTORY }) }
        case "Toast":
          return { Show: (toast: { title: string; description?: string; variant?: string }) => toasts.push(toast) }
        case "Dialog":
          return {
            ConfirmAsync: async (call: { title: string; body: string }) => (confirms.push(call), true),
          }
        case "I18n":
          return {
            T: (key: string, args?: Record<string, string | number>) => (args ? `${key} ${JSON.stringify(args)}` : key),
          }
        default:
          throw new Error(`unexpected service: ${name}`)
      }
    },
  }
  return { ctx: ctx as unknown as PluginContext, requests, toasts, confirms }
}

/** The surfaces' `list`: no sessions anywhere. */
const emptyList = async () => ({ data: [] })

/** A fake workflow RPC server holding full Runs at `directory` (the same accounting `service.cleanupRun` does). */
function fakeServer(directory: string, runs: ReturnType<typeof run>[]) {
  const calls: Array<{ method: string; input: unknown; directory?: string }> = []
  const server = {
    RpcAsync: async (_rpcId: string, method: string, input?: unknown, options?: { directory?: string }) => {
      calls.push({ method, input, directory: options?.directory })
      const output = (() => {
        switch (method) {
          case "info":
            return { location: directory, gateway: { web: false } }
          case "eventsSince":
            return { latest: 1, events: [], complete: true }
          case "listRuns":
            return { runs: runs.map((r) => entry(r, false)) }
          case "getRun": {
            const runId = (input as { runId: string }).runId
            return { run: runs.find((r) => r.runId === runId)!, live: false }
          }
          case "cleanupRun": {
            const { runId, deleted = [] } = input as { runId: string; deleted?: string[] }
            const target = runs.find((r) => r.runId === runId)!
            const left = new Set(target.units.map((u) => u.sessionID).filter((id): id is string => !!id))
            for (const id of deleted) left.delete(id)
            return { deleted: deleted.length, pending: left.size }
          }
          case "listWorkflows":
            return { workflows: [] }
          default:
            return {}
        }
      })()
      return { ok: true, status: 200, json: { output }, text: "" }
    },
    OnEvent: () => ({ Connect: () => ({ Disconnect() {} }) }),
  } as unknown as ServerLike
  return { server, calls }
}

/** A started controller over `fakeServer`, with the VM's `task` library stubbed. The stub is shared across test
 * files via `globalThis`. `delay(seconds, callback)` fires the callback on a macrotask: awaited sleeps resolve,
 * and the controller's self-rescheduling beat/move loops keep running without starving the event loop. */
async function startedController(runs: ReturnType<typeof run>[]) {
  ;(globalThis as unknown as Record<string, unknown>).task ??= {
    delay: (_seconds: number, callback: () => void) => {
      setTimeout(callback, 0)
      return 0
    },
    signal: { addEventListener: () => {} },
  }
  const { server, calls } = fakeServer(RUN_LOCATION, runs)
  const controller = new WorkflowController({ server, directory: RUN_LOCATION, pluginId: "test", onChange: () => {} })
  controller.start()
  for (let i = 0; i < 200 && !controller.state.ready; i += 1) await Bun.sleep(1)
  expect(controller.state.ready).toBe(true)
  return { controller, calls }
}

/** A finished Run marked for cleanup, with one healthy Unit session and one that refuses to delete. */
function pendingRun() {
  return run({
    runId: "run-del",
    status: "succeeded",
    cleanup: "pending",
    location: RUN_LOCATION,
    units: [
      unit({ runId: "run-del", sessionID: "s1", location: RUN_LOCATION }),
      unit({ runId: "run-del", unitId: "u2", sessionID: "locked", location: RUN_LOCATION }),
    ],
  })
}

describe("removeSession", () => {
  test("(a) a 204 resolves, at the directory it was given", async () => {
    const { ctx, requests } = fakeCtx(() => ({ ok: true, status: 204 }))
    await expect(removeSession(ctx, "ses_u1", RUN_LOCATION)).resolves.toBeUndefined()
    expect(requests).toEqual([{ method: "DELETE", path: "/api/session/ses_u1", directory: RUN_LOCATION }])
  })

  test("without a directory it falls back to the routed session's", async () => {
    const { ctx, requests } = fakeCtx(() => ({ ok: true, status: 204 }))
    await removeSession(ctx, "ses_u1")
    expect(requests[0]?.directory).toBe(WINDOW_DIRECTORY)
  })

  test("(b) a 404 is already gone: it resolves even when the client named no session in the body", async () => {
    // The desktop client's fallback shape for an empty body: the bare status line in `error`.
    const { ctx } = fakeCtx(() => ({ ok: false, status: 404, error: "HTTP 404" }))
    await expect(removeSession(ctx, "s", RUN_LOCATION)).resolves.toBeUndefined()
    const withText = fakeCtx(() => ({ ok: false, status: 404, text: "Session NotFound" }))
    await expect(removeSession(withText.ctx, "s", RUN_LOCATION)).resolves.toBeUndefined()
  })

  test("(c) a 400/401/500 throws the response's message, not a silent success", async () => {
    for (const status of [400, 401, 500]) {
      const { ctx } = fakeCtx(() => ({ ok: false, status, error: `session is busy (${status})` }))
      await expect(removeSession(ctx, "s", RUN_LOCATION)).rejects.toThrow(`session is busy (${status})`)
    }
  })

  test("a failure without text or error names the HTTP status", async () => {
    const { ctx } = fakeCtx(() => ({ ok: false, status: 409 }))
    await expect(removeSession(ctx, "s", RUN_LOCATION)).rejects.toThrow("HTTP 409")
  })
})

describe("cleanup through the controller", () => {
  test("cleanupRun records nothing on a failure, reports it, and deletes at the Run's location", async () => {
    const target = pendingRun()
    const { controller, calls } = await startedController([target])
    const { ctx, requests } = fakeCtx(({ path }) =>
      path.endsWith("/locked") ? { ok: false, status: 500, error: "session is busy" } : { ok: true, status: 204 },
    )
    const outcome = await controller.cleanupRun(target, {
      remove: (id, directory) => removeSession(ctx, id, directory),
      list: emptyList,
    })
    expect(outcome).toMatchObject({
      runId: target.runId,
      deleted: 1,
      pending: 2,
      failures: [{ sessionID: "locked", error: "session is busy" }],
    })
    expect(requests.filter((r) => r.method === "DELETE").map((r) => [r.path, r.directory])).toEqual([
      ["/api/session/s1", RUN_LOCATION],
      ["/api/session/locked", RUN_LOCATION],
    ])
    // A failure records nothing, so the service keeps the Run `cleanup: "pending"` for a retry.
    expect(calls.find((c) => c.method === "cleanupRun")?.input).toEqual({ runId: target.runId, deleted: [] })
  })

  test("a worktree Unit is deleted at its own location, not the Run's", async () => {
    const target = pendingRun()
    target.units = [...target.units, unit({ runId: target.runId, unitId: "u3", sessionID: "wt", location: "/tmp/wt" })]
    const { controller } = await startedController([target])
    const { ctx, requests } = fakeCtx(() => ({ ok: true, status: 204 }))
    const outcome = await controller.cleanupRun(target, {
      remove: (id, directory) => removeSession(ctx, id, directory),
      list: emptyList,
    })
    expect(outcome).toMatchObject({ deleted: 3, pending: 0, failures: [] })
    expect(requests.filter((r) => r.method === "DELETE").map((r) => [r.path, r.directory])).toEqual([
      ["/api/session/s1", RUN_LOCATION],
      ["/api/session/locked", RUN_LOCATION],
      ["/api/session/wt", "/tmp/wt"],
    ])
  })

  test("cleanupPending takes each Run's location from getRun, not from the routed session", async () => {
    const target = pendingRun()
    const { controller } = await startedController([target])
    const { ctx, requests } = fakeCtx(() => ({ ok: true, status: 204 }))
    const outcomes = await controller.cleanupPending({
      remove: (id, directory) => removeSession(ctx, id, directory),
      list: emptyList,
    })
    expect(outcomes?.map((o) => o.runId)).toEqual([target.runId])
    expect(outcomes?.[0]).toMatchObject({ deleted: 2, pending: 0, failures: [] })
    expect(requests.length).toBeGreaterThan(0)
    for (const request of requests) expect(request.directory).toBe(RUN_LOCATION)
  })
})

describe("cleanup toasts", () => {
  test("deleteUnits reports how many failed and the first error", async () => {
    const target = pendingRun()
    const { controller } = await startedController([target])
    const { ctx, toasts } = fakeCtx(({ path }) =>
      path.endsWith("/locked") ? { ok: false, status: 500, error: "session is busy" } : { ok: true, status: 204 },
    )
    await deleteUnits(ctx, controller, target)
    const toast = toasts.at(-1)
    expect(toast?.title).toContain("toast.cleanupFailed")
    expect(toast?.title).toContain('"failed":1')
    expect(toast?.title).toContain("session is busy")
  })

  test("the bulk cleanup reports how many failed and the first error, not a success", async () => {
    const target = pendingRun()
    const { controller } = await startedController([target])
    const { ctx, toasts } = fakeCtx(({ path }) =>
      path.endsWith("/locked") ? { ok: false, status: 500, error: "session is busy" } : { ok: true, status: 204 },
    )
    await cleanupPendingFlow(ctx, controller)
    const toast = toasts.at(-1)
    expect(toast?.title).toContain("toast.cleanupFailed")
    expect(toast?.title).toContain('"failed":1')
    expect(toast?.title).toContain("session is busy")
  })

  test("a fully deleted Run still reports success", async () => {
    const target = pendingRun()
    const { controller } = await startedController([target])
    const { ctx, toasts } = fakeCtx(() => ({ ok: true, status: 204 }))
    await deleteUnits(ctx, controller, target)
    expect(toasts.at(-1)?.title).toContain("toast.cleaned")
  })

  test("deleteUnits confirms the discovered volume and deletes the marker helper at its directory", async () => {
    const target = pendingRun()
    const { controller } = await startedController([target])
    const { ctx, requests, confirms } = fakeCtx(({ method, path }) =>
      method === "GET" && path.startsWith("/api/session")
        ? { ok: true, status: 200, json: { data: [{ id: "h1", title: `wf/${target.runId} fork` }], cursor: null } }
        : { ok: true, status: 204 },
    )
    await deleteUnits(ctx, controller, target)
    // Units + the marker helper in the confirm's counts; the cascade child count rides along (0 here).
    const body = confirms.at(-1)?.body ?? ""
    expect(body).toContain('"count":2')
    expect(body).toContain('"marked":1')
    expect(body).toContain('"helpers":1')
    expect(body).toContain('"cascade":0')
    // The helper is deleted after the Units, at the Run's location.
    const deletes = requests.filter((r) => r.method === "DELETE").map((r) => [r.path, r.directory])
    expect(deletes).toEqual([
      ["/api/session/s1", RUN_LOCATION],
      ["/api/session/locked", RUN_LOCATION],
      ["/api/session/h1", RUN_LOCATION],
    ])
  })

  test("a failed helper listing falls back to Unit sessions only and still deletes them", async () => {
    const target = pendingRun()
    const { controller } = await startedController([target])
    const { ctx, requests, confirms } = fakeCtx(({ method }) =>
      method === "GET" ? { ok: false, status: 500, error: "listing broke" } : { ok: true, status: 204 },
    )
    await deleteUnits(ctx, controller, target)
    // The confirm states the Unit sessions only — nothing is promised about helpers it could not see.
    const body = confirms.at(-1)?.body ?? ""
    expect(body).toContain('"count":2')
    expect(body).toContain('"helpers":0')
    expect(body).toContain('"marked":0')
    expect(body).toContain('"cascade":0')
    expect(requests.filter((r) => r.method === "DELETE").map((r) => r.path)).toEqual([
      "/api/session/s1",
      "/api/session/locked",
    ])
  })
})

test("the flow-level bulk cleanup deletes at each Run's location too", async () => {
  const target = pendingRun()
  const { controller } = await startedController([target])
  const { ctx, requests } = fakeCtx(() => ({ ok: true, status: 204 }))
  await cleanupPendingFlow(ctx, controller)
  expect(requests.length).toBeGreaterThan(0)
  for (const request of requests) expect(request.directory).toBe(RUN_LOCATION)
})

import { describe, expect, test } from "bun:test"

import { WorkflowRpc } from "../../src/service/rpc"
import { bindApi, errorText, type WorkflowApi } from "../../src/ui/api"
import {
  cleanupPending,
  cleanupRun,
  cleanupTargets,
  pendingVolume,
  type ListSessions,
  unitOnlyDiscovery,
} from "../../src/ui/cleanup"
import { entry, LOCATION, run, unit } from "./fixtures"

function fakeApi(runs: ReturnType<typeof run>[]) {
  const recorded: Array<{ runId: string; deleted?: string[] }> = []
  const api = {
    getRun: async ({ runId }: { runId: string }) => ({ run: runs.find((r) => r.runId === runId)!, live: false }),
    cleanupRun: async (input: { runId: string; deleted?: string[] }) => {
      recorded.push(input)
      return { deleted: input.deleted?.length ?? 0, pending: 0 }
    },
  } as unknown as WorkflowApi
  return { api, recorded }
}

/** A directory-scoped session listing: `parentID` queries find nothing, directory scans return the page. */
function fakeList(data: Array<{ id: string; title?: string | null; directory: string }> = []): ListSessions {
  return async ({ directory }) => ({ data: data.filter((s) => !directory || s.directory === directory) })
}

describe("retention", () => {
  const finished = run({
    status: "succeeded",
    cleanup: "pending",
    units: [
      unit({ sessionID: "s1" }),
      unit({ unitId: "u2", sessionID: "s2" }),
      unit({ unitId: "u3", sessionID: null }),
      unit({ unitId: "u4", sessionID: "s1" }),
    ],
  })

  test("targets are the Unit sessions, each once", () => {
    expect(cleanupTargets(finished)).toEqual(["s1", "s2"])
  })

  test("deletes Units, their marker helpers, counts already-gone ones, reports failures, records the result", async () => {
    const { api, recorded } = fakeApi([finished])
    const removed: Array<[string, string | undefined]> = []
    const outcome = await cleanupRun(
      {
        ...finished,
        units: [
          ...finished.units,
          unit({ unitId: "u5", sessionID: "gone" }),
          unit({ unitId: "u6", sessionID: "locked" }),
          unit({ unitId: "u7", sessionID: "wt", location: "/tmp/worktree" }),
        ],
      },
      {
        api,
        list: fakeList([{ id: "h1", title: `wf/${finished.runId} fork`, directory: "/tmp/worktree" }]),
        remove: async (id, directory) => {
          if (id === "gone") throw { name: "SessionNotFoundError", message: "Session not found" }
          if (id === "locked") throw new Error("busy")
          removed.push([id, directory])
        },
      },
    )
    // A worktree Unit's session and its marker helper are deleted in their own directory; the rest in the Run's.
    expect(removed).toEqual([
      ["s1", LOCATION],
      ["s2", LOCATION],
      ["wt", "/tmp/worktree"],
      ["h1", "/tmp/worktree"],
    ])
    // A failed deletion (here the "locked" Unit) records nothing: the Run stays pending, so surfaces retry.
    expect(recorded).toEqual([{ runId: finished.runId, deleted: [] }])
    expect(outcome.failures).toEqual([{ sessionID: "locked", error: "busy" }])
  })

  test("a failed helper keeps the Run pending: nothing is recorded, so surfaces can retry", async () => {
    const { api, recorded } = fakeApi([finished])
    const outcome = await cleanupRun(finished, {
      api,
      list: fakeList([{ id: "h1", title: `wf/${finished.runId} fork`, directory: LOCATION }]),
      remove: async (id) => {
        if (id === "h1") throw new Error("busy")
      },
    })
    expect(outcome.deleted).toBe(2)
    expect(recorded).toEqual([{ runId: finished.runId, deleted: [] }])
    expect(outcome.failures).toEqual([{ sessionID: "h1", error: "busy" }])
  })

  test("unit-only discovery is the fallback when helper listing fails: Units in their own directories", () => {
    const worktree = {
      ...finished,
      units: [...finished.units, unit({ unitId: "u5", sessionID: "wt", location: "/tmp/worktree" })],
    }
    expect(unitOnlyDiscovery(worktree)).toEqual({
      targets: ["s1", "s2", "wt"],
      cascadeCount: 0,
      at: { s1: LOCATION, s2: LOCATION, wt: "/tmp/worktree" },
    })
  })

  test("refuses a live Run", async () => {
    const { api } = fakeApi([])
    await expect(cleanupRun(run(), { api, list: fakeList(), remove: async () => {} })).rejects.toThrow(/Stop the Run/)
  })

  test("bulk cleanup touches only finished Runs marked pending", async () => {
    const keep = run({ runId: "keep", status: "succeeded", cleanup: "none", units: [unit({ sessionID: "k1" })] })
    const live = run({ runId: "live", units: [unit({ sessionID: "l1" })] })
    const { api, recorded } = fakeApi([finished, keep, live])
    const removed: string[] = []
    const outcomes = await cleanupPending([entry(finished, false), entry(keep, false), entry(live)], {
      api,
      list: fakeList(),
      remove: async (id) => void removed.push(id),
    })
    expect(outcomes.map((o) => o.runId)).toEqual([finished.runId])
    expect(removed).toEqual(["s1", "s2"])
    // A pass without failures records every deletion, helpers included.
    expect(recorded).toEqual([{ runId: finished.runId, deleted: ["s1", "s2"] }])
  })

  test("bulk cleanup survives a failed helper listing: Units still go, later Runs still run", async () => {
    const later = run({ runId: "later", status: "succeeded", cleanup: "pending", units: [unit({ sessionID: "l1" })] })
    const { api, recorded } = fakeApi([finished, later])
    const removed: string[] = []
    const outcomes = await cleanupPending([entry(finished, false), entry(later, false)], {
      api,
      list: async () => {
        throw new Error("directory vanished")
      },
      remove: async (id) => void removed.push(id),
    })
    expect(outcomes.map((o) => o.runId)).toEqual([finished.runId, "later"])
    expect(removed).toEqual(["s1", "s2", "l1"])
    expect(recorded).toEqual([
      { runId: finished.runId, deleted: ["s1", "s2"] },
      { runId: later.runId, deleted: ["l1"] },
    ])
  })

  test("the bulk volume sums Unit sessions, marker helpers and cascade children over pending Runs", async () => {
    const keep = run({ runId: "keep", status: "succeeded", cleanup: "none", units: [unit({ sessionID: "k1" })] })
    const { api } = fakeApi([finished, keep])
    const { discoveries, ...volume } = await pendingVolume([entry(finished, false), entry(keep, false)], {
      api,
      list: fakeList([{ id: "h1", title: `wf/${finished.runId} fork`, directory: LOCATION }]),
    })
    expect(volume).toEqual({ runs: 1, units: 2, marked: 1, cascade: 0 })
    expect(discoveries.get(finished.runId)?.targets).toEqual(["s1", "s2", "h1"])
  })

  test("bulk volume survives a failed helper listing: the Run counts Unit sessions only", async () => {
    const { api } = fakeApi([finished])
    const { discoveries, ...volume } = await pendingVolume([entry(finished, false)], {
      api,
      list: async () => {
        throw new Error("directory vanished")
      },
    })
    expect(volume).toEqual({ runs: 1, units: 2, marked: 0, cascade: 0 })
    expect(discoveries.get(finished.runId)).toEqual(unitOnlyDiscovery(finished))
  })

  test("bulk cleanup with the pre-confirm discoveries deletes them without listing a second time", async () => {
    const { api, recorded } = fakeApi([finished])
    const removed: string[] = []
    let listings = 0
    const outcomes = await cleanupPending(
      [entry(finished, false)],
      {
        api,
        list: async () => {
          listings += 1
          throw new Error("must not be called")
        },
        remove: async (id) => void removed.push(id),
      },
      new Map([[finished.runId, { targets: ["s1", "s2"], cascadeCount: 0, at: { s1: LOCATION, s2: LOCATION } }]]),
    )
    expect(listings).toBe(0)
    expect(removed).toEqual(["s1", "s2"])
    expect(recorded).toEqual([{ runId: finished.runId, deleted: ["s1", "s2"] }])
    expect(outcomes.map((o) => o.runId)).toEqual([finished.runId])
  })
})

describe("api binding", () => {
  test("binds every RPC method to the location and reads protocol error messages", async () => {
    const seen: Array<{ method: string; input: unknown; options: unknown }> = []
    const raw = Object.fromEntries(
      Object.keys(WorkflowRpc.methods).map((method) => [
        method,
        async (input: unknown, options: unknown) => (seen.push({ method, input, options }), { ok: true }),
      ]),
    )
    const { api } = bindApi({ ...raw, events: { subscribe: () => ({}) } }, { directory: "/p" })
    await api.stopRun({ runId: "r" })
    await api.info()
    expect(seen).toEqual([
      { method: "stopRun", input: { runId: "r" }, options: { location: { directory: "/p" } } },
      { method: "info", input: {}, options: { location: { directory: "/p" } } },
    ])
    for (const method of Object.keys(WorkflowRpc.methods))
      expect(typeof (api as unknown as Record<string, unknown>)[method]).toBe("function")
    expect(
      errorText({
        type: "workflow",
        message: "x",
        data: { code: "conflict", message: "not pending", retryable: false },
      }),
    ).toBe("not pending")
    expect(errorText(new Error("boom"))).toBe("boom")
  })
})

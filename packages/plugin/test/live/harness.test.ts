/**
 * Unit checks for the harness's fail-fast run waiting: `untilRun` against a fake `workflow.getRun` — no server,
 * no host. Plain `bun test` from the repo root picks this file up.
 */
import { describe, expect, test } from "bun:test"

import { succeeded, untilRun, type LiveServer } from "./harness"

/** A server stub with just the slice `untilRun` touches; `getRun` may return a value or throw. */
const fakeServer = (getRun: () => unknown): LiveServer =>
  ({ workflow: { getRun: async () => getRun() } }) as unknown as LiveServer

describe("untilRun (harness)", () => {
  test("resolves want's value once the run is terminal and want accepts it", async () => {
    const statuses = ["running", "queued", "succeeded"]
    let calls = 0
    const server = fakeServer(() => {
      calls++
      return { run: { status: statuses.shift(), errors: [] } }
    })
    const value = await untilRun(server, "r1", (run) => (run.status === "succeeded" ? `ok:${run.status}` : undefined))
    expect(value).toBe("ok:succeeded")
    expect(calls).toBe(3) // polled through running/queued, did not resolve early
  })

  test("throws at once with the Units' errors when want refuses a failed run", async () => {
    let calls = 0
    const server = fakeServer(() => {
      calls++
      return {
        run: { status: "failed", errors: [{ unit: "u1", prompt: "p", subagent: "build", error: "unit exploded" }] },
      }
    })
    await expect(untilRun(server, "r2", succeeded)).rejects.toThrow(/ended as failed.*unit exploded/)
    expect(calls).toBe(1) // one look at a terminal run — no hammering until the budget
  })

  test("throws at once with the run's own error when it ended before it started (empty errors)", async () => {
    let calls = 0
    const server = fakeServer(() => {
      calls++
      return { run: { status: "failed", error: "no one approved the inline Workflow", errors: [] } }
    })
    await expect(untilRun(server, "r3", succeeded, 60_000)).rejects.toThrow(/no one approved the inline Workflow/)
    expect(calls).toBe(1)
  })

  test("keeps polling while the run is queued or running", async () => {
    const statuses = ["queued", "running", "queued", "succeeded"]
    const server = fakeServer(() => ({ run: { status: statuses.shift(), errors: [] } }))
    const run = await untilRun(server, "r4", succeeded)
    expect(run.status).toBe("succeeded")
    expect(statuses).toHaveLength(0)
  })

  test("keeps polling through getRun failures; the timeout names the last error", async () => {
    let calls = 0
    const server = fakeServer(() => {
      calls++
      throw new Error("RPC is unavailable: workflow")
    })
    await expect(untilRun(server, "r5", succeeded, 300)).rejects.toThrow(/timed out.*RPC is unavailable: workflow/)
    expect(calls).toBeGreaterThan(1)
  })

  test("waits out a restart: getRun throws until the run reads back interrupted", async () => {
    const steps: Array<() => unknown> = [
      () => {
        throw new Error("RPC is unavailable: workflow")
      },
      () => ({ run: { status: "interrupted", errors: [] } }),
    ]
    const server = fakeServer(() => steps.shift()!())
    const run = await untilRun(server, "r6", (current) => (current.status === "interrupted" ? current : undefined))
    expect(run.status).toBe("interrupted")
  })
})

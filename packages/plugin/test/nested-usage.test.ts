/**
 * A Unit's token accounting when its model spawns work of its own.
 *
 * A Unit session's totals (`session.get`) cover only that session: a subagent an agent launched — through its own
 * `task` tool, an MCP server, a nested workflow — is a SEPARATE child session, billed separately. These tests pin
 * that the Unit's usage (and therefore the Run's, since the Run sums its Units) includes descendants, at every level,
 * without double counting and without billing an earlier turn's children to a later one.
 *
 * Children are spawned from the reply callback, which is where a real Unit's model spawns them: the session id is
 * known and the turn is still running, so the usage read at the end of the turn has to see the child.
 */
import { describe, expect, test } from "bun:test"

import type { HostMessage } from "../src/host"
import type { Unit } from "../src/protocol"
import { makeCtx } from "./helpers"

/** An assistant message that spent `output` tokens (and `input` prompt tokens) for `cost`. */
const spent = (output: number, cost = 0, input = 1_000): HostMessage => ({
  type: "assistant",
  content: [{ type: "text", text: "done" }],
  tokens: { input, output },
  cost,
  finish: "stop",
})

describe("usage — a Unit's subagent sessions", () => {
  test("a child session's tokens and cost are added to the Unit that spawned it", async () => {
    const units: Unit[] = []
    const made = makeCtx(
      {
        outputTokens: 100,
        cost: 0.01,
        reply: (call) => {
          made.host.spawnChild(call.sessionID, [spent(700, 0.02)], "ses_subagent_1")
          return { text: "ok" }
        },
      },
      { events: { onUnit: (unit: Unit) => units.push(unit) } },
    )
    await made.ctx.agent("fan out", { label: "parent" })

    const settled = units.filter((unit) => unit.status === "succeeded")
    expect(settled).toHaveLength(1)
    // Own session: 10 in + 100 out, $0.01. Child: 1_000 in + 700 out, $0.02.
    expect(settled[0]!.usage.tokens.input).toBe(1_010)
    expect(settled[0]!.usage.tokens.output).toBe(800)
    expect(settled[0]!.usage.cost).toBeCloseTo(0.03, 10)
    // The Run sums its Units, so the same figures reach the surfaces.
    expect(made.state.usage.tokens.output).toBe(800)
    expect(made.state.tokensSpent).toBe(800)
  })

  test("a subagent's own subagent counts too, and each parent is listed once", async () => {
    const units: Unit[] = []
    const made = makeCtx(
      {
        outputTokens: 100,
        reply: (call) => {
          const childID = made.host.spawnChild(call.sessionID, [spent(200)], "ses_child_1")
          made.host.spawnChild(childID, [spent(300)], "ses_grandchild_1")
          return { text: "ok" }
        },
      },
      { events: { onUnit: (unit: Unit) => units.push(unit) } },
    )
    await made.ctx.agent("deep", { label: "root" })

    const settled = units.at(-1)!
    // 100 (own) + 200 (child) + 300 (grandchild): breadth-first over the tree, every level.
    expect(settled.usage.tokens.output).toBe(600)
    const unitSession = settled.sessionID!
    // The engine asked about the Unit's session and then the child's — a leaf is asked about too, and reports nothing.
    expect(made.host.childListings).toEqual([unitSession, "ses_child_1", "ses_grandchild_1"])
  })

  test("a failing children listing loses the children, never the Unit's own usage or its result", async () => {
    const units: Unit[] = []
    const made = makeCtx(
      { reply: { text: "answer" }, outputTokens: 100, childrenError: "listing is down" },
      { events: { onUnit: (unit: Unit) => units.push(unit) } },
    )
    const out = await made.ctx.agent("still works", { label: "labelled" })
    expect(out).toBe("answer")
    const settled = units.at(-1)!
    expect(settled.status).toBe("succeeded")
    expect(settled.usage.tokens.output).toBe(100)
    expect(made.state.errors).toEqual([])
  })

  test("a host with no children listing reports the session's own usage", async () => {
    const units: Unit[] = []
    const made = makeCtx(
      { reply: { text: "ok" }, outputTokens: 100 },
      { events: { onUnit: (unit: Unit) => units.push(unit) } },
    )
    // The engine's `children` is optional on purpose: drop the capability and the turn still runs, on its own totals.
    delete (made.host.session as { children?: unknown }).children
    await made.ctx.agent("plain", { label: "plain" })
    const settled = units.at(-1)!
    expect(settled.status).toBe("succeeded")
    expect(settled.usage.tokens.output).toBe(100)
  })

  test("a child still running is counted with its usage so far, like the host lists it", async () => {
    const units: Unit[] = []
    const made = makeCtx(
      {
        outputTokens: 100,
        reply: (call) => {
          made.host.spawnChild(call.sessionID, [spent(200)], "ses_running_child", { running: true })
          return { text: "ok" }
        },
      },
      { events: { onUnit: (unit: Unit) => units.push(unit) } },
    )
    await made.ctx.agent("parent", { label: "parent" })
    // 100 own + 200 the unfinished child has spent so far: an undercount clipped at the settled children would be
    // exactly the bug this branch fixes, so the fake must not hide them.
    expect(units.at(-1)!.usage.tokens.output).toBe(300)
  })

  test("a continuation is billed only for the children of its own turn", async () => {
    const units: Unit[] = []
    const made = makeCtx(
      {
        outputTokens: 100,
        reply: (call) => {
          // A subagent on the first two turns only: the third must inherit neither.
          if (call.turn < 2)
            made.host.spawnChild(call.sessionID, [spent(call.turn === 0 ? 400 : 250)], `ses_child_${call.turn}`)
          return { text: "ok" }
        },
      },
      { events: { onUnit: (unit: Unit) => units.push(unit) } },
    )
    const first = await made.ctx.agent("t1", { label: "t1", keepSession: true })
    const second = await first.ask("t2", { label: "t2" })
    const third = await second.ask("t3", { label: "t3" })

    const reported = (unitId: string) =>
      units.find((unit) => unit.unitId === unitId && unit.status === "succeeded")!.usage.tokens.output
    // Turn 1's subagent belongs to turn 1 only; turn 2 gets its own, and turn 3 inherits neither.
    expect(reported(first.unitId)).toBe(500)
    expect(reported(second.unitId)).toBe(350)
    expect(reported(third.unitId)).toBe(100)
  })
})

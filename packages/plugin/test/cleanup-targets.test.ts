import { describe, expect, test } from "bun:test"

import { discoverCleanupTargets, fetchHelperSessions, type ListSessions } from "../src/ui/cleanup"
import { LOCATION, run, unit } from "./tui/fixtures"

type HelperSession = { id: string; title?: string | null }

function helper(id: string, title: string | null): HelperSession {
  return { id, title }
}

describe("discoverCleanupTargets", () => {
  const finished = run({
    status: "succeeded",
    cleanup: "pending",
    units: [
      unit({ sessionID: "s1" }),
      unit({ unitId: "u2", sessionID: "s2" }),
      unit({ unitId: "u3", sessionID: null }),
    ],
  })

  test("Unit sessions first, then this Run's marker helpers, each once", () => {
    const helpers = [
      helper("h1", `wf/${finished.runId} summary`),
      helper("s1", `wf/${finished.runId} fork`), // an id that is also a Unit session
    ]
    expect(discoverCleanupTargets(finished, helpers)).toEqual(["s1", "s2", "h1"])
  })

  test("matches only the exact `wf/<runId> ` marker prefix", () => {
    const helpers = [
      helper("ok", "wf/run-1 summary"),
      helper("bare", "wf/run-1"), // no purpose after the id — not the marker
      helper("short", "wf/run- summary"), // shortened prefix of the Run id
      helper("other", "wf/run-10 summary"), // a longer Run id in the same directory
      helper("alien", "wf/run-2 summary"), // another Run's marker
    ]
    expect(discoverCleanupTargets(finished, helpers)).toEqual(["s1", "s2", "ok"])
  })

  test("never targets sessions without this Run's marker", () => {
    const helpers = [
      helper("fork-empty", ""), // a Unit's fork with an empty title
      helper("fork-inherited", "review (fork #1)"), // a fork before it is renamed
      helper("user", "my scratch session"), // a foreign session in the same directory
      helper("child", "follow-up"), // a parentID child: the cascade removes it with its Unit
    ]
    expect(discoverCleanupTargets(finished, helpers)).toEqual(["s1", "s2"])
  })
})

describe("fetchHelperSessions", () => {
  /** A server that knows each session's parent and directory and answers `list` queries against them. */
  function fakeList(
    sessions: Array<{ id: string; title?: string | null; parentID?: string; directory: string }>,
  ): ListSessions {
    return async (input) => ({
      data: sessions.filter(
        (session) =>
          (!input.parentID || session.parentID === input.parentID) &&
          (!input.directory || session.directory === input.directory),
      ),
    })
  }

  const worktreeRun = run({
    status: "succeeded",
    cleanup: "pending",
    units: [
      unit({ sessionID: "s1" }), // lives in the Run's directory
      unit({ unitId: "u2", sessionID: "s2", location: "/tmp/wt" }), // a worktree Unit
      unit({ unitId: "u3", sessionID: null }), // never started — nothing to list for it
    ],
  })

  test("cascade children are counted, marker helpers are targets — each in its own directory", async () => {
    const list = fakeList([
      { id: "c1", parentID: "s1", directory: LOCATION }, // s1's child: cascade, never a target
      { id: "c2", parentID: "s2", directory: "/tmp/wt" }, // s2's child in its worktree directory
      { id: "f1", title: `wf/${worktreeRun.runId} summary`, directory: LOCATION }, // s1's fork, found by marker
      { id: "o1", title: "user scratch", directory: LOCATION }, // a foreign session: no marker, no parent
      { id: "f2", title: `wf/${worktreeRun.runId} notes`, directory: "/tmp/wt" }, // s2's fork in the worktree
    ])
    const { targets, cascadeCount } = await fetchHelperSessions(worktreeRun, list)
    expect(targets).toEqual(["s1", "s2", "f1", "f2"])
    expect(cascadeCount).toBe(2)
  })

  test("a session with both a parent and the marker counts once — in targets, not in the cascade", async () => {
    const list = fakeList([{ id: "x", parentID: "s1", title: `wf/${worktreeRun.runId} both`, directory: LOCATION }])
    const { targets, cascadeCount } = await fetchHelperSessions(worktreeRun, list)
    expect(targets).toEqual(["s1", "s2", "x"])
    expect(cascadeCount).toBe(0)
  })

  test("the Run's directory is scanned even when every Unit is a worktree Unit", async () => {
    const allWorktree = run({
      status: "succeeded",
      cleanup: "pending",
      units: [unit({ sessionID: "w1", location: "/tmp/wt" })],
    })
    const list = fakeList([
      { id: "o2", title: `wf/${allWorktree.runId} legacy`, directory: LOCATION }, // a pre-convention orphan
    ])
    const { targets, cascadeCount } = await fetchHelperSessions(allWorktree, list)
    expect(targets).toEqual(["w1", "o2"])
    expect(cascadeCount).toBe(0)
  })
})

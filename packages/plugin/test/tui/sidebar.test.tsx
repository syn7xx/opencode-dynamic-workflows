import { describe, expect, test } from "bun:test"

import { createMockMouse } from "@opentui/core/testing"
import { testRender } from "@opentui/solid"

import { SidebarRuns } from "../../src/tui/views"
import type { Wf } from "../../src/tui/views"
import { emptyState } from "../../src/ui/state"

const theme = {
  text: {
    base: "#fff",
    muted: "#888",
    feedback: { success: { base: "#0f0" }, error: { base: "#f00" }, warning: { base: "#ff0" }, info: { base: "#00f" } },
  },
  background: { raised: { base: "#111", high: "#222" }, action: { primary: { focused: "#444" } } },
}

function fakeWf(onSettings: () => void = () => {}): Wf {
  return {
    context: { theme } as never,
    state: () => emptyState(),
    now: () => Date.now(),
    error: () => null,
    saved: () => [],
    open: async () => {},
    loadUnit: async () => null,
    actions: { openSettings: onSettings, openPanel: () => {} } as never,
  } as unknown as Wf
}

describe("SidebarRuns", () => {
  test("the Settings entry sits on the title row and opens on mouse-up, not mouse-down", async () => {
    let opened = 0
    const wf = fakeWf(() => {
      opened += 1
    })
    const setup = await testRender(() => <SidebarRuns wf={wf} sessionID="s1" />, { width: 36, height: 4 })
    await setup.renderOnce()
    // One header line: the title on the left, Settings opposite it.
    const header = setup.captureCharFrame().split("\n")[0]!
    expect(header).toContain("Workflows")
    expect(header).toContain("Settings")
    expect(header.indexOf("Settings")).toBeGreaterThan(header.indexOf("Workflows"))
    // A mouse-down alone must not open it: the dialog's overlay closes on mouse-up, so an open on mouse-down would be
    // shut by the same click's release.
    const mouse = createMockMouse(setup.renderer)
    const x = header.indexOf("⚙")
    await mouse.pressDown(x, 0)
    expect(opened).toBe(0)
    await mouse.release(x, 0)
    expect(opened).toBe(1)
  })
})

import { describe, expect, test } from "bun:test"

import { testRender } from "@opentui/solid"
import { createSignal } from "solid-js"

import type { InfoOutput } from "../../src/protocol"
import { SettingsPage, type SettingsDeps } from "../../src/tui/settings"
import { SettingsScreen } from "../../src/tui/settings-view"
import type { WorkflowApi } from "../../src/ui/api"
import type { ConfigEntry } from "../../src/ui/settings-source"

const INFO = {
  protocol: 1,
  plugin: { name: "@syn7xx/opencode-dynamic-workflows", version: "0.0.0" },
  opencode: "2.6.7",
  location: "/proj",
  capabilities: [],
  limits: { maxUnits: 100, maxItemsPerCall: 100, maxUnitSteps: 100 },
  gateway: { url: null, web: false },
} as unknown as InfoOutput

const PLUGIN_CONFIG = {
  inline: "ask",
  inlineCapabilities: true,
  notify: true,
  startMode: "background",
  maxConcurrentUnits: 5,
  maxConcurrentRuns: 5,
  providerConcurrency: {},
  retention: "keep",
  limits: { maxUnits: 200, maxItemsPerCall: 2_000, maxUnitSteps: 500 },
  gateway: { enabled: true, bind: "loopback", port: 4320, allowedOrigins: [], auth: "token", web: true },
}

/** The keymap layers the screen registers — the fake host records them so the tests can inspect what was bound. */
type Layer = {
  mode?: string
  enabled?: boolean | (() => boolean)
  priority?: number
  commands?: readonly { title?: string; bind?: string; enabled?: boolean | (() => boolean); run: () => unknown }[]
}

function fakeContext(layers: Layer[] = []) {
  return {
    theme: {
      text: {
        base: "#fff",
        muted: "#888",
        formfield: { base: "#fff", focused: "#fff" },
        feedback: {
          error: { base: "#f00" },
          warning: { base: "#ff0" },
          success: { base: "#0f0" },
          info: { base: "#00f" },
        },
        action: { primary: { base: "#fff", focused: "#fff" } },
      },
      background: {
        raised: { base: "#111", high: "#222" },
        action: { primary: { base: "#333", focused: "#444" } },
        formfield: { base: "#222", focused: "#333" },
      },
      scrollbar: { base: "#555" },
      border: { base: "#666" },
    },
    keymap: {
      layer: (factory: () => Layer) => {
        layers.push(factory())
      },
    },
    ui: { dialog: { select: async () => undefined, prompt: async () => undefined } },
  } as never
}

/** The page's deps over the fixtures: the settings RPC, the config documents, no provider catalog. */
function pageDeps(config: () => Promise<ConfigEntry[]> = async () => []): SettingsDeps {
  return {
    api: {
      info: async () => INFO,
      settings: async () =>
        ({
          config: PLUGIN_CONFIG,
          defaults: PLUGIN_CONFIG,
          inlineApproval: false,
          packageDir: "/p",
          defaultFile: "/g/opencode.jsonc",
          globalDir: "/g",
          location: "/proj",
          projectConfig: true,
        }) as never,
      saveSettings: async () => ({ ok: true }),
      resetInlineApproval: async () => ({ ok: true }),
    } as unknown as WorkflowApi,
    config,
    providers: async () => [],
    directory: "/proj",
    toast: () => {},
    changed: () => {},
    sleep: async () => {},
    onSaved: () => {},
    reloadLocations: async () => {},
  }
}

describe("SettingsScreen mounts", () => {
  test("renders without throwing and lists the option rows", async () => {
    const deps = pageDeps(
      async () =>
        [
          {
            type: "document",
            path: "/g/opencode.json",
            info: { plugins: [{ package: "@syn7xx/opencode-dynamic-workflows", options: { maxConcurrentUnits: 3 } }] },
          },
        ] as unknown as ConfigEntry[],
    )
    const page = new SettingsPage(deps)
    await page.load()

    const setup = await testRender(
      () => (
        <SettingsScreen context={fakeContext()} page={page} version={() => 0} active={() => true} onExit={() => {}} />
      ),
      { width: 100, height: 44 },
    )
    expect(setup).toBeTruthy()
    await setup.renderOnce()
    const frame = setup.captureCharFrame()
    expect(frame).toContain("Limits")
    expect(frame).toContain("Units in flight")
  })
})

describe("SettingsScreen inline editing", () => {
  test("opening a text row edits the value in place — the row count does not grow", async () => {
    const page = new SettingsPage(pageDeps())
    await page.load()

    const before = await testRender(
      () => (
        <SettingsScreen context={fakeContext()} page={page} version={() => 0} active={() => true} onExit={() => {}} />
      ),
      { width: 100, height: 44 },
    )
    await before.renderOnce()
    before.renderer.destroy?.()

    // Open the "Units in flight" field: the input takes the value's place on the same line.
    page.select("maxConcurrentUnits")
    page.startEditing("maxConcurrentUnits")
    expect(page.editing).toBe("maxConcurrentUnits")

    const after = await testRender(
      () => (
        <SettingsScreen context={fakeContext()} page={page} version={() => 0} active={() => true} onExit={() => {}} />
      ),
      { width: 100, height: 44 },
    )
    await after.renderOnce()
    const frame = after.captureCharFrame()
    // The editor sits on the row itself: the "Units in flight" line still carries its value, and no separate line
    // holds the bare number (a field that added a row of its own would show exactly that).
    const rowLine = frame.split("\n").find((line) => line.includes("Units in flight"))!
    expect(rowLine).toMatch(/Units in flight\s+5/)
    expect(frame.split("\n").filter((line) => line.trim() === "5")).toHaveLength(0)
  })

  test("values sit in one column: numbers line up, and opening an editor keeps the value on that x", async () => {
    const page = new SettingsPage(pageDeps())
    await page.load()

    const view = () => (
      <SettingsScreen context={fakeContext()} page={page} version={() => 0} active={() => true} onExit={() => {}} />
    )
    const before = await testRender(view, { width: 100, height: 44 })
    await before.renderOnce()
    const lines = before.captureCharFrame().split("\n")
    /** The x where a row's value starts: the first non-space cell after its label. */
    const valueX = (label: string) => valueXOf(lines, label)
    // Two rows of the Limits card: their values start at the same x (a column, not a right-aligned stretch).
    const unitsX = valueX("Units in flight")
    expect(valueX("Runs in parallel")).toBe(unitsX)
    expect(valueX("Units per Run")).toBe(unitsX)
    before.renderer.destroy?.()

    // Opening the editor puts the input where the value was: the value keeps its x.
    page.select("maxConcurrentUnits")
    page.startEditing("maxConcurrentUnits")
    const after = await testRender(view, { width: 100, height: 44 })
    await after.renderOnce()
    const editedLines = after.captureCharFrame().split("\n")
    expect(valueXOf(editedLines, "Units in flight")).toBe(unitsX)
  })
})

/** The x where a row's value starts, in an already captured frame: the first non-space cell after its label. */
function valueXOf(lines: readonly string[], label: string): number {
  const line = lines.find((candidate) => candidate.includes(label))!
  const after = line.indexOf(label) + label.length
  const rest = line.slice(after)
  return after + (rest.length - rest.trimStart().length)
}

describe("SettingsScreen as a dialog page", () => {
  test("every layer is modal, and the browsing layer's escape closes the page", async () => {
    const layers: Layer[] = []
    const page = new SettingsPage(pageDeps())
    await page.load()
    let exits = 0
    const setup = await testRender(
      () => (
        <SettingsScreen
          context={fakeContext(layers)}
          page={page}
          version={() => 0}
          active={() => true}
          onExit={() => {
            exits += 1
          }}
        />
      ),
      { width: 100, height: 44 },
    )
    await setup.renderOnce()
    // A dialog stacks the "modal" keymap mode; a layer without it never sees a key, which is exactly the bug this
    // change fixes for the page (it used to be a router page in the base mode).
    expect(layers.length).toBeGreaterThan(0)
    expect(layers.every((layer) => layer.mode === "modal")).toBe(true)
    const browsing = layers.find((layer) => layer.priority === 80)!
    const escape = browsing.commands!.find((command) => command.bind === "escape")!
    expect(escape.run()).toBeUndefined()
    expect(exits).toBe(1)
  })

  test("the add-a-limit row opens the in-page provider picker instead of a host dialog", async () => {
    const deps = pageDeps()
    const page = new SettingsPage({
      ...deps,
      providers: async () => [
        { id: "github-copilot", name: "GitHub Copilot" },
        { id: "anthropic", name: "Anthropic" },
      ],
    })
    await page.load()
    page.activate(page.selectable().find((row) => row.id === "providers-add"))
    // The page draws the picker itself: no host dialog call, so nothing replaces (unmounts) this page's dialog.
    expect(page.mode).toEqual({ kind: "pick-provider", cursor: 0 })

    const setup = await testRender(
      () => (
        <SettingsScreen context={fakeContext()} page={page} version={() => 0} active={() => true} onExit={() => {}} />
      ),
      { width: 90, height: 40 },
    )
    await setup.renderOnce()
    const frame = setup.captureCharFrame()
    expect(frame).toContain("Add a provider limit")
    expect(frame).toContain("GitHub Copilot")
    expect(frame).toContain("Anthropic")
    // The row list is replaced by the picker while the sub-mode is open.
    expect(frame).not.toContain("Units in flight")
  })
})

/** A config with a project entry that overrides the global one — what the "return to global" flow needs. */
const PROJECT_CONFIG: ConfigEntry[] = [
  {
    type: "document",
    path: "/g/opencode.json",
    info: { plugins: [{ package: "@syn7xx/opencode-dynamic-workflows", options: { notify: false } }] },
  },
  {
    type: "document",
    path: "/proj/.opencode/opencode.jsonc",
    info: { plugins: [{ package: "@syn7xx/opencode-dynamic-workflows", options: { maxConcurrentUnits: 2 } }] },
  },
] as unknown as ConfigEntry[]

describe("SettingsScreen sub-modes", () => {
  test("the return confirmation is drawn in place, and closing the dialog answers it 'no'", async () => {
    const deps = pageDeps(async () => PROJECT_CONFIG)
    const page = new SettingsPage(deps)
    await page.load()
    page.setScope("global")
    const answer = page.useGlobal()
    expect(page.mode.kind).toBe("confirm-return")

    const setup = await testRender(
      () => (
        <SettingsScreen context={fakeContext()} page={page} version={() => 0} active={() => true} onExit={() => {}} />
      ),
      { width: 90, height: 40 },
    )
    await setup.renderOnce()
    const frame = setup.captureCharFrame()
    expect(frame).toContain("Return to the global options?")
    // The row list is replaced by the question.
    expect(frame).not.toContain("Units in flight")

    // A host-side close (an overlay click) runs the dialog's onClose, not `onExit`: it must answer the question, or
    // the promise would leak and the stale question would resurface on the next open.
    page.closeMode()
    await expect(answer).resolves.toBeUndefined()
    expect(page.mode).toEqual({ kind: "browse" })
  })

  test("a second confirmation while one is pending is refused, not queued over it", async () => {
    const page = new SettingsPage(pageDeps(async () => PROJECT_CONFIG))
    await page.load()
    page.setScope("global")
    const first = page.useGlobal()
    // The second ask returns at once instead of overwriting the first caller's parked resolver.
    await expect(page.useGlobal()).resolves.toBeUndefined()
    page.answerReturn(true)
    await expect(first).resolves.toBeUndefined()
    expect(page.mode).toEqual({ kind: "browse" })
  })
})

describe("SettingsScreen keys", () => {
  test("no reload key: reopening the page is the way to re-read, so `r` is not bound", async () => {
    const layers: Layer[] = []
    const page = new SettingsPage(pageDeps())
    await page.load()
    const setup = await testRender(
      () => (
        <SettingsScreen
          context={fakeContext(layers)}
          page={page}
          version={() => 0}
          active={() => true}
          onExit={() => {}}
        />
      ),
      { width: 100, height: 44 },
    )
    await setup.renderOnce()
    const browsing = layers.find((layer) => layer.priority === 80)!
    expect(browsing.commands!.some((command) => command.bind === "r")).toBe(false)
    // The footer hint is gone with it.
    expect(setup.captureCharFrame()).not.toContain("r reload")
  })
})

describe("SettingsScreen sizing", () => {
  test("a narrow, tall terminal does not clip the list to the frame's width", async () => {
    // The height cap must come from the terminal height, not from any width measurement: at 40 columns a cap derived
    // from the width (~34 rows after the chrome) would cut the list before its last sections.
    const page = new SettingsPage(pageDeps())
    await page.load()
    const setup = await testRender(
      () => (
        <SettingsScreen context={fakeContext()} page={page} version={() => 0} active={() => true} onExit={() => {}} />
      ),
      { width: 40, height: 60 },
    )
    await setup.renderOnce()
    const frame = setup.captureCharFrame()
    // Rows from the first and the last sections are both on screen: nothing was clipped at the width.
    expect(frame).toContain("Units in flight")
    expect(frame).toContain("Steps per Unit")
    expect(frame).toContain("Run Gateway")
  })
})

describe("SettingsScreen follows the cursor", () => {
  test("on a short terminal the last row scrolls into view instead of staying below the fold", async () => {
    // A real signal, like the app's: the scroll effect hangs on `version`, so a constant would never re-run it.
    const [version, setVersion] = createSignal(0)
    const deps = pageDeps()
    const page = new SettingsPage({ ...deps, changed: () => setVersion((n) => n + 1) })
    await page.load()
    const view = () => (
      <SettingsScreen context={fakeContext()} page={page} version={version} active={() => true} onExit={() => {}} />
    )
    // 30 rows: the Limits card fits, the Gateway section does not — it starts below the fold.
    const setup = await testRender(view, { width: 100, height: 30 })
    await setup.renderOnce()
    expect(setup.captureCharFrame()).not.toContain("Run Gateway")

    // Select a row that only exists in the last section: the list must scroll to it.
    page.select("gateway.web")
    await setup.renderOnce()
    await setup.renderOnce()
    expect(setup.captureCharFrame()).toContain("Run Gateway")
  })
})

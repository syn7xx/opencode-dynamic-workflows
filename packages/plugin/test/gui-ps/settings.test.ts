import { describe, expect, test } from "bun:test"

import type { ServerLike } from "../../src/gui-ps/host"
import type { PluginContext } from "../../src/gui-ps/types"

/**
 * The settings page controller against a fake host. `@opencode/ui` is host-provided (external in
 * `build-gui-ps.ts`) and absent from `node_modules`, so it is mocked with throwaway node builders — the
 * controller's logic, not the node shapes, is what is under test. Red-to-green for the live-check findings:
 * typing must reach the draft and Save, a bogus number must block Save, a scope switch without edits must
 * carry the transfer patch, and `useGlobal` must delete the project entry only after the confirmation.
 */

// The node builders: every `ui.<something>(props, children)` call becomes a tagged plain object.
const builders = new Proxy(
  {},
  {
    get:
      (_target, name) =>
      (...args: unknown[]) => ({ node: String(name), args }),
  },
)
Bun.plugin({
  name: "ui-stub",
  target: "bun",
  setup(build) {
    build.module("@opencode/ui", () => ({ exports: { default: builders }, loader: "object" }))
  },
})

const { SettingsController, settingsEntries } = await import("../../src/gui-ps/settings")
type SettingsControllerType = InstanceType<typeof SettingsController>

/** Fake host editors, in creation order: `EDITOR_KEYS` (`NUMBER_KEYS` + `gateway.bind` + `gateway.allowedOrigins`) then the add-a-limit editor. */
const PORT_EDITOR = 5 // NUMBER_KEYS[5] is `gateway.port`
const EDITOR_COUNT = 10 // 7 NUMBER_KEYS + bind + allowedOrigins + add

type FakeEditor = {
  text: string
  ver: number
  Text: () => string
  SetText: (text: string) => void
  Version: () => number
}

function makeEditor(): FakeEditor {
  const editor: FakeEditor = {
    text: "",
    ver: 0,
    Text: () => editor.text,
    SetText: (text) => {
      editor.text = text
      editor.ver += 1
    },
    Version: () => editor.ver,
  }
  return editor
}

function harness(
  opts: { options?: Record<string, unknown>; confirm?: boolean; sourceSequence?: Record<string, unknown>[] } = {},
) {
  const saves: unknown[] = []
  const toasts: Array<{ title: string }> = []
  const editors: FakeEditor[] = []
  const configReads = { count: 0 }
  // The file entry's options per `GET /api/config` read: the sequence models a stale read during a save
  // (the debounced plugin reload still answers the pre-save options), the last entry repeats.
  const sequence = opts.sourceSequence ?? [opts.options ?? { maxConcurrentUnits: 3 }]
  const nextOptions = (): Record<string, unknown> => {
    configReads.count += 1
    return sequence.length > 1
      ? (sequence.shift() as Record<string, unknown>)
      : (sequence[0] as Record<string, unknown>)
  }
  const config = {
    inline: "ask",
    inlineCapabilities: true,
    startMode: "background",
    notify: true,
    maxConcurrentUnits: 3,
    maxConcurrentRuns: 2,
    askGraceMinutes: 0,
    providerConcurrency: {},
    retention: "keep",
    limits: { maxUnits: 8, maxItemsPerCall: 16, maxUnitSteps: 32 },
    gateway: { enabled: false, bind: "loopback", port: 4320, allowedOrigins: [], auth: "token", web: false },
  }
  const out = {
    config,
    defaults: config,
    inlineApproval: false,
    packageDir: "/plugins/dir",
    defaultFile: "/g/opencode.jsonc",
    globalDir: "/g",
    // The tests move the routed session by rewriting this — the config entry below derives from it,
    // the way both move together when the host answers from a new location.
    location: "/proj",
    projectConfig: true,
  }
  const ok = (output: unknown) => ({ ok: true, status: 200, json: { output }, text: "" })
  const ctx = {
    CreateEditor: () => {
      const editor = makeEditor()
      editors.push(editor)
      return editor
    },
    GetService(name: string): unknown {
      switch (name) {
        case "I18n":
          return { T: (key: string) => key }
        case "Models":
          return { List: () => [] }
        case "Toast":
          return { Show: (toast: { title: string }) => toasts.push(toast) }
        case "Dialog":
          return { ConfirmAsync: async () => opts.confirm ?? true }
        default:
          throw new Error(`unexpected service: ${name}`)
      }
    },
  }
  const server = {
    RpcAsync: async (_rpcId: string, method: string, input?: unknown) => {
      switch (method) {
        case "info":
          return ok({
            plugin: { name: "@syn7xx/opencode-dynamic-workflows", version: "1.2.3" },
            protocol: 1,
            opencode: "2.6.7",
            gateway: { url: null },
          })
        case "settings":
          return ok(out)
        case "saveSettings":
          saves.push(input)
          return ok({ ok: true })
        default:
          throw new Error(`unexpected rpc: ${method}`)
      }
    },
    RequestAsync: async (_method: string, path: string) => {
      if (path !== "/api/config") return { ok: false, status: 404, text: "" }
      return {
        ok: true,
        status: 200,
        text: "",
        json: {
          data: [
            {
              type: "document",
              path: `${out.location}/opencode.json`,
              info: { plugins: [{ package: "@syn7xx/opencode-dynamic-workflows", options: nextOptions() }] },
            },
          ],
        },
      }
    },
    OnEvent: () => ({ Connect: () => ({ Disconnect() {} }) }),
  }
  ;(globalThis as unknown as Record<string, unknown>).task ??= {
    delay: (_seconds: number, callback: () => void) => {
      setTimeout(callback, 0)
      return 0
    },
    signal: { addEventListener: () => {} },
  }
  const controller = new SettingsController({
    ctx: ctx as unknown as PluginContext,
    server: server as unknown as ServerLike,
    changed: () => {},
  })
  // `defineWindow` seeds this from the routed session before `load()` (init.ts); without it the page is
  // global-only (`canProject()` is false) and every scope expectation below would shift.
  controller.directory = "/proj"
  const view = { Memo: (_key: string, _version: string, build: () => unknown) => build() } as unknown as Parameters<
    SettingsControllerType["render"]
  >[0]
  /** A render plus the drift microtask. */
  const type = async () => {
    controller.render(view)
    await Bun.sleep(1)
  }
  return { controller, saves, toasts, editors, view, type, configReads, out }
}

describe("SettingsController", () => {
  test("typing reaches the draft and Save writes the diff patch; clearing resets", async () => {
    const { controller, saves, editors, type } = harness()
    await controller.load()
    expect(editors).toHaveLength(EDITOR_COUNT)
    expect(controller.scope).toBe("project")
    expect(controller.canSave).toBe(false)

    const port = editors[PORT_EDITOR]!
    port.SetText("6000")
    await type()
    expect(controller.canSave).toBe(true)
    await controller.save()
    expect(saves[0]).toEqual({ file: "/proj/opencode.json", patch: { "gateway.port": 6000 } })

    // An empty field means "reset": the key leaves the draft, Save turns off.
    port.SetText("")
    await type()
    expect(controller.canSave).toBe(false)
  })

  test("a toggle back to the shown value leaves no phantom key and no dirty", async () => {
    const { controller, type } = harness()
    await controller.load()
    // `gateway.web` is not in the file entry (shown from the effective config as false).
    controller.setOption("gateway.web", true)
    expect(controller.canSave).toBe(true)
    controller.setOption("gateway.web", false)
    expect(controller.canSave).toBe(false)
    expect(controller.canDiscard).toBe(false)
    void type
  })

  test("a bogus number marks the field invalid and blocks Save", async () => {
    const { controller, saves, editors, type } = harness()
    await controller.load()
    editors[PORT_EDITOR]!.SetText("0x10")
    await type()
    expect(controller.fieldInvalid("gateway.port")).toBe(true)
    expect(controller.canSave).toBe(false)
    await controller.save()
    expect(saves).toEqual([])
  })

  test("a scope switch without edits saves the transfer patch to the other file", async () => {
    const { controller, saves } = harness()
    await controller.load()
    controller.setScope("global")
    // No edits: dirty comes from the transfer alone — every explicit key of the project entry moves to the global file.
    expect(controller.canDiscard).toBe(true)
    await controller.save()
    expect(saves[0]).toEqual({ file: "/g/opencode.jsonc", patch: { maxConcurrentUnits: 3 } })
  })

  test("useGlobal removes the project entry only after the confirmation", async () => {
    const yes = harness({ confirm: true })
    await yes.controller.load()
    await yes.controller.useGlobal()
    expect(yes.saves[0]).toEqual({ file: "/proj/opencode.json", removeEntry: true })
    expect(yes.toasts.at(-1)?.title).toContain("settings.returned")

    const no = harness({ confirm: false })
    await no.controller.load()
    await no.controller.useGlobal()
    expect(no.saves).toEqual([])
  })

  test("a stale read during save never reaches the page: the retry lands on the fresh state", async () => {
    // First post-save read still answers the pre-save options (the plugin reload is debounced) — the page
    // must skip it instead of flipping the toggles back, then settle on the fresh one.
    const { controller, saves, configReads } = harness({
      sourceSequence: [
        { maxConcurrentUnits: 3, notify: true },
        { maxConcurrentUnits: 3, notify: false },
      ],
    })
    await controller.load()
    controller.setOption("notify", false)
    await controller.save()
    expect(configReads.count).toBeGreaterThanOrEqual(2)
    expect(saves[0]).toEqual({ file: "/proj/opencode.json", patch: { notify: false } })
    expect(controller.source?.options).toEqual({ maxConcurrentUnits: 3, notify: false })
    expect(controller.draft?.draft["notify"]).toBe(false)
    expect(controller.loading).toBe(false)
    expect(controller.error).toBeNull()
  })

  test("the runs card offers startMode: the row renders and picking sync saves the patch", async () => {
    const { controller, saves, view } = harness()
    await controller.load()
    const rowIds = (rendered: unknown): string[] => {
      const col = rendered as { args: [unknown, { node: string; args: unknown[] }[]] }
      const runs = col.args[1].find(
        (child) => child.node === "settingsList" && (child.args[0] as { title: string }).title === "settings.runs",
      ) as unknown as { args: [unknown, { args: [{ id: string }] }[]] }
      return runs.args[1].map((row) => row.args[0].id)
    }
    expect(rowIds(controller.render(view))).toContain("startMode")
    controller.setOption("startMode", "sync")
    expect(controller.draft?.draft["startMode"]).toBe("sync")
    expect(controller.canSave).toBe(true)
    await controller.save()
    expect(saves[0]).toEqual({ file: "/proj/opencode.json", patch: { startMode: "sync" } })
  })

  test("askGraceMinutes has a search entry (id = the key) and a row in the runs card", async () => {
    const t = (key: string) => key
    const entries = settingsEntries({ GetService: () => ({ T: t }) } as unknown as PluginContext, false, false)
    const entry = entries.find((e) => e.id === "askGraceMinutes")
    expect(entry?.title).toBe("settings.askGraceMinutes.title")
    expect(entry?.description).toBe("settings.askGraceMinutes.help")
    const { controller, view } = harness()
    await controller.load()
    const col = controller.render(view) as unknown as { args: [unknown, { node: string; args: unknown[] }[]] }
    const runs = col.args[1].find(
      (child) => child.node === "settingsList" && (child.args[0] as { title: string }).title === "settings.runs",
    ) as unknown as { args: [unknown, { args: [{ id: string }] }[]] }
    expect(runs.args[1].map((row) => row.args[0].id)).toContain("askGraceMinutes")
    expect(controller.draft?.draft["askGraceMinutes"]).toBeUndefined()
  })

  test("a provider limit edits inline: typing reaches the draft as a number", async () => {
    const { controller, editors, type } = harness({
      options: { maxConcurrentUnits: 3, providerConcurrency: { p1: 5 } },
    })
    await controller.load()
    // The nine setup editors plus one lazily created provider editor.
    const providerEditor = editors[10]!
    expect(providerEditor.Text()).toBe("5")
    providerEditor.SetText("7")
    await type()
    expect(controller.draft?.draft["providerConcurrency.p1"]).toBe(7)
    expect(controller.canSave).toBe(true)
    // Junk stays a string: the field marks invalid and Save stays off.
    providerEditor.SetText("0x10")
    await type()
    expect(controller.fieldInvalid("providerConcurrency.p1")).toBe(true)
    expect(controller.canSave).toBe(false)
  })

  test("the add-a-limit row rejects exponent-style junk like the field rows do", async () => {
    const { controller, editors } = harness({
      options: { maxConcurrentUnits: 3 },
    })
    await controller.load()
    controller.pickProvider("p1")
    // `Number("1e3")` is a valid integer — the old parser would have saved 1000; the digits-only rule must not.
    editors[9]!.SetText("1e3")
    controller.addProviderLimit()
    expect(controller.draft?.draft["providerConcurrency.p1"]).toBeUndefined()
    expect(controller.addProvider).toBe("p1")
  })

  test("a network-facing bind adds a warning row, and settings blocking Save are named", async () => {
    const { controller, view } = harness({
      options: { maxConcurrentUnits: "5", gateway: { bind: "lan", enabled: true } },
    })
    await controller.load()
    const rowIds = (rendered: unknown): string[] => {
      const col = rendered as { args: [unknown, { node: string; args: unknown[] }[]] }
      const gateway = col.args[1].find(
        (child) => child.node === "settingsList" && (child.args[0] as { title: string }).title === "settings.gateway",
      ) as unknown as { args: [unknown, { args: [{ id: string }] }[]] }
      return gateway.args[1].map((row) => row.args[0].id)
    }
    // The warning row sits after the bind row while the server is network-facing.
    expect(rowIds(controller.render(view))).toContain("gateway-bind-warning")
    controller.setOption("gateway.bind", "loopback")
    expect(rowIds(controller.render(view))).not.toContain("gateway-bind-warning")
    // A hand-edited junk value in the file (`"5"`) blocks Save — the hint sits in the actions stack above
    // its buttons (the slot the host updates instantly), width-capped so it cannot squeeze the header row.
    expect(controller.blockedKeys()).toEqual(["maxConcurrentUnits"])
    const actions = controller.renderActions(view) as unknown as {
      args: [unknown, { node: string; args: unknown[] }[]]
    }
    const hint = actions.args[1].find((child) => child.node === "text") as
      | { args: [string, Record<string, unknown>] }
      | undefined
    expect(hint?.args[0]).toBe("settings.saveBlocked")
    expect(hint?.args[1].maxW).toBe(460)
  })

  test("discarding after a scope flip returns the picker and clears the transfer", async () => {
    const { controller } = harness()
    await controller.load()
    expect(controller.scope).toBe("project")
    // Flipping the scope alone counts as an edit (a save would transfer the keys)…
    controller.setScope("global")
    expect(controller.canDiscard).toBe(true)
    // …so Discard must undo the flip itself, not just spin in place.
    controller.discard()
    expect(controller.scope).toBe("project")
    expect(controller.canDiscard).toBe(false)
    expect(controller.canSave).toBe(false)
  })

  test("a hand-picked scope survives a same-project reload but re-derives on a project change", async () => {
    const { controller, out, type } = harness()
    await controller.load()
    expect(controller.scope).toBe("project") // derived: the entry lives in the project file
    controller.setScope("global")
    await controller.load() // an unrelated same-project reload keeps the hand-picked scope…
    expect(controller.scope).toBe("global")
    // …but the routed session moving to another project must not carry the choice over: the picker
    // describes the new source again.
    controller.directory = "/other"
    out.location = "/other"
    await controller.load()
    expect(controller.scope).toBe("project")
    expect(controller.loadedScope).toBe("project")
    void type
  })

  test("discarding an unsaved provider removal restores its editor", async () => {
    const { controller } = harness({
      options: { maxConcurrentUnits: 3, providerConcurrency: { p1: 5 } },
    })
    await controller.load()
    controller.removeProvider("p1")
    expect(controller.draft?.draft["providerConcurrency.p1"]).toBeUndefined()
    controller.discard()
    // The key is back from `saved`, so its field editor must be back too — a provider row without an editor
    // renders as dead text instead of an editable field.
    expect(controller.draft?.draft["providerConcurrency.p1"]).toBe(5)
    const editor = controller.providerEditorFor("p1")
    expect(editor).toBeDefined()
    expect(editor!.Text()).toBe("5")
  })

  test("gateway off collapses the section to the status and the master toggle", async () => {
    const { controller, view, type } = harness()
    await controller.load()
    const rowIds = (rendered: unknown): string[] => {
      const col = rendered as { args: [unknown, { node: string; args: unknown[] }[]] }
      const gateway = col.args[1].find(
        (child) => child.node === "settingsList" && (child.args[0] as { title: string }).title === "settings.gateway",
      ) as unknown as { args: [unknown, { args: [{ id: string }] }[]] }
      return gateway.args[1].map((row) => row.args[0].id)
    }
    // The harness config ships `gateway.enabled: false`: with the server off the rest configures nothing.
    expect(rowIds(controller.render(view))).toEqual(["gateway-status", "gateway.enabled"])
    controller.setOption("gateway.enabled", true)
    await type()
    expect(rowIds(controller.render(view))).toEqual([
      "gateway-status",
      "gateway.enabled",
      "gateway.bind",
      "gateway.auth",
      "gateway.port",
      "gateway.allowedOrigins",
      "gateway.web",
    ])
  })
})

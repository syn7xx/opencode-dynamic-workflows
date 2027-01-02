/**
 * The TUI settings page controller (`src/tui/settings.ts`): the same option semantics as the desktop page — the
 * effective entry's options become the draft, an edit makes a diff patch, a save without a file entry transfers
 * every explicit key, a scope flip counts as an edit, blocked values keep Save off, and a stale read during a save
 * never reaches the page. No terminal is involved: `groups()`/`activate()` are pure reads of the controller state.
 */
import { describe, expect, test } from "bun:test"

import type { InfoOutput } from "../../src/protocol"
import type { SettingsOutput } from "../../src/protocol/settings"
import { SettingsPage, type SettingsDeps } from "../../src/tui/settings"
import type { WorkflowApi } from "../../src/ui/api"
import type { ConfigEntry } from "../../src/ui/settings-source"

const PKG = "@syn7xx/opencode-dynamic-workflows"
const DIR = "/work/project"
const GLOBAL_DIR = "/home/u/.config/opencode"
const GLOBAL_FILE = `${GLOBAL_DIR}/opencode.json`
const PROJECT_FILE = `${DIR}/.opencode/opencode.jsonc`

const INFO = {
  protocol: 1,
  plugin: { name: PKG, version: "0.0.0" },
  opencode: "2.6.0",
  location: DIR,
  capabilities: [],
  limits: { maxUnits: 100, maxItemsPerCall: 100, maxUnitSteps: 100 },
  gateway: { url: null, web: false },
} as unknown as InfoOutput

/** The defaults, as `settings()` would answer them (the page only reads them through the effective config). */
const PLUGIN_CONFIG = {
  inline: "ask",
  inlineCapabilities: true,
  notify: true,
  startMode: "background",
  maxConcurrentUnits: 5,
  maxConcurrentRuns: 5,
  askGraceMinutes: 0,
  providerConcurrency: {},
  retention: "keep",
  limits: { maxUnits: 200, maxItemsPerCall: 2_000, maxUnitSteps: 500 },
  gateway: { enabled: true, bind: "loopback", port: 4320, allowedOrigins: [], auth: "token", web: true },
} as const

function settingsOut(overrides: Partial<SettingsOutput> = {}): SettingsOutput {
  return {
    config: { ...PLUGIN_CONFIG },
    defaults: { ...PLUGIN_CONFIG },
    inlineApproval: false,
    packageDir: "/repo/packages/plugin",
    defaultFile: `${GLOBAL_DIR}/opencode.jsonc`,
    globalDir: GLOBAL_DIR,
    location: DIR,
    projectConfig: true,
    ...overrides,
  } as unknown as SettingsOutput
}

/** A document entry carrying the plugin as an object with `options`. */
function doc(path: string, options: Record<string, unknown> = {}): ConfigEntry {
  return { type: "document", path, info: { plugins: [{ package: PKG, options }] } } as unknown as ConfigEntry
}

interface Save {
  file: string
  patch?: Record<string, unknown>
  removeEntry?: boolean
}

interface Harness {
  page: SettingsPage
  saves: Save[]
  toasts: { message: string; variant?: string }[]
  resets: () => number
  /** Replaces what `GET /api/config` answers from now on. */
  setEntries: (entries: ConfigEntry[]) => void
}

function harness(
  opts: {
    /** The options the first read answers, as one global entry. */
    options?: Record<string, unknown>
    entries?: ConfigEntry[]
    out?: Partial<SettingsOutput>
    /** The options each `GET /api/config` read answers; the last one repeats (a stale read repeats the pre-save value). */
    sequence?: Record<string, unknown>[]
    onSaved?: () => void
    reloadLocations?: () => Promise<void>
  } = {},
): Harness {
  const saves: Save[] = []
  const toasts: { message: string; variant?: string }[] = []
  let resets = 0
  let entries = opts.entries ?? [doc(GLOBAL_FILE, opts.options ?? { notify: false, maxConcurrentUnits: 3 })]
  const sequence = opts.sequence ? [...opts.sequence] : null
  const api = {
    info: async () => INFO,
    settings: async () => settingsOut(opts.out),
    saveSettings: async (input: Save) => {
      saves.push(input)
      // Reflect the write the way the file would: a reload must answer the saved options.
      const target = input.file
      const existing = entries.find((entry) => entry.path === target)
      const patched = applyPatch(existing ? optionsOf(existing) : {}, input.patch ?? {})
      const next = doc(target, patched)
      entries = [...entries.filter((entry) => entry.path !== target), ...(input.removeEntry ? [] : [next])]
      return { ok: true as const }
    },
    resetInlineApproval: async () => {
      resets += 1
      return { ok: true as const }
    },
  } as unknown as WorkflowApi
  const deps: SettingsDeps = {
    api,
    config: async () => {
      if (sequence) {
        const next = sequence.length > 1 ? sequence.shift()! : sequence[0]!
        entries = [doc(GLOBAL_FILE, next)]
      }
      return entries
    },
    providers: async () => [
      { id: "github-copilot", name: "GitHub Copilot" },
      { id: "anthropic", name: "Anthropic" },
    ],
    directory: DIR,
    toast: (message, variant) => toasts.push({ message, ...(variant ? { variant } : {}) }),
    changed: () => {},
    sleep: async () => {},
    onSaved: opts.onSaved ?? (() => {}),
    reloadLocations: opts.reloadLocations ?? (async () => {}),
  }
  return {
    page: new SettingsPage(deps),
    saves,
    toasts,
    resets: () => resets,
    setEntries: (next) => {
      entries = next
    },
  }
}

/** The `options` of a document entry's plugin record. */
function optionsOf(entry: ConfigEntry): Record<string, unknown> {
  const plugin = (entry.info?.plugins ?? []).find(
    (candidate) => typeof candidate === "object" && candidate.package === PKG,
  )
  return typeof plugin === "object" && plugin !== null ? { ...plugin.options } : {}
}

/** Apply a flat dotted patch onto nested options, `null` deleting the key — what the real file write yields. */
function applyPatch(options: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...options }
  for (const [key, value] of Object.entries(patch)) {
    const [head, ...rest] = key.split(".")
    if (rest.length === 0) {
      if (value === null) delete out[head!]
      else out[head!] = value
      continue
    }
    const nested = { ...(out[head!] as Record<string, unknown> | undefined) }
    if (value === null) delete nested[rest.join(".")]
    else nested[rest.join(".")] = value
    out[head!] = nested
  }
  return out
}

/** The selectable row with this id, from the page's current groups. */
function rowOf(page: SettingsPage, id: string) {
  for (const group of page.groups()) for (const row of group.rows) if (row.id === id) return row
  throw new Error(`no row ${id}`)
}

/** Every row id the page currently draws, in order. */
function ids(page: SettingsPage): string[] {
  return page.groups().flatMap((group) => group.rows.map((row) => row.id))
}

describe("SettingsPage", () => {
  test("loads the effective entry as the draft and shows where it is saved", async () => {
    const h = harness()
    await h.page.load()
    expect(h.page.error).toBeNull()
    expect(h.page.scope).toBe("global")
    expect(h.page.draft?.saved).toEqual({ notify: false, maxConcurrentUnits: 3 })
    // A key the entry omits shows the effective default.
    expect(rowOf(h.page, "maxConcurrentRuns").value).toBe("5")
    expect(rowOf(h.page, "notify").value).toBe("off")
    expect(rowOf(h.page, "inline").value).toBe("Ask")
    expect(h.page.target()).toEqual({ file: GLOBAL_FILE, editable: true })
  })

  test("a switch edit becomes a diff patch on save", async () => {
    const h = harness()
    await h.page.load()
    expect(h.page.canSave).toBe(false)
    const notify = rowOf(h.page, "notify")
    h.page.select(notify.id)
    h.page.activate(notify)
    expect(h.page.canSave).toBe(true)
    await h.page.save()
    expect(h.saves).toEqual([{ file: GLOBAL_FILE, patch: { notify: true } }])
    expect(h.toasts.at(-1)?.variant).toBe("success")
  })

  test("the startMode select sits in Runs and saves a sync patch", async () => {
    const h = harness()
    await h.page.load()
    // A select in the Runs group, titled like the desktop page, showing the effective default.
    const runs = h.page.groups().find((group) => group.title === "Runs")
    const startMode = runs?.rows.find((row) => row.id === "startMode")
    expect(startMode?.kind).toBe("select")
    expect(startMode?.title).toBe("Workflow start mode")
    expect(startMode?.value).toBe("Background")
    // Enter cycles to "sync": the edit lands in the draft, and Save writes it as a flat patch key.
    h.page.activate(startMode)
    expect(h.page.draft?.draft["startMode"]).toBe("sync")
    expect(rowOf(h.page, "startMode").value).toBe("Wait for completion")
    expect(h.page.canSave).toBe(true)
    await h.page.save()
    expect(h.saves.at(-1)?.patch).toEqual({ startMode: "sync" })
  })

  test("askGraceMinutes is a text row in Runs; 0 shows as off and digits parse", async () => {
    const h = harness()
    await h.page.load()
    const runs = h.page.groups().find((group) => group.title === "Runs")
    const row = runs?.rows.find((r) => r.id === "askGraceMinutes")
    expect(row?.kind).toBe("text")
    expect(row?.title).toBe("Ask grace minutes")
    expect(row?.value).toBe("0")
    h.page.setText("askGraceMinutes", "10")
    expect(h.page.draft?.draft["askGraceMinutes"]).toBe(10)
    expect(h.page.canSave).toBe(true)
    h.page.setText("askGraceMinutes", "1441")
    expect(h.page.canSave).toBe(false)
    h.page.setText("askGraceMinutes", "1440")
    expect(h.page.canSave).toBe(true)
    await h.page.save()
    expect(h.saves.at(-1)?.patch).toEqual({ askGraceMinutes: 1440 })
  })

  test("an edit that returns to the shown value leaves no phantom key", async () => {
    const h = harness()
    await h.page.load()
    // `maxConcurrentRuns` is not in the entry and shows the effective 5: setting 5 explicitly must stay unset.
    h.page.setOption("maxConcurrentRuns", 5)
    expect(h.page.canSave).toBe(false)
    h.page.setOption("maxConcurrentRuns", 7)
    expect(h.page.canSave).toBe(true)
  })

  test("a text edit parses digits; junk blocks Save and is named in the hint", async () => {
    const h = harness()
    await h.page.load()
    h.page.setText("limits.maxUnitSteps", "1e3")
    expect(h.page.canSave).toBe(false)
    expect(h.page.blockedKeys()).toEqual(["limits.maxUnitSteps"])
    expect(h.page.blockedTitle("limits.maxUnitSteps")).toBe("Steps per Unit")
    h.page.setText("limits.maxUnitSteps", "900")
    expect(h.page.blockedKeys()).toEqual([])
    expect(h.page.canSave).toBe(true)
    await h.page.save()
    expect(h.saves.at(-1)?.patch).toEqual({ "limits.maxUnitSteps": 900 })
  })

  test("an empty field resets an explicit key through the patch's null", async () => {
    const h = harness()
    await h.page.load()
    h.page.setText("maxConcurrentUnits", "")
    expect(h.page.canSave).toBe(true)
    await h.page.save()
    expect(h.saves.at(-1)?.patch).toEqual({ maxConcurrentUnits: null })
  })

  test("allowedOrigins round-trip through a single-line field: shown comma-separated, parsed back as a list", async () => {
    const h = harness({ entries: [doc(GLOBAL_FILE, { gateway: { allowedOrigins: ["https://a.example"] } })] })
    await h.page.load()
    // The row shows a comma-joined string a single-line input can hold (newlines would be stripped).
    expect(rowOf(h.page, "gateway.allowedOrigins").value).toBe("https://a.example")
    // Adding a second origin in the same field yields two list items, not one corrupt string.
    h.page.setText("gateway.allowedOrigins", "https://a.example, https://b.example")
    await h.page.save()
    expect(h.saves.at(-1)?.patch).toEqual({
      "gateway.allowedOrigins": ["https://a.example", "https://b.example"],
    })
  })

  test("allowedOrigins split on lines and commas", async () => {
    const h = harness()
    await h.page.load()
    h.page.setText("gateway.allowedOrigins", "https://a.example\nhttps://b.example, https://c.example")
    await h.page.save()
    expect(h.saves.at(-1)?.patch).toEqual({
      "gateway.allowedOrigins": ["https://a.example", "https://b.example", "https://c.example"],
    })
  })

  test("the scope row flips the scope on Enter (the row drives setScope)", async () => {
    const h = harness()
    await h.page.load()
    expect(h.page.scope).toBe("global")
    const scope = rowOf(h.page, "scope")
    expect(scope.kind).toBe("select")
    // Enter on the row flips the scope — a select with no draft key, so the row's action is what moves it.
    h.page.activate(scope)
    expect(h.page.scope).toBe("project")
    // Left/right also flips it.
    h.page.cycleRow(rowOf(h.page, "scope"), 1)
    expect(h.page.scope).toBe("global")
    // The scope is a real edit: Save transfers the explicit keys into the project file.
    h.page.activate(rowOf(h.page, "scope"))
    expect(h.page.canSave).toBe(true)
  })

  test("the cursor stays in range when the gateway section collapses", async () => {
    const h = harness()
    await h.page.load()
    // Put the cursor on the last selectable row, then turn the gateway off: the port/origins/web rows vanish.
    h.page.select("gateway.web")
    expect(h.page.current()?.id).toBe("gateway.web")
    h.page.setOption("gateway.enabled", false)
    expect(h.page.cursor).toBeLessThan(h.page.selectable().length)
    expect(h.page.current()).toBeDefined()
  })

  test("a scope flip transfers every explicit key when the project file has no entry yet", async () => {
    const h = harness()
    await h.page.load()
    h.page.setScope("project")
    // The project file does not exist yet: the save creates it with the whole explicit entry.
    expect(h.page.target()).toEqual({ file: PROJECT_FILE, editable: true })
    expect(h.page.canSave).toBe(true)
    await h.page.save()
    expect(h.saves.at(-1)).toEqual({ file: PROJECT_FILE, patch: { notify: false, maxConcurrentUnits: 3 } })
  })

  test("return to global asks in-page and is a no-op when declined", async () => {
    const h = harness({
      entries: [doc(GLOBAL_FILE, { notify: false }), doc(PROJECT_FILE, { maxConcurrentUnits: 2 })],
    })
    await h.page.load()
    h.page.setScope("global")
    const answer = h.page.useGlobal()
    // The host's own confirm dialog would replace this page's dialog, so the page draws the question itself.
    expect(h.page.mode).toEqual({ kind: "confirm-return", file: PROJECT_FILE })
    h.page.answerReturn(false)
    await answer
    expect(h.page.mode).toEqual({ kind: "browse" })
    expect(h.saves).toEqual([])
  })

  test("return to global removes the entry once confirmed in-page", async () => {
    const h = harness({
      entries: [doc(GLOBAL_FILE, { notify: false }), doc(PROJECT_FILE, { maxConcurrentUnits: 2 })],
    })
    await h.page.load()
    h.page.setScope("global")
    const answer = h.page.useGlobal()
    h.page.answerReturn(true)
    await answer
    expect(h.saves.at(-1)).toEqual({ file: PROJECT_FILE, removeEntry: true })
  })

  test("a failed reset keeps the page consistent and reports the error", async () => {
    const h = harness({ out: { inlineApproval: true } })
    await h.page.load()
    const deps = (h.page as unknown as { tui: SettingsDeps }).tui
    deps.api = {
      ...deps.api,
      resetInlineApproval: async () => {
        throw new Error("boom")
      },
    } as unknown as WorkflowApi
    h.page.activate(rowOf(h.page, "inline-approval"))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(h.toasts.at(-1)).toEqual({ message: "Not reset: boom", variant: "error" })
    expect(h.page.saving).toBe(false)
  })

  test("discard rewinds both the draft and a scope flip", async () => {
    const h = harness()
    await h.page.load()
    h.page.activate(rowOf(h.page, "notify"))
    h.page.setScope("project")
    expect(h.page.canDiscard).toBe(true)
    h.page.discard()
    expect(h.page.canDiscard).toBe(false)
    expect(h.page.scope).toBe("global")
  })

  test("a project entry wins and the global scope offers the return-to-global action", async () => {
    const h = harness({
      entries: [doc(GLOBAL_FILE, { notify: false }), doc(PROJECT_FILE, { maxConcurrentUnits: 2 })],
    })
    await h.page.load()
    expect(h.page.source?.scope).toBe("project")
    expect(h.page.scope).toBe("project")
    // Looking at the global scope while a project entry overrides it offers the action, which removes the entry.
    h.page.setScope("global")
    expect(rowOf(h.page, "overridden").kind).toBe("action")
    const answer = h.page.useGlobal()
    h.page.answerReturn(true)
    await answer
    expect(h.saves.at(-1)).toEqual({ file: PROJECT_FILE, removeEntry: true })
  })

  test("a stale read during a save never lands on the page", async () => {
    const h = harness({
      options: { notify: false, maxConcurrentUnits: 3 },
      // The reads after the write still answer the pre-save options first; the third sees the new value.
      sequence: [
        { notify: false, maxConcurrentUnits: 3 },
        { notify: false, maxConcurrentUnits: 3 },
        { notify: false, maxConcurrentUnits: 8 },
      ],
    })
    await h.page.load()
    h.page.startEditing("maxConcurrentUnits")
    h.page.stopEditing("8")
    await h.page.save()
    expect(h.saves).toHaveLength(1)
    // Stale reads were skipped; the applied read is the one carrying the saved value.
    expect(h.page.draft?.saved).toEqual({ notify: false, maxConcurrentUnits: 8 })
    expect(h.page.saving).toBe(false)
  })

  test("OPENCODE_CONFIG_CONTENT blocks saving", async () => {
    const h = harness()
    // A path-less document mentioning the plugin is env content and overrides every file entry.
    h.setEntries([{ type: "document", info: { plugins: [PKG] } } as unknown as ConfigEntry])
    await h.page.load()
    expect(h.page.envContent).toBe(true)
    h.page.setOption("notify", false)
    expect(h.page.canSave).toBe(false)
  })

  test("provider limits: pick a provider and type its limit in-page, validate, remove", async () => {
    const h = harness()
    await h.page.load()
    // The add row opens the page's own picker (the host's select/prompt dialogs would replace this page's dialog).
    h.page.activate(rowOf(h.page, "providers-add"))
    expect(h.page.mode).toEqual({ kind: "pick-provider", cursor: 0 })
    h.page.movePicker(1)
    h.page.movePicker(-1)
    h.page.pickProvider()
    expect(h.page.mode).toEqual({ kind: "provider-limit", id: "github-copilot", text: "" })
    h.page.setPromptText("0")
    h.page.submitPrompt()
    // Zero is not a limit: the prompt stays open and the rejected text is marked (not a silent no-op).
    expect(h.page.mode).toEqual({ kind: "provider-limit", id: "github-copilot", text: "0", rejected: true })
    h.page.setPromptText("0")
    expect(h.page.mode).toMatchObject({ rejected: false })
    h.page.setPromptText("4")
    h.page.submitPrompt()
    expect(h.page.mode).toEqual({ kind: "browse" })
    expect(rowOf(h.page, "provider-github-copilot").value).toBe("4")
    h.page.setText("providerConcurrency.github-copilot", "x")
    expect(h.page.blockedTitle("providerConcurrency.github-copilot")).toBe("Provider limits: GitHub Copilot")
    h.page.setText("providerConcurrency.github-copilot", "4")
    await h.page.save()
    expect(h.saves.at(-1)?.patch).toEqual({ "providerConcurrency.github-copilot": 4 })
    h.page.removeProviderLimit("github-copilot")
    expect(h.page.canSave).toBe(true)
    await h.page.save()
    expect(h.saves.at(-1)?.patch).toEqual({ "providerConcurrency.github-copilot": null })
  })

  test("the gateway section collapses when the server is off and warns about a network bind", async () => {
    const h = harness({ entries: [doc(GLOBAL_FILE, { gateway: { enabled: false } })] })
    await h.page.load()
    expect(ids(h.page)).toContain("gateway.enabled")
    expect(ids(h.page)).not.toContain("gateway.port")
    h.page.activate(rowOf(h.page, "gateway.enabled"))
    expect(ids(h.page)).toContain("gateway.port")
    // A network-facing bind adds the warning row.
    h.page.setText("gateway.bind", "0.0.0.0")
    expect(ids(h.page)).toContain("gateway-bind-warning")
  })

  test("a save that was reloaded applies at once, so its toast does not promise a restart", async () => {
    const h = harness({ reloadLocations: async () => {} })
    await h.page.load()
    h.page.setText("gateway.port", "4400")
    await h.page.save()
    // The reload that applies the save also cancels pending permissions and forms in every location — the toast says so.
    expect(h.toasts.at(-1)?.message).toContain("Options saved.")
    expect(h.toasts.at(-1)?.message).toContain("cancelled")
  })

  test("a save nobody reloads (a surface without the client) still says the restart is needed", async () => {
    // No `reloadLocations`: the desktop page cannot ask the host to rebuild, so the gateway option waits for a restart.
    const h = harness()
    await h.page.load()
    h.page.setText("gateway.port", "4400")
    const deps = (h.page as unknown as { tui: { reloadLocations?: () => Promise<void> } }).tui
    delete deps.reloadLocations
    await h.page.save()
    expect(h.toasts.at(-1)?.message).toMatch(/restart/)
  })

  test("reset approval calls the RPC and reloads", async () => {
    const h = harness({ out: { inlineApproval: true } })
    await h.page.load()
    h.page.activate(rowOf(h.page, "inline-approval"))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(h.resets()).toBe(1)
  })

  test("a failed save keeps the draft and reports the protocol message", async () => {
    const h = harness()
    await h.page.load()
    const deps = (h.page as unknown as { tui: SettingsDeps }).tui
    deps.api = {
      ...deps.api,
      saveSettings: async () => {
        throw { data: { message: "the file is not editable" } }
      },
    } as unknown as WorkflowApi
    h.page.setOption("notify", true)
    await h.page.save()
    expect(h.toasts.at(-1)).toEqual({ message: "Not saved: the file is not editable", variant: "error" })
    expect(h.page.draft?.dirty()).toBe(true)
    expect(h.page.saving).toBe(false)
  })

  test("the cursor walks only selectable rows, wrapping", async () => {
    const h = harness()
    await h.page.load()
    const count = h.page.selectable().length
    h.page.move(-1)
    expect(h.page.cursor).toBe(count - 1)
    h.page.move(1)
    expect(h.page.cursor).toBe(0)
    // An action row (the return-to-global link) is not drawn without an override, and info rows never take the cursor.
    expect(h.page.selectable().some((row) => row.kind === "info")).toBe(false)
  })

  test("moving skips a disabled action row instead of parking the cursor on a silent Enter", async () => {
    const h = harness({ out: { inlineApproval: true } })
    await h.page.load()
    // Pretend a save is in flight: the reset-approval action row is disabled.
    h.page.saving = true
    const rows = h.page.selectable()
    const resetIndex = rows.findIndex((row) => row.id === "inline-approval")
    expect(resetIndex).toBeGreaterThanOrEqual(0)
    expect(rows[resetIndex]?.disabled).toBe(true)
    // Step onto the row just before it, then move down: it must skip past the disabled row.
    h.page.select(resetIndex > 0 ? rows[resetIndex - 1]!.id : rows[0]!.id)
    h.page.move(1)
    expect(h.page.selectable()[h.page.cursor]?.disabled).not.toBe(true)
    h.page.saving = false
  })
})

describe("SettingsPage review follow-ups", () => {
  test("an emptied field shows the pending removal instead of snapping back to the file's value", async () => {
    const h = harness({ options: { maxConcurrentUnits: 3 } })
    await h.page.load()
    expect(rowOf(h.page, "maxConcurrentUnits").value).toBe("3")
    // Clearing the field deletes the key from the draft: Save will remove it, so the row must not show "3" again.
    h.page.setText("maxConcurrentUnits", "")
    expect(rowOf(h.page, "maxConcurrentUnits").value).toBe("")
    expect(rowOf(h.page, "maxConcurrentUnits").invalid).toBe(false)
    expect(h.page.canSave).toBe(true)
  })

  test("a host-side close drops an open text field, so a reopened page starts in browse mode", async () => {
    const h = harness()
    await h.page.load()
    h.page.startEditing("maxConcurrentUnits")
    expect(h.page.editing).toBe("maxConcurrentUnits")
    h.page.closeMode()
    expect(h.page.editing).toBeNull()
    expect(h.page.mode).toEqual({ kind: "browse" })
  })

  test("a successful save hands control to the host, which closes the page", async () => {
    let closed = 0
    const h = harness({ onSaved: () => (closed += 1) })
    await h.page.load()
    h.page.setOption("maxConcurrentUnits", 7)
    await h.page.save()
    expect(closed).toBe(1)
    // The re-read still ran: this instance is not left holding the pre-save snapshot.
    expect(h.page.canSave).toBe(false)
  })
})

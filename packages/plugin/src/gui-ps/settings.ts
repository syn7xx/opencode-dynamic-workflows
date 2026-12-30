/**
 * The desktop Settings › Workflows page: state controller and views. Registered from `./init.ts` with
 * `ctx.AddSettingsPage`; the same module builds the page's search index entries.
 *
 * State loads from the workflow RPC (`api.info`/`api.settings`), the server's config entries
 * (`GET /api/config` → `configSource`) and the host's model catalog (`Models.List`). The scope switch picks
 * which `opencode.json(c)` a save writes (`settingsTarget`); the draft (`SettingsDraft`) carries the edits and
 * the save patch. Every load and action runs from an async handler — `…Async` never happens in a render: a
 * render only reads state and schedules the fields' text sync (the host editors own their text) on a microtask.
 */
import ui from "@opencode/ui"

import type { InfoOutput } from "../protocol"
import type { SettingsOutput } from "../protocol/settings"
import { errorText } from "../ui/api"
import { isIp, isValidValue, sameValue, SettingsDraft, type OptionPatch, type OptionValue } from "../ui/settings-draft"
import {
  configSource,
  samePath,
  settingsTarget,
  type ConfigEntry,
  type MatchContext,
  type SaveTarget,
  type SourceRef,
} from "../ui/settings-source"
import { toneColor } from "./format"
import { createApi, type ServerLike } from "./host"
import { t } from "./i18n"
import type { PluginContext } from "./types"

/** What the page needs from the window: the host context, the RPC adapter and the redraw fan-out. */
export interface SettingsDeps {
  readonly ctx: PluginContext
  readonly server: ServerLike
  /** The window's change fan-out (the panel loop's `changed`: signal fire plus contributions' `Refresh`). */
  readonly changed: () => void
}

/** The options a text host-editor edits, by draft key (created once, in `defineWindow`). */
const NUMBER_KEYS = [
  "maxConcurrentUnits",
  "maxConcurrentRuns",
  "limits.maxUnits",
  "limits.maxItemsPerCall",
  "limits.maxUnitSteps",
  "gateway.port",
] as const
const EDITOR_KEYS = [...NUMBER_KEYS, "gateway.bind", "gateway.allowedOrigins"] as const

/** Saving reloads the plugin (OpenCode restarts it on a config change), so the reads after a save retry. */
const SAVE_RETRIES = 5
const SAVE_RETRY_SECONDS = 0.5

const MUTED = Object.freeze({ color: "text-weak" as const, size: 12 })
const WARN = Object.freeze({ color: "status-warning" as const, size: 12 })
const FIELD_W = Object.freeze({ w: 160 })

/** Whether a freshly read source reflects an in-flight save: the target file carries our entry (or no longer does
 * after a removal) and every patched key shows its new value. The plugin's config update is debounced, so a read
 * right after a write can still answer the PRE-save config — applying it would flip the controls back mid-save. */
function matchesExpectation(
  source: SourceRef | null,
  e: { file: string; patch: OptionPatch; removeEntry: boolean },
): boolean {
  if (e.removeEntry) return source?.path !== e.file
  if (source === null || source.path !== e.file) return false
  const saved = new SettingsDraft(source.options).saved
  for (const [key, value] of Object.entries(e.patch)) {
    if (value === null) {
      if (key in saved) return false
    } else if (!sameValue(saved[key], value)) return false
  }
  return true
}

/** One `ui.settingsRow`. `id` is the row's search id, `key` the catalog keys (`settings.<key>.title/.help`). */
function row(
  ctx: PluginContext,
  id: string,
  key: string,
  control: UiNode,
  args?: Record<string, string | number>,
): UiNode[] {
  return [
    ui.settingsRow(
      {
        id,
        title: t(ctx, `settings.${key}.title`),
        description: t(ctx, `settings.${key}.help`, args),
      },
      control,
    ),
  ]
}

function card(title: string, rows: UiNode[]): UiNode {
  return ui.settingsList({ title }, rows)
}

/** The `Server` host service, narrowed to what the page reads (`flows.ts` carries the wider set). */
interface ServerRequests {
  RequestAsync<T = unknown>(
    method: "GET" | "POST" | "DELETE" | "PATCH" | "PUT",
    path: string,
    body?: unknown,
    options?: { directory?: string },
  ): Promise<{ ok: boolean; status: number; json?: T; text: string; error?: string }>
}

/** The host catalog's providers, id → display name, in first-seen order. */
function providersOf(ctx: PluginContext): { id: string; name: string }[] {
  const seen = new Map<string, string>()
  for (const model of ctx.GetService("Models").List())
    if (!seen.has(model.providerId)) seen.set(model.providerId, model.providerName ?? model.providerId)
  return [...seen].map(([id, name]) => ({ id, name }))
}

/**
 * The page's search index: one entry per settings row, its `id` equal to the row's `ui.settingsRow` id. `inlineApproval`
 * must mirror the row's render condition (`this.out?.inlineApproval`) — an entry for a row that is not drawn cannot be
 * scrolled to.
 */
export function settingsEntries(ctx: PluginContext, inlineApproval: boolean, gateway: boolean): SettingEntry[] {
  const entry = (id: string, key: string, keywords: string): SettingEntry => ({
    id,
    title: t(ctx, `settings.${key}.title`),
    description: t(ctx, `settings.${key}.help`),
    keywords,
  })
  return [
    entry("inline", "inline", "inline model-written ask allow deny"),
    entry("inlineCapabilities", "inlineCapabilities", "inline capabilities ctx fetch file shell"),
    entry("notify", "notify", "notify notification background run"),
    entry("retention", "retention", "retention cleanup unit sessions delete keep"),
    ...(inlineApproval
      ? [entry("inline-approval", "inlineApproval", "inline always this project approval reset")]
      : []),
    entry("maxConcurrentUnits", "maxConcurrentUnits", "units in flight concurrency limit"),
    entry("maxConcurrentRuns", "maxConcurrentRuns", "runs parallel concurrency limit"),
    entry("limits.maxUnits", "limits.maxUnits", "units per run hard limit"),
    entry("limits.maxItemsPerCall", "limits.maxItemsPerCall", "items per call parallel pipeline limit"),
    entry("limits.maxUnitSteps", "limits.maxUnitSteps", "unit steps model requests limit"),
    entry("gateway-status", "gateway.status", "gateway status address url"),
    entry("gateway.enabled", "gateway.enabled", "gateway enabled off"),
    // The rest configure a server that only exists while it is enabled — they mirror the rows.
    ...(gateway
      ? [
          entry("gateway.bind", "gateway.bind", "gateway bind loopback lan tailscale ip"),
          entry("gateway.port", "gateway.port", "gateway port"),
          entry("gateway.auth", "gateway.auth", "gateway auth token"),
          entry("gateway.allowedOrigins", "gateway.allowedOrigins", "gateway origins cors csrf browser"),
          entry("gateway.web", "gateway.web", "gateway web app serve"),
        ]
      : []),
  ]
}

export class SettingsController {
  /** True between a load's start and its first state application. */
  loading = false
  /** The last failed load, save or reset, as a readable message. */
  error: string | null = null
  info: InfoOutput | null = null
  out: SettingsOutput | null = null
  /** `GET /api/config` entries, lowest → highest — the source of `source` and of file existence. */
  entries: ConfigEntry[] = []
  /** The effective file entry (`configSource`); null when none applies or env content overrides it. */
  source: SourceRef | null = null
  envContent = false
  /** The host catalog's providers, for the add-a-limit row. */
  providers: { id: string; name: string }[] = []
  /**
   * The last routed session's directory — kept while `undefined`, because Settings detaches the routed session
   * when it opens and the page must keep showing the project it was opened from.
   */
  directory: string | undefined
  scope: "global" | "project" = "global"
  /** The scope the page loaded with — what Discard returns the picker to (a scope flip counts as an edit). */
  loadedScope: "global" | "project" = "global"
  /** The person moved the scope switch by hand: loads keep the choice (an unrelated reload must not snap the picker back), until a save settles the real source or Discard rewinds it. */
  private scopeChosen = false
  /** The directory the last applied load served — detects the routed session moving to another project: a hand-picked scope must not hop projects with it. */
  private loadedDirectory: string | undefined
  draft: SettingsDraft | null = null
  /** The provider picked in the add-a-limit row. */
  addProvider: string | null = null
  /** The bind picker is in "IP address" mode: the field shows even while the draft holds no IP yet. */
  private bindIpMode = false
  /** A save/reset/reload is in flight: actions show a spinner and stay disabled until the page settles. */
  saving = false
  /** What the in-flight save expects the next read to show; stale reads (the debounced plugin reload) never reach the page. */
  private expectation: { file: string; patch: OptionPatch; removeEntry: boolean } | null = null
  /** The last `load()` was skipped as stale (only possible while `saving`). */
  private stale = false
  /** Bumped on every state change; a render reads it in its memo key. */
  version = 0

  /** The fields' editors, created once (a render must not call `CreateEditor`). */
  private readonly editors = new Map<string, Editor>()
  private readonly addEditor: Editor
  /** Per-provider limit editors, by provider id — created lazily outside renders, in sorted order (see `syncProviderEditors`). */
  private readonly providerEditors = new Map<string, Editor>()
  /** The text each editor's draft value was last applied from — typing drifts from it. */
  private readonly synced = new Map<string, string>()
  private readonly providerSynced = new Map<string, string>()
  private addSynced = ""
  private driftQueued = false

  constructor(private readonly deps: SettingsDeps) {
    for (const key of EDITOR_KEYS) this.editors.set(key, deps.ctx.CreateEditor())
    this.addEditor = deps.ctx.CreateEditor()
    // No cross-reload hydration on purpose: a snapshot of the last `load()` shows pre-save values until the
    // fresh read lands — toggles visibly flip back mid-save. The page restarts from a loader instead, and
    // the scroll-position problem needs a host-side fix, not stale state.
  }

  // -------------------------------------------------------------------------------------------------------------
  // State changes (async handlers and host events only — never a render)
  // -------------------------------------------------------------------------------------------------------------

  private changed(): void {
    this.version += 1
    this.deps.changed()
  }

  private toast(title: string, description?: string, variant?: ToastVariant): void {
    this.deps.ctx
      .GetService("Toast")
      .Show({ title, ...(description ? { description } : {}), ...(variant ? { variant } : {}) })
  }

  private api(): ReturnType<typeof createApi> {
    return createApi(this.deps.server, this.directory)
  }

  private match(info: InfoOutput | null, out: SettingsOutput | null): MatchContext {
    return {
      package: info?.plugin.name ?? "",
      packageDir: out?.packageDir ?? "",
      // The canonical location the RPC answered from: config entry paths arrive realpath'd (`/tmp` vs
      // `/private/tmp`), so the scope compare must run on the same canonical form.
      directory: out?.location ?? this.directory ?? "",
    }
  }

  /** A config file the entries list loads exists — the only existence signal the sandboxed GUI has. Path-insensitive compare: the host lists paths in native form (`\` on Windows, a different drive-letter case), while `settingsTarget` builds forward-slash ones. */
  private exists = (file: string): boolean =>
    this.entries.some((entry) => entry.type === "document" && entry.path !== undefined && samePath(entry.path, file))

  /** Whether the project scope is offered at all: project configs on, and a directory to root the file in. */
  canProject(): boolean {
    return this.out?.projectConfig === true && this.directory !== undefined && this.directory !== ""
  }

  /** The file a save of the current scope writes (`settingsTarget`). */
  target(): SaveTarget | null {
    const out = this.out
    if (!out) return null
    return settingsTarget(this.scope, {
      ...this.match(this.info, out),
      entries: this.entries,
      globalDir: out.globalDir,
      configDir: out.configDir,
      defaultFile: out.defaultFile,
      exists: this.exists,
    })
  }

  /** Whether the target file already carries our entry: it decides diff vs transfer in the draft. */
  private targetHasEntry(): boolean {
    const file = this.target()?.file
    return file !== undefined && this.source !== null && samePath(this.source.path, file)
  }

  /**
   * Read everything the page shows. On failure the error lands in `error` and the page offers a retry; after a
   * save, `reloadRetrying` tolerates the plugin reload OpenCode starts on a config change.
   */
  async load(): Promise<void> {
    this.loading = true
    this.error = null
    this.stale = false
    this.changed()
    try {
      const [info, out] = await Promise.all([this.api().info(), this.api().settings()])
      const res = await (this.deps.server as unknown as ServerRequests).RequestAsync<unknown>(
        "GET",
        "/api/config",
        undefined,
        this.directory ? { directory: this.directory } : undefined,
      )
      // The host wraps the body (`flows.ts` reads `json.data`); an array means the host passed it through.
      const body = res.json
      const entries = (
        Array.isArray(body) ? body : ((body as { data?: ConfigEntry[] } | undefined)?.data ?? [])
      ) as ConfigEntry[]
      const src = configSource(entries, this.match(info, out))
      // A read during a save can be stale (the debounced plugin reload has not applied the new options yet).
      // Applying it would flip the controls back to the pre-save values — skip it and let the save's retry
      // loop re-read; the page keeps showing what was saved.
      this.stale = this.saving && this.expectation !== null && !matchesExpectation(src.source, this.expectation)
      if (this.stale) return
      this.info = info
      this.out = out
      this.entries = entries
      this.source = src.source
      this.envContent = src.envContent
      this.providers = providersOf(this.deps.ctx)
      // A hand-picked scope belongs to the project it was picked for: when the routed session has moved to
      // another directory, the choice must not hop over — only same-project reloads keep it.
      if (this.loadedDirectory !== undefined && this.loadedDirectory !== (this.directory ?? ""))
        this.scopeChosen = false
      this.loadedDirectory = this.directory
      // A hand-picked scope survives unrelated loads (the routed session changed, a save is settling); only a
      // settled state without one derives the picker from where the entry lives.
      if (!this.scopeChosen) this.scope = src.source?.scope ?? "global"
      if (!this.canProject()) this.scope = "global"
      this.loadedScope = this.scope
      this.draft = new SettingsDraft(src.source?.options ?? {})
      this.addProvider = null
      this.seedEditors()
      this.syncProviderEditors()
      this.loading = false
      this.changed()
    } catch (error) {
      this.loading = false
      this.error = errorText(error)
      this.changed()
    }
  }

  /** `load()` with retries: a save reloads the plugin, so the first reads can fail — or return the stale pre-save
   * config (`stale`), which the page must never show. Both count as "not settled yet". When the window is
   * exhausted, one ungated read applies whatever came back — the page must not stay stuck on the spinner. */
  async reloadRetrying(): Promise<void> {
    for (let attempt = 0; attempt < SAVE_RETRIES; attempt++) {
      if (attempt > 0) await new Promise<void>((resolve) => task.delay(SAVE_RETRY_SECONDS, resolve))
      await this.load()
      if (this.error === null && !this.stale) return
    }
    const pending = this.expectation
    this.expectation = null
    await this.load()
    this.expectation = pending
  }

  /** Move the scope switch. The draft stays: a save of the other scope transfers its keys (`patchFor`). */
  setScope(scope: "global" | "project"): void {
    if (scope === this.scope || (scope === "project" && !this.canProject())) return
    this.scope = scope
    this.scopeChosen = true
    this.changed()
  }

  /** One control's edit. */
  setOption(key: string, value: OptionValue): void {
    this.edit(key, value)
    this.changed()
  }

  /** Route one edit into the draft. A key the entry never had whose value equals the shown (effective) one stays
   * unset — otherwise toggling to the default and back would leave a phantom explicit key and `dirty()` stuck true. */
  private edit(key: string, value: OptionValue): void {
    const draft = this.draft
    if (!draft) return
    if (!(key in draft.saved) && sameValue(value, this.effective()[key])) draft.reset(key)
    else draft.set(key, value)
  }

  removeProvider(id: string): void {
    this.draft?.reset(`providerConcurrency.${id}`)
    this.providerEditors.delete(id)
    this.providerSynced.delete(id)
    this.changed()
  }

  pickProvider(id: string | undefined): void {
    this.addProvider = id ?? null
    this.changed()
  }

  /** The add-a-limit row's number, applied on Add. */
  addProviderLimit(): void {
    const provider = this.addProvider
    const text = this.addEditor.Text().trim()
    const value = /^\d+$/.test(text) ? Number(text) : NaN
    if (!provider || !Number.isInteger(value) || value <= 0) return
    this.draft?.set(`providerConcurrency.${provider}`, value)
    this.ensureProviderEditor(provider, String(value))
    this.addProvider = null
    this.addEditor.SetText("")
    this.addSynced = ""
    this.changed()
  }

  /** Forget every edit and put the saved values back into the fields. */
  discard(): void {
    if (!this.draft) return
    this.draft.discard()
    this.seedEditors()
    // Discard can bring provider keys back (a removal that was never saved) — their editors must come back too.
    this.syncProviderEditors()
    // A scope flip counts as an edit (a save would transfer the keys) — Discard undoes it as well, otherwise the
    // transfer-dirty state has no way to clear and the button stays active while doing nothing visible.
    this.scope = this.loadedScope
    this.scopeChosen = false
    this.changed()
  }

  /** Write the draft into the target file, report, then re-read (the plugin reloads on a config change). */
  async save(): Promise<void> {
    if (!this.canSave || this.saving) return
    this.applyDrift() // the last keystrokes before the click
    const draft = this.draft!
    const target = this.target()!
    const hasEntry = this.targetHasEntry()
    const ctx = this.deps.ctx
    const patch = draft.patchFor(hasEntry)
    this.saving = true
    this.changed()
    try {
      await this.api().saveSettings({ file: target.file, patch })
    } catch (error) {
      this.saving = false
      this.changed()
      this.toast(t(ctx, "settings.saveFailed", { error: errorText(error) }), undefined, "error")
      return
    }
    this.toast(
      t(ctx, "settings.saved"),
      draft.restartNeeded(hasEntry) ? t(ctx, "settings.restartToast") : undefined,
      "success",
    )
    // Reads right after the write can still answer the pre-save config (the reload is debounced) — gate them.
    // The write settled where the entry lives: the re-read derives the picker from the source again.
    this.scopeChosen = false
    this.expectation = { file: target.file, patch, removeEntry: false }
    await this.reloadRetrying()
    this.expectation = null
    this.saving = false
    this.changed()
  }

  /** Clear the project's "always allow inline" approval (plugin storage, not the config file). */
  async resetApproval(): Promise<void> {
    const ctx = this.deps.ctx
    this.saving = true
    this.changed()
    try {
      await this.api().resetInlineApproval()
    } catch (error) {
      this.saving = false
      this.changed()
      this.toast(t(ctx, "settings.saveFailed", { error: errorText(error) }), undefined, "error")
      return
    }
    this.toast(t(ctx, "settings.approvalReset"), undefined, "success")
    await this.load()
    this.saving = false
    this.changed()
  }

  /** Remove the plugin entry from the project file, after a confirmation — back to the global options. */
  async useGlobal(): Promise<void> {
    const source = this.source
    if (!source || source.scope !== "project") return
    const ctx = this.deps.ctx
    const ok = await ctx.GetService("Dialog").ConfirmAsync({
      title: t(ctx, "settings.confirmReturnTitle"),
      body: t(ctx, "settings.confirmReturnBody", { file: source.path }),
      confirmLabel: t(ctx, "settings.confirmReturn"),
      destructive: true,
    })
    if (!ok) return
    this.saving = true
    this.changed()
    try {
      await this.api().saveSettings({ file: source.path, removeEntry: true })
    } catch (error) {
      this.saving = false
      this.changed()
      this.toast(t(ctx, "settings.removeFailed", { error: errorText(error) }), undefined, "error")
      return
    }
    this.toast(t(ctx, "settings.returned"), undefined, "success")
    this.scopeChosen = false
    this.expectation = { file: source.path, patch: {}, removeEntry: true }
    await this.reloadRetrying()
    this.expectation = null
    this.saving = false
    this.changed()
  }

  // -------------------------------------------------------------------------------------------------------------
  // Field text: the host editors own their text; the draft syncs from it one microtask after a render sees drift
  // (the quota page's `void Promise.resolve().then(…)` pattern — a render itself stays read-only).
  // -------------------------------------------------------------------------------------------------------------

  /** The options of the effective config under the draft's flat keys — what the fields show when no file entry exists. */
  private effective(): Record<string, OptionValue> {
    const config = this.out?.config
    if (!config) return {}
    const flat: Record<string, OptionValue> = {
      inline: config.inline,
      inlineCapabilities: config.inlineCapabilities,
      notify: config.notify,
      maxConcurrentUnits: config.maxConcurrentUnits,
      maxConcurrentRuns: config.maxConcurrentRuns,
      retention: config.retention,
      "limits.maxUnits": config.limits.maxUnits,
      "limits.maxItemsPerCall": config.limits.maxItemsPerCall,
      "limits.maxUnitSteps": config.limits.maxUnitSteps,
      "gateway.enabled": config.gateway.enabled,
      "gateway.bind": config.gateway.bind,
      "gateway.port": config.gateway.port,
      "gateway.auth": config.gateway.auth,
      "gateway.allowedOrigins": config.gateway.allowedOrigins,
      "gateway.web": config.gateway.web,
    }
    for (const [id, value] of Object.entries(config.providerConcurrency)) flat[`providerConcurrency.${id}`] = value
    return flat
  }

  /** The option's shown value: the draft's, else the effective one — a key the entry omits acts on its default. */
  private value(key: string): OptionValue | undefined {
    return this.draft?.draft[key] ?? this.effective()[key]
  }

  /** What the field for `key` shows: the draft's value, else the effective option. */
  private display(key: string): string {
    const value = this.value(key)
    if (value === undefined) return ""
    return Array.isArray(value) ? value.join("\n") : String(value)
  }

  private seedEditors(): void {
    for (const [key, editor] of this.editors) {
      // The bind field only shows for an IP address — an enum value must not sit in its text.
      const text = key === "gateway.bind" ? this.bindEditorText() : this.display(key)
      editor.SetText(text)
      this.synced.set(key, text)
    }
    this.addEditor.SetText("")
    this.addSynced = ""
    this.bindIpMode = this.bindEditorText() !== ""
  }

  /** The bind field's text: the address when the value is an IP, empty for the enum values (the picker owns those). */
  private bindEditorText(): string {
    const value = this.value("gateway.bind")
    return typeof value === "string" && isIp(value) ? value : ""
  }

  /** The bind picker's selection: the enum value, "ip" for an address or IP mode, nothing (placeholder) while invalid. */
  private bindSelectValue(): string {
    const value = this.value("gateway.bind")
    if (this.bindIpMode || (typeof value === "string" && isIp(value))) return "ip"
    return value === "loopback" || value === "lan" || value === "tailscale" ? value : ""
  }

  /** Whether the IP field shows under the bind picker. */
  private bindFieldVisible(): boolean {
    return this.bindIpMode || this.bindEditorText() !== ""
  }

  /** The bind picker's mode switch. "ip" swaps the field in and seeds it with the current address; an enum value is set at once and clears the field. The `"ip"` sentinel never reaches the draft — only a real value does. */
  setBindOption(value: string): void {
    const editor = this.editors.get("gateway.bind")
    if (!editor) return
    if (value === "ip") {
      this.bindIpMode = true
      const text = this.bindEditorText()
      editor.SetText(text)
      this.synced.set("gateway.bind", text)
    } else {
      this.bindIpMode = false
      editor.SetText("")
      this.synced.set("gateway.bind", "")
      this.setOption("gateway.bind", value)
    }
    this.changed()
  }

  /** Provider ids with draft limits, sorted — the row order and the deterministic editor-creation order: the host binds an editor to the n-th `CreateEditor` call and keeps those fields across plugin reloads, so equal content must create equal order. */
  private providerIds(): string[] {
    const ids = new Set<string>()
    for (const key of Object.keys(this.draft?.draft ?? {}))
      if (key.startsWith("providerConcurrency.")) ids.add(key.slice("providerConcurrency.".length))
    return [...ids].toSorted()
  }

  /** Create-if-absent, never from a render: seeds the editor with `text` and marks it synced. */
  private ensureProviderEditor(id: string, text: string): Editor {
    let editor = this.providerEditors.get(id)
    if (!editor) {
      editor = this.deps.ctx.CreateEditor()
      this.providerEditors.set(id, editor)
    }
    editor.SetText(text)
    this.providerSynced.set(id, text)
    return editor
  }

  /** The provider's inline editor — absent until `syncProviderEditors` runs for its id. */
  providerEditorFor(id: string): Editor | undefined {
    return this.providerEditors.get(id)
  }

  /** Bring the provider editors in line with the draft: drop stale ids, create missing ones in sorted order. */
  private syncProviderEditors(): void {
    const ids = new Set(this.providerIds())
    const stale: string[] = []
    for (const id of this.providerEditors.keys()) if (!ids.has(id)) stale.push(id)
    for (const id of stale) {
      this.providerEditors.delete(id)
      this.providerSynced.delete(id)
    }
    for (const id of this.providerIds())
      this.ensureProviderEditor(id, String(this.draft?.draft[`providerConcurrency.${id}`] ?? ""))
  }

  /** The parsed value a field's text carries: empty resets the key; anything but plain decimal digits stays a string (so `isValid` marks the field and Save stays off — `Number` alone would take "0x10" or "1e2" as a valid integer). Provider limits parse the same way. */
  private parsed(key: string, text: string): OptionValue | null {
    const trimmed = text.trim()
    if (trimmed === "") return null
    if ((NUMBER_KEYS as readonly string[]).includes(key) || key.startsWith("providerConcurrency."))
      return /^\d+$/.test(trimmed) ? Number(trimmed) : text
    if (key === "gateway.allowedOrigins")
      return text
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line !== "")
    return text
  }

  private driftCount(): number {
    let count = 0
    for (const [key, editor] of this.editors) if (editor.Text() !== this.synced.get(key)) count += 1
    for (const [id, editor] of this.providerEditors) if (editor.Text() !== this.providerSynced.get(id)) count += 1
    if (this.addEditor.Text() !== this.addSynced) count += 1
    return count
  }

  /** Render-safe: if a field's text drifted from the draft, schedule one microtask that applies it. */
  private queueDrift(): void {
    if (this.driftQueued || this.driftCount() === 0) return
    this.driftQueued = true
    void Promise.resolve().then(() => {
      this.driftQueued = false
      this.applyDrift()
    })
  }

  /** Apply every drifted field to the draft and redraw. */
  private applyDrift(): void {
    for (const [key, editor] of this.editors) {
      const text = editor.Text()
      if (text === this.synced.get(key)) continue
      this.synced.set(key, text)
      const value = this.parsed(key, text)
      if (value === null) this.draft?.reset(key)
      else this.edit(key, value)
    }
    for (const [id, editor] of this.providerEditors) {
      const key = `providerConcurrency.${id}`
      const text = editor.Text()
      if (text === this.providerSynced.get(id)) continue
      this.providerSynced.set(id, text)
      const value = this.parsed(key, text)
      if (value === null) this.draft?.reset(key)
      else this.edit(key, value)
    }
    const add = this.addEditor.Text()
    if (add !== this.addSynced) this.addSynced = add
    this.changed()
  }

  // -------------------------------------------------------------------------------------------------------------
  // Derived state a render reads
  // -------------------------------------------------------------------------------------------------------------

  get canDiscard(): boolean {
    return this.draft !== null && !this.loading && this.draft.dirty(this.targetHasEntry())
  }

  get canSave(): boolean {
    const draft = this.draft
    if (!draft || this.loading || this.envContent) return false
    return draft.dirty(this.targetHasEntry()) && draft.isValid()
  }

  /** The editor of a draft key: the fixed setup map, or the provider map for `providerConcurrency.<id>`. */
  private editorFor(key: string): Editor | undefined {
    return key.startsWith("providerConcurrency.")
      ? this.providerEditors.get(key.slice("providerConcurrency.".length))
      : this.editors.get(key)
  }

  /** Whether the field's current text is a value the config schema rejects (empty means "reset" and is fine). */
  fieldInvalid(key: string): boolean {
    const text = this.editorFor(key)?.Text() ?? ""
    if (text.trim() === "") return false
    return !isValidValue(key, this.parsed(key, text))
  }

  private addValid(): boolean {
    // Same digits-only rule as `parsed()` for the field rows: "1e3"/"0x10"/"+5" are junk, not numbers.
    const text = this.addEditor.Text().trim()
    if (text === "") return true
    return /^\d+$/.test(text) && Number(text) > 0
  }

  private addReady(): boolean {
    return this.addProvider !== null && this.addValid() && this.addEditor.Text().trim() !== ""
  }

  private providerName(id: string): string {
    return this.providers.find((provider) => provider.id === id)?.name ?? id
  }

  // -------------------------------------------------------------------------------------------------------------
  // Views
  // -------------------------------------------------------------------------------------------------------------

  /** Sum of the editors' contract versions — a memo key that reads editor text must change whenever a field's text, selection or focus does. */
  private editorVersion(): number {
    let sum = this.addEditor.Version()
    for (const editor of this.editors.values()) sum += editor.Version()
    for (const editor of this.providerEditors.values()) sum += editor.Version()
    return sum
  }

  render(view: View): UiNode | null {
    this.queueDrift()
    const version = `${this.loading ? 1 : 0}|${this.directory ?? ""}|${this.scope}|${this.version}|${this.editorVersion()}`
    return view.Memo("settings", version, () => this.page())
  }

  renderActions(view: View): UiNode | null {
    const ctx = this.deps.ctx
    // The blocked-Save hint lives HERE, above its buttons — the host updates this slot instantly, while the
    // page content rebuilds late (a hint in the page lagged seconds behind the button). The stack is
    // right-aligned and the text width-capped, so it cannot squeeze the header row again.
    const blocked = this.blockedKeys()
    const names = blocked.map((key) => this.blockedTitle(key)).join(", ")
    return view.Memo("settings-actions", `${this.version}`, () =>
      ui.col({ gap: 8, align: "end" }, [
        ...(blocked.length > 0 && !this.saving
          ? [ui.text(t(ctx, "settings.saveBlocked", { keys: names }), { ...MUTED, wrap: true, maxW: 460 })]
          : []),
        ui.row({ gap: 8, align: "center" }, [
          ui.button({
            text: t(ctx, "action.discard"),
            variant: "ghost",
            disabled: !this.canDiscard || this.saving,
            onPress: () => this.discard(),
          }),
          ui.button({
            text: t(ctx, "action.save"),
            variant: "primary",
            disabled: !this.canSave || this.saving,
            onPress: () => void this.save(),
          }),
          // Visible feedback while a save/reload is in flight — without it the settle delay reads as a freeze.
          ...(this.saving ? [ui.loader()] : []),
        ]),
      ]),
    )
  }

  /** Keys (saved or edited) that fail validation — Save stays off until they are fixed or discarded. */
  blockedKeys(): string[] {
    return this.draft?.invalidKeys() ?? []
  }

  /** A readable name for a blocked setting: the row's title, or the provider's name for a per-provider limit. */
  private blockedTitle(key: string): string {
    const ctx = this.deps.ctx
    if (key.startsWith("providerConcurrency."))
      return `${t(ctx, "settings.providers")}: ${this.providerName(key.slice("providerConcurrency.".length))}`
    return t(ctx, `settings.${key}.title`)
  }

  private page(): UiNode | null {
    const ctx = this.deps.ctx
    if (this.loading && !this.out) return ui.col({ w: "full", pad: 16, align: "center" }, [ui.loader()])
    if (!this.out || !this.info)
      return ui.col({ w: "full", pad: 16, gap: 8 }, [
        ui.text(this.error ?? t(ctx, "panel.loading"), this.error ? { color: toneColor("error") } : MUTED),
        ui.button({ text: t(ctx, "action.refresh"), variant: "outline", onPress: () => void this.load() }),
      ])

    const target = this.target()
    // Sections only — floating between-card explanations were folded into their cards (owner's note 29.12).
    return ui.col({ w: "full", gap: 24 }, [
      this.header(target),
      this.runsCard(),
      this.limitsCard(),
      this.providersCard(),
      this.gatewayCard(),
    ])
  }

  /** One of the two scope buttons: the active scope is primary, the other an outline. Plain buttons render their
   * text on every desktop ≥2.6.0 — a `ui.segmented` draws labels only from 2.6.4 (`showLabels` is contract 1.22;
   * older hosts render icon-less items as empty 40×28 tiles). */
  private scopeButton(scope: "global" | "project"): UiNode {
    return ui.button({
      text: t(this.deps.ctx, scope === "global" ? "settings.scope.global" : "settings.scope.project"),
      variant: this.scope === scope ? "primary" : "outline",
      onPress: () => this.setScope(scope),
    })
  }

  private header(target: SaveTarget | null): UiNode {
    const ctx = this.deps.ctx
    const saved =
      target &&
      (target.editable
        ? this.exists(target.file)
          ? t(ctx, "settings.savedIn", { file: target.file })
          : t(ctx, "settings.willCreate", { file: target.file })
        : t(ctx, "settings.outsideEditable", { file: target.file }))
    return ui.col({ w: "full", gap: 6 }, [
      this.canProject()
        ? ui.row({ gap: 8 }, [this.scopeButton("global"), this.scopeButton("project")])
        : ui.text(
            this.out?.projectConfig ? t(ctx, "settings.scope.noDirectory") : t(ctx, "settings.scope.projectDisabled"),
            MUTED,
          ),
      saved ? ui.text(saved, MUTED) : null,
      this.envContent ? ui.text(t(ctx, "settings.envContent"), WARN) : null,
      this.scope === "global" && this.source?.scope === "project"
        ? ui.col({ w: "full", gap: 6 }, [
            ui.text(t(ctx, "settings.globalOverridden", { file: this.source.path }), WARN),
            ui.button({
              text: t(ctx, "settings.returnToGlobal"),
              variant: "outline",
              onPress: () => void this.useGlobal(),
            }),
          ])
        : null,
      this.scope === "project" && (target?.editable ?? false) ? ui.text(t(ctx, "settings.projectShared"), WARN) : null,
    ])
  }

  /** The `{ count }` args with the option's default, for the row descriptions («Default: N»). */
  private defaultArgs(key: string): Record<string, number> | undefined {
    const defaults = this.out?.defaults
    if (!defaults) return undefined
    const value =
      key === "maxConcurrentUnits"
        ? defaults.maxConcurrentUnits
        : key === "maxConcurrentRuns"
          ? defaults.maxConcurrentRuns
          : key === "limits.maxUnits"
            ? defaults.limits.maxUnits
            : key === "limits.maxItemsPerCall"
              ? defaults.limits.maxItemsPerCall
              : key === "limits.maxUnitSteps"
                ? defaults.limits.maxUnitSteps
                : key === "gateway.port"
                  ? defaults.gateway.port
                  : undefined
    return value === undefined ? undefined : { count: value }
  }

  /** One switch control wired to a draft key. */
  private switchRow(rows: UiNode[], id: string, key: string): void {
    rows.push(
      ...row(
        this.deps.ctx,
        id,
        key,
        ui.switch({
          checked: this.value(key) === true,
          onChange: (event) => this.setOption(key, event.checked === true),
        }),
      ),
    )
  }

  private selectRow(rows: UiNode[], id: string, key: string, options: UiSelectOption[]): void {
    const value = String(this.value(key) ?? options[0]?.value ?? "")
    rows.push(
      ...row(
        this.deps.ctx,
        id,
        key,
        // `key` is the popover anchor: selects sharing the default anchor open their menu at the first one.
        ui.select({ key: id, value, options, onChange: (event) => event.value && this.setOption(key, event.value) }),
      ),
    )
  }

  private fieldRow(rows: UiNode[], id: string, key: string, multiline = false, placeholder?: string): void {
    rows.push(
      ...row(
        this.deps.ctx,
        id,
        key,
        ui.field({
          key,
          editor: this.editors.get(key)!,
          invalid: this.fieldInvalid(key),
          ...(multiline ? { multiline: true } : FIELD_W),
          ...(placeholder ? { placeholder } : {}),
        }),
        this.defaultArgs(key),
      ),
    )
  }

  /** The bind picker: the enum options plus "IP address", which swaps in a text field (an existing address seeds it). */
  private bindRow(rows: UiNode[]): void {
    const ctx = this.deps.ctx
    const options: UiSelectOption[] = [
      { value: "loopback", label: t(ctx, "settings.gateway.bind.loopback") },
      { value: "lan", label: t(ctx, "settings.gateway.bind.lan") },
      { value: "tailscale", label: t(ctx, "settings.gateway.bind.tailscale") },
      { value: "ip", label: t(ctx, "settings.gateway.bind.ip") },
    ]
    const field = this.editors.get("gateway.bind")!
    rows.push(
      ...row(
        this.deps.ctx,
        "gateway.bind",
        "gateway.bind",
        ui.col({ w: "full", gap: 8 }, [
          ui.select({
            key: "gateway.bind",
            value: this.bindSelectValue(),
            options,
            onChange: (event) => event.value && this.setBindOption(event.value),
          }),
          ...(this.bindFieldVisible()
            ? [
                ui.field({
                  key: "gateway.bind-ip",
                  editor: field,
                  invalid: this.fieldInvalid("gateway.bind"),
                  ...FIELD_W,
                }),
              ]
            : []),
        ]),
      ),
    )
  }

  private runsCard(): UiNode {
    const ctx = this.deps.ctx
    const rows: UiNode[] = []
    this.selectRow(rows, "inline", "inline", [
      { value: "ask", label: t(ctx, "settings.inline.ask") },
      { value: "allow", label: t(ctx, "settings.inline.allow") },
      { value: "deny", label: t(ctx, "settings.inline.deny") },
    ])
    this.switchRow(rows, "inlineCapabilities", "inlineCapabilities")
    this.switchRow(rows, "notify", "notify")
    this.selectRow(rows, "retention", "retention", [
      { value: "keep", label: t(ctx, "settings.retention.keep") },
      { value: "delete-on-success", label: t(ctx, "settings.retention.delete") },
    ])
    if (this.out?.inlineApproval)
      rows.push(
        ...row(
          ctx,
          "inline-approval",
          "inlineApproval",
          ui.button({
            text: t(ctx, "settings.inlineApproval.reset"),
            variant: "outline",
            onPress: () => void this.resetApproval(),
          }),
        ),
      )
    return card(t(ctx, "settings.runs"), rows)
  }

  private limitsCard(): UiNode {
    const ctx = this.deps.ctx
    const rows: UiNode[] = []
    this.fieldRow(rows, "maxConcurrentUnits", "maxConcurrentUnits")
    this.fieldRow(rows, "maxConcurrentRuns", "maxConcurrentRuns")
    this.fieldRow(rows, "limits.maxUnits", "limits.maxUnits")
    this.fieldRow(rows, "limits.maxItemsPerCall", "limits.maxItemsPerCall")
    this.fieldRow(rows, "limits.maxUnitSteps", "limits.maxUnitSteps")
    return card(t(ctx, "settings.limits"), rows)
  }

  private providersCard(): UiNode {
    const ctx = this.deps.ctx
    const draft = this.draft
    const rows: UiNode[] = []
    for (const id of this.providerIds()) {
      const editor = this.providerEditorFor(id)
      const trash = ui.iconButton({
        icon: "trash",
        label: t(ctx, "settings.providers.remove"),
        variant: "ghost",
        size: "small",
        onPress: () => this.removeProvider(id),
      })
      rows.push(
        ui.settingsRow(
          {
            id: `provider-${id}`,
            title: this.providerName(id),
            // No editor yet (a render before `load()` finished): show the value as text.
            ...(editor ? {} : { description: String(draft?.draft[`providerConcurrency.${id}`] ?? "") }),
          },
          editor
            ? ui.row({ gap: 8, align: "center" }, [
                ui.field({
                  key: `provider-${id}`,
                  editor,
                  invalid: this.fieldInvalid(`providerConcurrency.${id}`),
                  ...FIELD_W,
                }),
                trash,
              ])
            : trash,
        ),
      )
    }
    // A control-less row, not a bare `ui.text`: only `settingsRow` children get the card's padding.
    // The words go in the title slot: the host always draws the title line, so an empty one reads as
    // excess top padding above the description.
    if (rows.length === 0) rows.push(ui.settingsRow({ id: "providers-none", title: t(ctx, "settings.providers.none") }))
    const remaining = this.providers.filter((provider) => !(provider.id in this.providerLimits()))
    if (remaining.length > 0)
      rows.push(
        ui.settingsRow(
          {
            id: "providers-add",
            title: t(ctx, "settings.providers.add"),
            description: t(ctx, "settings.providers.limitHelp"),
          },
          ui.row({ gap: 8, align: "center" }, [
            ui.select({
              key: "providers-add",
              value: this.addProvider ?? "",
              placeholder: t(ctx, "settings.providers.pick"),
              options: remaining.map((provider) => ({ value: provider.id, label: provider.name })),
              onChange: (event) => this.pickProvider(event.value),
              w: 200,
            }),
            // The number field and Add appear once a provider is picked in the select (as in `bindRow`).
            ...(this.addProvider !== null
              ? [
                  ui.field({ key: "providers-add-limit", editor: this.addEditor, invalid: !this.addValid(), w: 80 }),
                  ui.button({
                    text: t(ctx, "settings.providers.add"),
                    variant: "outline",
                    disabled: !this.addReady(),
                    onPress: () => this.addProviderLimit(),
                  }),
                ]
              : []),
          ]),
        ),
      )
    return card(t(ctx, "settings.providers"), rows)
  }

  /** The draft's `providerConcurrency.<id>` keys, as `id` → value. */
  private providerLimits(): Record<string, OptionValue> {
    const out: Record<string, OptionValue> = {}
    for (const [key, value] of Object.entries(this.draft?.draft ?? {}))
      if (key.startsWith("providerConcurrency.")) out[key.slice("providerConcurrency.".length)] = value
    return out
  }

  /** Whether the Gateway server is on (the shown value) — the section's rows and search entries follow it. */
  get gatewayOn(): boolean {
    return this.value("gateway.enabled") === true
  }

  private gatewayCard(): UiNode {
    const ctx = this.deps.ctx
    const url = this.info?.gateway.url ?? null
    // The restart note lives in the section title itself (`settings.gateway` — owner's choice 29.12).
    const rows: UiNode[] = [
      ui.settingsRow({
        id: "gateway-status",
        title: t(ctx, "settings.gateway.status.title"),
        description: url ? t(ctx, "settings.gateway.status.on", { url }) : t(ctx, "settings.gateway.status.off"),
      }),
    ]
    this.switchRow(rows, "gateway.enabled", "gateway.enabled")
    // With the server off the rest configures nothing: the section keeps the status and the master
    // toggle. The values stay in the config and the rows come back when it is re-enabled.
    if (this.gatewayOn) {
      this.bindRow(rows)
      // A network-facing bind changes who can reach the server; `auth: none` is inert here (fails closed).
      if (this.value("gateway.bind") !== "loopback") {
        const note = this.value("gateway.auth") === "none" ? ` ${t(ctx, "settings.gateway.auth.noneNote")}` : ""
        rows.push(
          ui.settingsRow({ id: "gateway-bind-warning", title: t(ctx, "settings.gateway.bind.netWarning") + note }),
        )
      }
      this.selectRow(rows, "gateway.auth", "gateway.auth", [
        { value: "token", label: t(ctx, "settings.gateway.auth.token") },
        { value: "none", label: t(ctx, "settings.gateway.auth.none") },
      ])
      this.fieldRow(rows, "gateway.port", "gateway.port")
      this.fieldRow(
        rows,
        "gateway.allowedOrigins",
        "gateway.allowedOrigins",
        true,
        t(ctx, "settings.gateway.allowedOrigins.placeholder"),
      )
      this.switchRow(rows, "gateway.web", "gateway.web")
    }
    return card(t(ctx, "settings.gateway"), rows)
  }
}

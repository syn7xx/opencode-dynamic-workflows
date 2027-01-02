/**
 * The state and actions both settings surfaces share (TUI `/workflows settings` and the desktop Settings ›
 * Workflows page): the effective config entry's options as a draft, the save patch and its stale-read gating, the
 * scope switch, the reset of the project's inline approval and the return to the global options.
 *
 * Node-free and DOM-free on purpose: `src/ui` is compiled into the sandboxed GUI (Psychoscript) bundle as well as
 * the TUI. Hosts supply the I/O (the RPC, the config entries, the provider catalog, dialogs, timers) and render
 * their own controls; nothing here knows what an editor or a terminal is.
 */
import type { InfoOutput } from "../protocol"
import type { SettingsOutput } from "../protocol/settings"
import { errorText, type WorkflowApi } from "./api"
import {
  formatValue,
  isValidValue,
  matchesExpectation,
  parseText,
  sameValue,
  SettingsDraft,
  type OptionPatch,
  type OptionValue,
} from "./settings-draft"
import {
  configSource,
  samePath,
  settingsTarget,
  type ConfigEntry,
  type MatchContext,
  type SaveTarget,
  type SourceRef,
} from "./settings-source"

/** A catalog entry of the host's providers — the ids the per-provider limits may name. */
export interface ProviderRef {
  readonly id: string
  readonly name: string
}

export type SettingsNotice =
  | { readonly kind: "saved"; readonly restart: boolean; readonly cancelled: boolean }
  | { readonly kind: "saveFailed"; readonly error: string }
  | { readonly kind: "approvalReset" }
  | { readonly kind: "resetFailed"; readonly error: string }
  | { readonly kind: "returned" }
  | { readonly kind: "removeFailed"; readonly error: string }

/**
 * What a host gives the state: the words it shows and its redraw. The I/O itself comes from the host's overrides of
 * {@link SettingsState.api}, {@link SettingsState.fetchEntries} and {@link SettingsState.fetchProviders} — the
 * desktop page builds them from the routed session's directory, which changes at run time, so they cannot be fixed
 * dependencies captured in the constructor.
 */
export interface SettingsDeps {
  /** A toast, already worded by the host. */
  notify: (notice: SettingsNotice) => void
  /** "Remove the project entry?" — the host words the dialog. */
  confirmReturn: (input: { readonly file: string }) => Promise<boolean>
  /** Called after every state change (a redraw). */
  changed: () => void
  /** Waits between save-retried reads. Hosts whose sandbox has no `setTimeout` (the GUI) must pass their own; it
   * only defaults to a timer where one exists. */
  sleep?: (ms: number) => Promise<void>
  /**
   * Make a written config take effect: the plugin's options are read once per setup, so a save asks the host to rebuild
   * the locations (`POST /api/location/reload`). Absent — the surface cannot ask (the desktop page has no client);
   * the save still happens and the values apply on the next OpenCode start.
   */
  reloadLocations?: () => Promise<void>
}

/** Saving reloads the plugin (OpenCode restarts it on a config change), so the reads after a save retry. */
const SAVE_RETRIES = 5
const SAVE_RETRY_MS = 500

export class SettingsState {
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
  providers: readonly ProviderRef[] = []
  /**
   * The directory a project scope roots its file in. The desktop page keeps the routed session's directory while
   * Settings detaches the session (it mutates this field), so it is state, not a fixed dependency.
   */
  directory: string | undefined
  scope: "global" | "project" = "global"
  /** The scope the page loaded with — what Discard returns the picker to (a scope flip counts as an edit). */
  loadedScope: "global" | "project" = "global"
  draft: SettingsDraft | null = null
  /** A save/reset/reload is in flight. */
  saving = false
  /** The person moved the scope by hand: loads keep the choice until a save settles the source or Discard rewinds. */
  private scopeChosen = false
  /** The directory the last applied load served — a hand-picked scope must not hop projects with the routed session. */
  private loadedDirectory: string | undefined
  /** What the in-flight save expects the next read to show; stale reads (the debounced plugin reload) never land. */
  private expectation: { file: string; patch: OptionPatch; removeEntry: boolean } | null = null
  /** The last `load()` was skipped as stale (only possible while `saving`). */
  protected stale = false

  constructor(protected readonly deps: SettingsDeps) {}

  // ---------------------------------------------------------------------------------------------------------------
  // I/O — what a host implements
  // ---------------------------------------------------------------------------------------------------------------

  /** The workflow RPC bound to the directory the page is showing. */
  protected api(): WorkflowApi {
    throw new Error("SettingsState.api() must be implemented by the host")
  }

  /** The config documents of the location, lowest → highest (`GET /api/config`). */
  protected async fetchEntries(): Promise<ConfigEntry[]> {
    throw new Error("SettingsState.fetchEntries() must be implemented by the host")
  }

  /** The host's provider catalog, for the add-a-limit row. */
  protected async fetchProviders(): Promise<readonly ProviderRef[]> {
    return []
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Loading
  // ---------------------------------------------------------------------------------------------------------------

  /** The package facts a config-entry compare needs (the plugin's name and its own directory). */
  protected match(): MatchContext {
    return {
      package: this.info?.plugin.name ?? "",
      packageDir: this.out?.packageDir ?? "",
      // The canonical location the RPC answered from: config entry paths arrive realpath'd, so the scope compare
      // must run on the same canonical form.
      directory: this.out?.location ?? this.directory ?? "",
    }
  }

  /** A config file the entries list loads exists — the only existence signal a sandboxed surface gets. */
  fileExists(file: string): boolean {
    return this.entries.some(
      (entry) => entry.type === "document" && entry.path !== undefined && samePath(entry.path, file),
    )
  }

  /** Whether the project scope is offered at all: project configs on, and a directory to root the file in. */
  canProject(): boolean {
    return this.out?.projectConfig === true && (this.directory ?? "") !== ""
  }

  /** The file a save of the current scope writes (`settingsTarget`). */
  target(): SaveTarget | null {
    const out = this.out
    if (!out) return null
    return settingsTarget(this.scope, {
      ...this.match(),
      entries: this.entries,
      globalDir: out.globalDir,
      configDir: out.configDir,
      defaultFile: out.defaultFile,
      exists: (file) => this.fileExists(file),
    })
  }

  /** Whether the target file already carries our entry: it decides diff vs transfer in the draft. */
  protected targetHasEntry(): boolean {
    const file = this.target()?.file
    return file !== undefined && this.source !== null && samePath(this.source.path, file)
  }

  /** Read everything a page shows. On failure the error lands in `error` and the page offers a retry. */
  async load(): Promise<void> {
    this.loading = true
    this.error = null
    this.stale = false
    this.changed()
    try {
      const [info, out, entries, providers] = await Promise.all([
        this.api().info(),
        this.api().settings(),
        this.fetchEntries(),
        this.fetchProviders().catch(() => [] as readonly ProviderRef[]),
      ])
      const src = configSource(entries, {
        package: info.plugin.name,
        packageDir: out.packageDir,
        directory: out.location || (this.directory ?? ""),
      })
      // A read during a save can be stale (the debounced plugin reload has not applied the new options yet).
      // Applying it would flip the controls back to the pre-save values — skip it and let the save's retry loop
      // re-read; the page keeps showing what was saved.
      this.stale = this.saving && this.expectation !== null && !matchesExpectation(src.source, this.expectation)
      if (this.stale) return
      this.info = info
      this.out = out
      this.entries = entries
      this.source = src.source
      this.envContent = src.envContent
      this.providers = providers
      // A hand-picked scope belongs to the project it was picked for: when the routed session has moved to
      // another directory, the choice must not hop over — only same-project reloads keep it.
      if (this.loadedDirectory !== undefined && this.loadedDirectory !== (this.directory ?? ""))
        this.scopeChosen = false
      this.loadedDirectory = this.directory
      if (!this.scopeChosen) this.scope = src.source?.scope ?? "global"
      if (!this.canProject()) this.scope = "global"
      this.loadedScope = this.scope
      this.draft = new SettingsDraft(src.source?.options ?? {})
      this.loading = false
      this.afterLoad()
      this.changed()
    } catch (error) {
      this.loading = false
      this.error = errorText(error)
      this.changed()
    }
  }

  /** A host hook after a successful load (the desktop page seeds its field editors here). */
  protected afterLoad(): void {}

  /** `load()` with retries: a save reloads the plugin, so the first reads can fail — or return the stale pre-save
   * config (`stale`), which a page must never show. When the window is exhausted, one ungated read applies. */
  async reloadRetrying(): Promise<void> {
    const sleep = this.deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
    for (let attempt = 0; attempt < SAVE_RETRIES; attempt++) {
      if (attempt > 0) await sleep(SAVE_RETRY_MS)
      await this.load()
      if (this.error === null && !this.stale) return
    }
    const pending = this.expectation
    this.expectation = null
    await this.load()
    this.expectation = pending
  }

  protected changed(): void {
    this.deps.changed()
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Values
  // ---------------------------------------------------------------------------------------------------------------

  /** The options of the effective config under the draft's flat keys — what rows show when no file entry exists. */
  protected effective(): Record<string, OptionValue> {
    const config = this.out?.config
    if (!config) return {}
    const flat: Record<string, OptionValue> = {
      inline: config.inline,
      inlineCapabilities: config.inlineCapabilities,
      notify: config.notify,
      startMode: config.startMode,
      maxConcurrentUnits: config.maxConcurrentUnits,
      maxConcurrentRuns: config.maxConcurrentRuns,
      askGraceMinutes: config.askGraceMinutes,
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
  value(key: string): OptionValue | undefined {
    return this.draft?.draft[key] ?? this.effective()[key]
  }

  /** Route one edit into the draft, without notifying: a key the entry never had whose value equals the shown one
   * stays unset — otherwise toggling to the default and back would leave a phantom explicit key and `dirty()` stuck. */
  protected edit(key: string, value: OptionValue): void {
    const draft = this.draft
    if (!draft) return
    if (!(key in draft.saved) && sameValue(value, this.effective()[key])) draft.reset(key)
    else draft.set(key, value)
  }

  /** One control's edit. */
  setOption(key: string, value: OptionValue): void {
    this.edit(key, value)
    this.changed()
  }

  /** Apply a text field's text to a draft key (empty resets the key). */
  setText(key: string, text: string): void {
    const value = parseText(key, text)
    if (value === null) this.draft?.reset(key)
    else this.edit(key, value)
    this.changed()
  }

  /** Move a select/switch one step: `delta` cycles the options. */
  cycle(key: string, options: readonly string[], delta = 1): void {
    const current = String(this.value(key) ?? options[0] ?? "")
    const index = Math.max(0, options.indexOf(current))
    this.setOption(key, options[(index + delta + options.length) % options.length]!)
  }

  setScope(scope: "global" | "project"): void {
    if (scope === this.scope || (scope === "project" && !this.canProject())) return
    this.scope = scope
    this.scopeChosen = true
    this.changed()
  }

  /** Forget every edit and put the saved values back; Discard also rewinds the scope (a flip counts as an edit). */
  discard(): void {
    if (!this.draft) return
    this.draft.discard()
    // A scope flip counts as an edit (a save would transfer the keys) — Discard undoes it as well, otherwise the
    // transfer-dirty state has no way to clear.
    this.scope = this.loadedScope
    this.scopeChosen = false
    this.afterDiscard()
    this.changed()
  }

  /** A host hook after Discard (the desktop page restores its provider editors). */
  protected afterDiscard(): void {}

  /** Whether the draft differs from what the file holds — a pure dirty signal, with no "is a read in flight" in it,
   * so a caller that must preserve unsaved work can ask without a load skewing the answer. */
  get dirty(): boolean {
    return this.draft !== null && this.draft.dirty(this.targetHasEntry())
  }

  get canDiscard(): boolean {
    return this.dirty && !this.loading
  }

  get canSave(): boolean {
    const draft = this.draft
    if (!draft || this.loading || this.saving || this.envContent) return false
    if (!(this.target()?.editable ?? false)) return false
    return draft.dirty(this.targetHasEntry()) && draft.isValid()
  }

  /** Keys (saved or edited) that fail validation — Save stays off until they are fixed or discarded. */
  blockedKeys(): string[] {
    return this.draft?.invalidKeys() ?? []
  }

  providerName(id: string): string {
    return this.providers.find((provider) => provider.id === id)?.name ?? id
  }

  /** A readable name for a blocked setting: the row's title, or the provider's name for a per-provider limit. */
  blockedTitle(key: string): string {
    if (key.startsWith("providerConcurrency.")) return `Provider limits: ${this.providerName(sliceProvider(key))}`
    return ROW_TITLES[key] ?? key
  }

  /** The draft's `providerConcurrency.<id>` keys, as `id` → value. */
  providerLimits(): Record<string, OptionValue> {
    const out: Record<string, OptionValue> = {}
    for (const [key, value] of Object.entries(this.draft?.draft ?? {}))
      if (key.startsWith("providerConcurrency.")) out[sliceProvider(key)] = value
    return out
  }

  /** The provider ids with a draft limit, sorted — the row order and the deterministic editor order. */
  providerIds(): string[] {
    return Object.keys(this.providerLimits()).toSorted()
  }

  /** Whether the Gateway server is on (the shown value) — the section's rows follow it. */
  get gatewayOn(): boolean {
    return this.value("gateway.enabled") === true
  }

  /** The option's default, when the host shows it next to the row. */
  defaultValue(key: string): number | undefined {
    const defaults = this.out?.defaults
    if (!defaults) return undefined
    switch (key) {
      case "maxConcurrentUnits":
        return defaults.maxConcurrentUnits
      case "maxConcurrentRuns":
        return defaults.maxConcurrentRuns
      case "askGraceMinutes":
        return defaults.askGraceMinutes
      case "limits.maxUnits":
        return defaults.limits.maxUnits
      case "limits.maxItemsPerCall":
        return defaults.limits.maxItemsPerCall
      case "limits.maxUnitSteps":
        return defaults.limits.maxUnitSteps
      case "gateway.port":
        return defaults.gateway.port
      default:
        return undefined
    }
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Save, reset, return to global
  // ---------------------------------------------------------------------------------------------------------------

  /** Write the draft into the target file, report, then re-read (the plugin reloads on a config change). */
  async save(): Promise<void> {
    if (!this.canSave) return
    this.applyPending()
    const draft = this.draft!
    const target = this.target()!
    const hasEntry = this.targetHasEntry()
    const patch = draft.patchFor(hasEntry)
    const restart = draft.restartNeeded(hasEntry)
    this.saving = true
    this.changed()
    try {
      await this.api().saveSettings({ file: target.file, patch })
    } catch (error) {
      this.saving = false
      this.changed()
      this.deps.notify({ kind: "saveFailed", error: errorText(error) })
      return
    }
    // Make the write live before reporting: the host rebuilds the locations (`POST /api/location/reload`), which
    // re-runs the plugin setup with the new options — otherwise a saved `gateway.port`/`bind`/`auth` would wait for
    // an OpenCode restart. A failed rebuild is not a failed save: the file is written, and the toast then says the
    // options apply on restart.
    let reloaded = false
    if (this.deps.reloadLocations) {
      try {
        await this.deps.reloadLocations()
        reloaded = true
      } catch {
        reloaded = false
      }
    }
    this.deps.notify({ kind: "saved", restart: restart && !reloaded, cancelled: reloaded })
    // The host may take over here: the TUI closes the dialog, because the config change swaps the plugin generation
    // and disposes this page's keymap layers while the dialog stays mounted — it would draw but ignore keys. The
    // re-read below still runs, so this instance is not left holding a stale `saved` snapshot.
    this.afterSave()
    // Reads right after the write can still answer the pre-save config (the reload is debounced) — gate them.
    // The write settled where the entry lives: the re-read derives the picker from the source again.
    this.scopeChosen = false
    this.expectation = { file: target.file, patch, removeEntry: false }
    await this.reloadRetrying()
    this.expectation = null
    this.saving = false
    this.changed()
  }

  /** A host hook right before a save reads the draft (the desktop page folds the last keystrokes in). */
  protected applyPending(): void {}

  /** A host hook right after a successful write (the TUI closes the dialog here; the re-read follows). */
  protected afterSave(): void {}

  /** Clear the project's "always allow inline" approval (plugin storage, not the config file). */
  async resetApproval(): Promise<void> {
    this.saving = true
    this.changed()
    try {
      await this.api().resetInlineApproval()
    } catch (error) {
      this.saving = false
      this.changed()
      this.deps.notify({ kind: "resetFailed", error: errorText(error) })
      return
    }
    this.deps.notify({ kind: "approvalReset" })
    await this.load()
    this.saving = false
    this.changed()
  }

  /** Remove the plugin entry from the project file, after a confirmation — back to the global options. */
  async useGlobal(): Promise<void> {
    const source = this.source
    if (!source || source.scope !== "project") return
    if (!(await this.deps.confirmReturn({ file: source.path }))) return
    this.saving = true
    this.changed()
    try {
      await this.api().saveSettings({ file: source.path, removeEntry: true })
    } catch (error) {
      this.saving = false
      this.changed()
      this.deps.notify({ kind: "removeFailed", error: errorText(error) })
      return
    }
    this.deps.notify({ kind: "returned" })
    this.scopeChosen = false
    this.expectation = { file: source.path, patch: {}, removeEntry: true }
    await this.reloadRetrying()
    this.expectation = null
    this.saving = false
    this.changed()
  }
}

export function sliceProvider(key: string): string {
  return key.slice("providerConcurrency.".length)
}

/** The row titles, in the words the desktop page uses (a host may translate; the TUI has no i18n). */
export const ROW_TITLES: Record<string, string> = {
  inline: "Inline Workflows",
  inlineCapabilities: "Inline capabilities",
  notify: "Notifications",
  startMode: "Workflow start mode",
  retention: "After success",
  maxConcurrentUnits: "Units in flight",
  maxConcurrentRuns: "Runs in parallel",
  "limits.maxUnits": "Units per Run",
  "limits.maxItemsPerCall": "Items per call",
  "limits.maxUnitSteps": "Steps per Unit",
  "gateway.enabled": "Run Gateway",
  "gateway.bind": "Bind",
  "gateway.port": "Port",
  "gateway.auth": "Auth",
  "gateway.allowedOrigins": "Allowed origins",
  "gateway.web": "Web app",
  askGraceMinutes: "Ask grace minutes",
}

/** The text a single-line host shows for a value: an array joins with `separator`, which defaults to one item per
 * line — a single-line host passes `", "` (a list of origins reads badly down the page). */
export function displayValue(value: unknown, separator = "\n"): string {
  if (Array.isArray(value)) return value.join(separator)
  return formatValue(value)
}

/** Re-exported for hosts that only need the draft's value rules. */
export { formatValue, isValidValue, parseText }

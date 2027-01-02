/**
 * The desktop Settings › Workflows page: state controller and views. Registered from `./init.ts` with
 * `ctx.AddSettingsPage`; the same module builds the page's search index entries.
 *
 * The state and every action live in the shared, node-free `src/ui/settings-state.ts` (the TUI page builds on the
 * same class); this module adds the desktop's own pieces: the host editors whose text drifts from the draft, the
 * `@opencode/ui` node tree, the translated notices and the add-a-limit row's widgets. Every load and action runs
 * from an async handler — a render only reads state and schedules the fields' text sync on a microtask.
 */
import ui from "@opencode/ui"

import { isIp, isValidValue, NUMBER_KEYS, parseText } from "../ui/settings-draft"
import type { ConfigEntry, SaveTarget } from "../ui/settings-source"
import { formatValue, SettingsState, type ProviderRef, type SettingsNotice } from "../ui/settings-state"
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
const EDITOR_KEYS = [...NUMBER_KEYS, "gateway.bind", "gateway.allowedOrigins"] as const

/** The `{ count }` shape: a `ui.settingsRow` plus its search id and catalog key. */
const MUTED = Object.freeze({ color: "text-weak" as const, size: 12 })
const WARN = Object.freeze({ color: "status-warning" as const, size: 12 })
const FIELD_W = Object.freeze({ w: 160 })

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
    entry("startMode", "startMode", "start mode background sync wait"),
    entry("notify", "notify", "notify notification background run"),
    entry("retention", "retention", "retention cleanup unit sessions delete keep"),
    entry("askGraceMinutes", "askGraceMinutes", "ask grace minutes recommended auto answer deadline"),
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

export class SettingsController extends SettingsState {
  /** Bumped on every state change; a render reads it in its memo key. */
  version = 0
  /** The provider picked in the add-a-limit row. */
  addProvider: string | null = null
  /** The bind picker is in "IP address" mode: the field shows even while the draft holds no IP yet. */
  private bindIpMode = false

  /** The fields' editors, created once (a render must not call `CreateEditor`). */
  private readonly editors = new Map<string, Editor>()
  private readonly addEditor: Editor
  /** Per-provider limit editors, by provider id — created lazily outside renders, in sorted order. */
  private readonly providerEditors = new Map<string, Editor>()
  /** The text each editor's draft value was last applied from — typing drifts from it. */
  private readonly synced = new Map<string, string>()
  private readonly providerSynced = new Map<string, string>()
  private addSynced = ""
  private driftQueued = false

  constructor(private readonly page: SettingsDeps) {
    super({
      notify: (notice) => this.notice(notice),
      confirmReturn: ({ file }) =>
        page.ctx.GetService("Dialog").ConfirmAsync({
          title: t(page.ctx, "settings.confirmReturnTitle"),
          body: t(page.ctx, "settings.confirmReturnBody", { file }),
          confirmLabel: t(page.ctx, "settings.confirmReturn"),
          destructive: true,
        }),
      changed: () => this.bump(),
      // The GUI VM has no `setTimeout`: the shared retry loop waits through the host's `task` library.
      sleep: (ms) => new Promise<void>((resolve) => task.delay(ms / 1000, resolve)),
    })
    for (const key of EDITOR_KEYS) this.editors.set(key, page.ctx.CreateEditor())
    this.addEditor = page.ctx.CreateEditor()
  }

  // -------------------------------------------------------------------------------------------------------------
  // The host's I/O and redraw
  // -------------------------------------------------------------------------------------------------------------

  protected api() {
    return createApi(this.page.server, this.directory)
  }

  protected async fetchEntries(): Promise<ConfigEntry[]> {
    const res = await (this.page.server as unknown as ServerRequests).RequestAsync<unknown>(
      "GET",
      "/api/config",
      undefined,
      this.directory ? { directory: this.directory } : undefined,
    )
    // The host wraps the body (`flows.ts` reads `json.data`); an array means the host passed it through.
    const body = res.json
    return (Array.isArray(body) ? body : ((body as { data?: ConfigEntry[] } | undefined)?.data ?? [])) as ConfigEntry[]
  }

  protected async fetchProviders(): Promise<readonly ProviderRef[]> {
    return providersOf(this.page.ctx)
  }

  private bump(): void {
    this.version += 1
    this.page.changed()
  }

  private notice(notice: SettingsNotice): void {
    const ctx = this.page.ctx
    switch (notice.kind) {
      case "saved":
        toast(
          ctx,
          t(ctx, "settings.saved"),
          notice.restart
            ? t(ctx, "settings.restartToast")
            : notice.cancelled
              ? t(ctx, "settings.savedCancelled")
              : undefined,
          "success",
        )
        return
      case "saveFailed":
        toast(ctx, t(ctx, "settings.saveFailed", { error: notice.error }), undefined, "error")
        return
      case "approvalReset":
        toast(ctx, t(ctx, "settings.approvalReset"), undefined, "success")
        return
      case "resetFailed":
        toast(ctx, t(ctx, "settings.saveFailed", { error: notice.error }), undefined, "error")
        return
      case "returned":
        toast(ctx, t(ctx, "settings.returned"), undefined, "success")
        return
      case "removeFailed":
        toast(ctx, t(ctx, "settings.removeFailed", { error: notice.error }), undefined, "error")
        return
    }
  }

  // -------------------------------------------------------------------------------------------------------------
  // Host hooks the shared state calls
  // -------------------------------------------------------------------------------------------------------------

  protected afterLoad(): void {
    this.addProvider = null
    this.seedEditors()
    this.syncProviderEditors()
  }

  protected afterDiscard(): void {
    // Discard can bring provider keys back (a removal that was never saved) — their editors must come back too.
    this.seedEditors()
    this.syncProviderEditors()
  }

  /** The last keystrokes before a save click. */
  protected applyPending(): void {
    this.applyDrift()
  }

  /** A readable name for a blocked setting, in the page's words (the shared default is English). */
  blockedTitle(key: string): string {
    const ctx = this.page.ctx
    if (key.startsWith("providerConcurrency."))
      return `${t(ctx, "settings.providers")}: ${this.providerName(key.slice("providerConcurrency.".length))}`
    return t(ctx, `settings.${key}.title`)
  }

  // -------------------------------------------------------------------------------------------------------------
  // Provider rows — the desktop edits them through host editors
  // -------------------------------------------------------------------------------------------------------------

  removeProvider(id: string): void {
    this.draft?.reset(`providerConcurrency.${id}`)
    this.providerEditors.delete(id)
    this.providerSynced.delete(id)
    this.bump()
  }

  pickProvider(id: string | undefined): void {
    this.addProvider = id ?? null
    this.bump()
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
    this.bump()
  }

  private addValid(): boolean {
    // Same digits-only rule as the field rows: "1e3"/"0x10"/"+5" are junk, not numbers.
    const text = this.addEditor.Text().trim()
    if (text === "") return true
    return /^\d+$/.test(text) && Number(text) > 0
  }

  private addReady(): boolean {
    return this.addProvider !== null && this.addValid() && this.addEditor.Text().trim() !== ""
  }

  /** Create-if-absent, never from a render: seeds the editor with `text` and marks it synced. */
  private ensureProviderEditor(id: string, text: string): Editor {
    let editor = this.providerEditors.get(id)
    if (!editor) {
      editor = this.page.ctx.CreateEditor()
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

  // -------------------------------------------------------------------------------------------------------------
  // Field text: the host editors own their text; the draft syncs from it one microtask after a render sees drift
  // -------------------------------------------------------------------------------------------------------------

  /** What the field for `key` shows: the draft's value, else the effective option. */
  private display(key: string): string {
    return formatValue(this.value(key))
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
    this.bump()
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
      this.applyText(key, text)
    }
    for (const [id, editor] of this.providerEditors) {
      const key = `providerConcurrency.${id}`
      const text = editor.Text()
      if (text === this.providerSynced.get(id)) continue
      this.providerSynced.set(id, text)
      this.applyText(key, text)
    }
    const add = this.addEditor.Text()
    if (add !== this.addSynced) this.addSynced = add
    this.bump()
  }

  /** Fold a field's text into the draft (empty resets the key) without a second redraw. */
  private applyText(key: string, text: string): void {
    const value = parseText(key, text)
    if (value === null) this.draft?.reset(key)
    else this.edit(key, value)
  }

  // -------------------------------------------------------------------------------------------------------------
  // Derived state a render reads
  // -------------------------------------------------------------------------------------------------------------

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
    return !isValidValue(key, parseText(key, text))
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
    return view.Memo("settings", version, () => this.pageView())
  }

  renderActions(view: View): UiNode | null {
    const ctx = this.page.ctx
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

  private pageView(): UiNode | null {
    const ctx = this.page.ctx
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
   * text on every desktop ≥2.6.0 — a `ui.segmented` draws labels only from 2.6.4. */
  private scopeButton(scope: "global" | "project"): UiNode {
    return ui.button({
      text: t(this.page.ctx, scope === "global" ? "settings.scope.global" : "settings.scope.project"),
      variant: this.scope === scope ? "primary" : "outline",
      onPress: () => this.setScope(scope),
    })
  }

  private header(target: SaveTarget | null): UiNode {
    const ctx = this.page.ctx
    const saved =
      target &&
      (target.editable
        ? this.fileExists(target.file)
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
            ui.text(t(ctx, "settings.globalOverridden", { file: this.source.path ?? "" }), WARN),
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
    const value = this.defaultValue(key)
    return value === undefined ? undefined : { count: value }
  }

  /** One switch control wired to a draft key. */
  private switchRow(rows: UiNode[], id: string, key: string): void {
    rows.push(
      ...row(
        this.page.ctx,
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
        this.page.ctx,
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
        this.page.ctx,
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
    const ctx = this.page.ctx
    const options: UiSelectOption[] = [
      { value: "loopback", label: t(ctx, "settings.gateway.bind.loopback") },
      { value: "lan", label: t(ctx, "settings.gateway.bind.lan") },
      { value: "tailscale", label: t(ctx, "settings.gateway.bind.tailscale") },
      { value: "ip", label: t(ctx, "settings.gateway.bind.ip") },
    ]
    const field = this.editors.get("gateway.bind")!
    rows.push(
      ...row(
        ctx,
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
    const ctx = this.page.ctx
    const rows: UiNode[] = []
    this.selectRow(rows, "inline", "inline", [
      { value: "ask", label: t(ctx, "settings.inline.ask") },
      { value: "allow", label: t(ctx, "settings.inline.allow") },
      { value: "deny", label: t(ctx, "settings.inline.deny") },
    ])
    this.switchRow(rows, "inlineCapabilities", "inlineCapabilities")
    this.selectRow(rows, "startMode", "startMode", [
      { value: "background", label: t(ctx, "settings.startMode.background") },
      { value: "sync", label: t(ctx, "settings.startMode.sync") },
    ])
    this.switchRow(rows, "notify", "notify")
    this.selectRow(rows, "retention", "retention", [
      { value: "keep", label: t(ctx, "settings.retention.keep") },
      { value: "delete-on-success", label: t(ctx, "settings.retention.delete") },
    ])
    this.fieldRow(rows, "askGraceMinutes", "askGraceMinutes")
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
    const ctx = this.page.ctx
    const rows: UiNode[] = []
    this.fieldRow(rows, "maxConcurrentUnits", "maxConcurrentUnits")
    this.fieldRow(rows, "maxConcurrentRuns", "maxConcurrentRuns")
    this.fieldRow(rows, "limits.maxUnits", "limits.maxUnits")
    this.fieldRow(rows, "limits.maxItemsPerCall", "limits.maxItemsPerCall")
    this.fieldRow(rows, "limits.maxUnitSteps", "limits.maxUnitSteps")
    return card(t(ctx, "settings.limits"), rows)
  }

  private providersCard(): UiNode {
    const ctx = this.page.ctx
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

  private gatewayCard(): UiNode {
    const ctx = this.page.ctx
    const url = this.info?.gateway.url ?? null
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

/** The host's Toast service. */
function toast(ctx: PluginContext, title: string, description?: string, variant?: ToastVariant): void {
  ctx.GetService("Toast").Show({ title, ...(description ? { description } : {}), ...(variant ? { variant } : {}) })
}

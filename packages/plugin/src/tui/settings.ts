/**
 * The TUI's Workflows settings page (`/workflows settings`): a cursor over the shared row model
 * (`src/ui/settings-rows.ts`) with the same option semantics as the desktop Settings › Workflows page
 * (`src/gui-ps/settings.ts`) — both build on `src/ui/settings-state.ts`.
 *
 * Two things are the TUI's own. A terminal row cannot own its text the way a GUI input does, so an edit is a
 * transient input opened on Enter and applied to the draft at once. And the page has no i18n: like the rest of the
 * TUI, its words are English literals.
 */
import type { WorkflowApi } from "../ui/api"
import { remainingProviders, settingsGroups, type SettingsGroup, type SettingsRow } from "../ui/settings-rows"
import type { ConfigEntry } from "../ui/settings-source"
import { SettingsState, type ProviderRef, type SettingsNotice } from "../ui/settings-state"

export type { SettingsGroup, SettingsRow } from "../ui/settings-rows"

export type ToastVariant = "info" | "success" | "warning" | "error"

/** What the page needs from the TUI host. */
export interface SettingsDeps {
  api: WorkflowApi
  /** `GET /api/config` for the location, as document entries ordered lowest → highest. */
  config: () => Promise<ConfigEntry[]>
  /** The host's provider catalog (id + display name), for the add-a-limit row. */
  providers: () => Promise<readonly ProviderRef[]>
  /** The location directory a project scope roots its file in. */
  directory: string | undefined
  readonly toast: (message: string, variant?: ToastVariant) => void
  /** Called after every state change (the view redraws). */
  readonly changed: () => void
  /** Waits before a retried read; tests pass a no-op. */
  readonly sleep?: (ms: number) => Promise<void>
  /** The page wants to be closed (a save swapped the plugin generation and took its keys). */
  readonly onSaved: () => void
  /**
   * Rebuild every loaded location from the config on disk (`POST /api/location/reload`). The plugin's options are read
   * once per setup, so without this a saved `gateway.port`/`bind`/`auth` (or `inline`, the limits) keeps its old value
   * until OpenCode restarts. Pending permissions and forms are cancelled; running Runs continue.
   */
  readonly reloadLocations: () => Promise<void>
}

/**
 * The page's state and actions. A view reads {@link groups} (a pure function of the state) and routes keys into
 * {@link activate}; everything asynchronous goes through the deps.
 *
 * The page lives in a dialog, and the host's plugin sub-dialogs (`dialog.select`/`prompt`/`confirm`) *replace* the
 * dialog stack — they would unmount this page mid-flow. So the page owns its own sub-modes instead: a provider
 * picker, a number prompt and a yes/no confirmation drawn by the view inside the same dialog.
 */
export class SettingsPage extends SettingsState {
  /** The cursor: an index into {@link selectable}. */
  cursor = 0
  /** The key whose input is open, or null. */
  editing: string | null = null
  /** A sub-mode drawn in place of the row list: picking a provider, typing its limit, or confirming a return. */
  mode: PageMode = { kind: "browse" }

  constructor(private readonly tui: SettingsDeps) {
    super({
      notify: (notice) => tui.toast(noticeText(notice), noticeVariant(notice)),
      confirmReturn: async ({ file }) => {
        // Draw the confirmation in the page, then answer once the person picks: the host's own confirm dialog would
        // replace this page's dialog and take it off the screen. One question at a time — a second ask while one is
        // pending would overwrite the parked resolver and strand the first caller.
        if (this.mode.kind === "confirm-return") return false
        this.mode = { kind: "confirm-return", file }
        this.changed()
        return new Promise<boolean>((resolve) => {
          this.answerConfirm = resolve
        })
      },
      changed: () => tui.changed(),
      ...(tui.sleep ? { sleep: tui.sleep } : {}),
      reloadLocations: () => tui.reloadLocations(),
    })
    this.directory = tui.directory
  }

  /** A successful save closes the page: the config write swaps the plugin generation, which disposes every keymap
   * layer this page registered while the dialog itself stays mounted — it would keep drawing but ignore keys. The
   * toast reports the save and the next open loads the new generation. */
  protected afterSave(): void {
    this.tui.onSaved()
  }

  /** Resolves the pending {@link confirmReturn} once the person answers the in-page confirmation. */
  private answerConfirm: ((ok: boolean) => void) | null = null

  protected api(): WorkflowApi {
    return this.tui.api
  }

  protected fetchEntries(): Promise<ConfigEntry[]> {
    return this.tui.config()
  }

  protected fetchProviders(): Promise<readonly ProviderRef[]> {
    return this.tui.providers()
  }

  /** Every state change clamps the cursor first: the rows can shrink (gateway off, a provider removed, discard),
   * and a cursor left past the end would make Enter a no-op and hide the highlight. */
  protected changed(): void {
    this.clampCursor()
    super.changed()
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Rows
  // ---------------------------------------------------------------------------------------------------------------

  /** Every row, grouped into the page's sections (`groups` is rebuilt from the state on every read). */
  groups(): SettingsGroup[] {
    return settingsGroups(this)
  }

  /** The selectable rows, top to bottom — the cursor indexes this list. */
  selectable(): SettingsRow[] {
    return this.groups().flatMap((group) => group.rows.filter((row) => row.kind !== "info"))
  }

  /** The providers that do not carry a limit yet — the add-a-limit row filters the catalog with this. */
  providersToAdd(): readonly ProviderRef[] {
    return remainingProviders(this)
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Cursor and activation
  // ---------------------------------------------------------------------------------------------------------------

  /** Keep the cursor inside the row set after the rows shrink. */
  clampCursor(): void {
    const count = this.selectable().length
    this.cursor = count === 0 ? 0 : Math.max(0, Math.min(count - 1, this.cursor))
  }

  move(delta: number): void {
    const rows = this.selectable()
    const count = rows.length
    if (count === 0) return
    // A disabled action row (mid-save, or a provider limit during a save) is not a rest stop: skip it so Enter is
    // never a silent no-op. A full pass with everything disabled stops at the old position.
    let next = this.cursor
    for (let step = 0; step < count; step++) {
      next = (next + delta + count) % count
      if (!rows[next]?.disabled) break
    }
    this.cursor = next
    this.changed()
  }

  /** Put the cursor on a row. A no-op when it is already there: the row's hover handler calls this on every mouse
   * move, and a bump would rebuild the whole page for nothing. */
  select(id: string): void {
    const index = this.selectable().findIndex((row) => row.id === id)
    if (index < 0 || index === this.cursor) return
    this.cursor = index
    this.changed()
  }

  current(): SettingsRow | undefined {
    return this.selectable()[this.cursor]
  }

  /**
   * Enter on the cursor row: a switch flips, a select advances (the scope row flips the scope), a text row opens its
   * input (`"edit"` tells the view to focus it), an action row runs — the add-a-limit row opens the page's own
   * provider picker, which the view draws from `mode`.
   */
  activate(row: SettingsRow | undefined): "edit" | void {
    if (!row || row.disabled) return
    switch (row.kind) {
      case "switch":
        if (row.key) this.setOption(row.key, this.value(row.key) !== true)
        return
      case "select":
        if (row.action?.kind === "set-scope") this.setScope(row.action.scope)
        else if (row.key && row.options)
          this.cycle(
            row.key,
            row.options.map((option) => option.value),
          )
        return
      case "text":
        if (row.key) this.startEditing(row.key)
        return "edit"
      case "action":
        if (row.action?.kind === "add-provider") {
          this.startProviderPicker()
          return
        }
        // A provider row is `kind: "text"` (its removal is the `d` binding), so no `remove-provider` arm is needed.
        if (row.action?.kind === "reset-approval") void this.resetApproval()
        else if (row.action?.kind === "return-global") void this.useGlobal()
        return
      case "info":
        return
    }
  }

  /** Left/right on a select row: the scope row flips the scope, any other cycles its options. */
  cycleRow(row: SettingsRow | undefined, delta: number): void {
    if (!row || row.kind !== "select") return
    if (row.action?.kind === "set-scope") this.setScope(this.scope === "project" ? "global" : "project")
    else if (row.key && row.options)
      this.cycle(
        row.key,
        row.options.map((option) => option.value),
        delta,
      )
  }

  removeProviderLimit(id: string): void {
    this.draft?.reset(`providerConcurrency.${id}`)
    this.changed()
  }

  startEditing(key: string): void {
    this.editing = key
    this.changed()
  }

  /** Close the open input, applying its text when `text` is given (Esc passes nothing). */
  stopEditing(text?: string): void {
    const key = this.editing
    this.editing = null
    // `setText` already redraws; only an Esc (no text) needs its own bump to drop the input from the view.
    if (key !== null && text !== undefined) this.setText(key, text)
    else this.changed()
  }

  // ---------------------------------------------------------------------------------------------------------------
  // In-page sub-modes — the host's own dialogs would replace (and so unmount) this page
  // ---------------------------------------------------------------------------------------------------------------

  /** Show the provider picker: the catalog minus the providers that already carry a limit. */
  startProviderPicker(): void {
    this.mode = { kind: "pick-provider", cursor: 0 }
    this.changed()
  }

  /** Move the provider picker's cursor. */
  movePicker(delta: number): void {
    if (this.mode.kind !== "pick-provider") return
    const count = this.providersToAdd().length
    if (count === 0) return
    const next = (this.mode.cursor + delta + count) % count
    this.mode = { kind: "pick-provider", cursor: next }
    this.changed()
  }

  /** Enter the limit prompt for the picked provider. */
  pickProvider(): void {
    if (this.mode.kind !== "pick-provider") return
    const provider = this.providersToAdd()[this.mode.cursor]
    if (!provider) return
    this.mode = { kind: "provider-limit", id: provider.id, text: "" }
    this.changed()
  }

  /** The text of the limit prompt, as the input reports it. Typing does not re-render the page (the input owns its
   * text), but clearing a rejection must, or the field would keep the error colour while the person fixes it. */
  setPromptText(text: string): void {
    if (this.mode.kind !== "provider-limit") return
    if (!this.mode.rejected) {
      this.mode = { ...this.mode, text }
      return
    }
    this.mode = { ...this.mode, text, rejected: false }
    this.changed()
  }

  /** Whether the limit prompt's text is a positive integer. */
  static validLimit(text: string): boolean {
    return /^\d+$/.test(text.trim()) && Number(text) > 0
  }

  /**
   * Submit the limit prompt: a positive integer adds the limit and closes the prompt; anything else keeps the prompt
   * open and marks the text invalid, so the rejection is visible instead of a silent no-op.
   */
  submitPrompt(): void {
    if (this.mode.kind !== "provider-limit") return
    if (!SettingsPage.validLimit(this.mode.text)) {
      this.mode = { ...this.mode, rejected: true }
      this.changed()
      return
    }
    this.draft?.set(`providerConcurrency.${this.mode.id}`, Number(this.mode.text.trim()))
    this.mode = { kind: "browse" }
    this.changed()
  }

  /** Answer the in-page "return to the global options?" confirmation. */
  answerReturn(ok: boolean): void {
    if (this.mode.kind !== "confirm-return") return
    this.mode = { kind: "browse" }
    this.changed()
    const resolve = this.answerConfirm
    this.answerConfirm = null
    resolve?.(ok)
  }

  /**
   * Leave whatever is open — a sub-mode or an inline field — as the dialog is being closed. The host's `onClose` runs
   * this, so a reopened page starts in browse mode instead of showing a field whose typed text is already gone (the
   * browse layers would be disabled, leaving only Esc that closes the editor).
   */
  closeMode(): void {
    this.editing = null
    if (this.mode.kind === "browse") {
      this.changed()
      return
    }
    if (this.mode.kind === "confirm-return") {
      this.answerReturn(false)
      return
    }
    this.mode = { kind: "browse" }
    this.changed()
  }
}

/** What the page draws in place of its row list. `browse` is the normal list. */
export type PageMode =
  | { readonly kind: "browse" }
  | { readonly kind: "pick-provider"; readonly cursor: number }
  | { readonly kind: "provider-limit"; readonly id: string; readonly text: string; readonly rejected?: boolean }
  | { readonly kind: "confirm-return"; readonly file: string }

/** A notice as the TUI's toast text. */
export function noticeText(notice: SettingsNotice): string {
  switch (notice.kind) {
    case "saved":
      // A save reloads every location, and that reload cancels pending permissions and forms: say so instead of
      // reporting a clean save over someone's unanswered approval.
      if (notice.restart) return "Options saved. Gateway options apply after OpenCode restarts."
      return notice.cancelled
        ? "Options saved. Pending approvals and questions were cancelled by the reload."
        : "Options saved."
    case "saveFailed":
      return `Not saved: ${notice.error}`
    case "approvalReset":
      return "The next inline Workflow asks again."
    case "resetFailed":
      return `Not reset: ${notice.error}`
    case "returned":
      return "Returned to the global options."
    case "removeFailed":
      return `Not removed: ${notice.error}`
  }
}

export function noticeVariant(notice: SettingsNotice): ToastVariant {
  switch (notice.kind) {
    case "saved":
    case "approvalReset":
    case "returned":
      return "success"
    case "saveFailed":
    case "resetFailed":
    case "removeFailed":
      return "error"
  }
}

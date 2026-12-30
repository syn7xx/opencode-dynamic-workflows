/**
 * The TUI settings page (`/workflows settings`): sections from `SettingsPage.groups()`, a cursor over the
 * selectable rows, an inline `<input>` for a text row, and the Save/Discard/Reload hints. The controller
 * (`./settings.ts`) owns all state; this file only lays it out and routes keys.
 *
 * The page is shown as a dialog (`ctx.ui.dialog.show`), not as a router page: closing it (Esc) just closes the
 * dialog, so the chat behind it stays exactly as it was. That is why the keymap layers use the `modal` mode — the
 * layer of a dialog view only sees keys while the dialog is open.
 *
 * Values sit in their own column right after the labels: one left edge for every value, so numbers line up, and an
 * open editor starts exactly where the value stood (a terminal input draws its text from its own left edge).
 *
 * Solid reactivity comes from one `version` signal the controller bumps on every change (`deps.changed`): the whole
 * page is a memo of it over the plain controller state, so nothing drawn reads the controller outside that memo.
 */
import type { Context } from "@opencode/plugin/tui/context"
import type { BoxRenderable, InputRenderable, ScrollBoxRenderable } from "@opentui/core"
import { useTerminalDimensions } from "@opentui/solid"
import { createEffect, createMemo, createSignal, For, on, Show } from "solid-js"

import { truncate } from "../ui/format"
import type { SettingsPage, SettingsRow } from "./settings"
import { KeyHints } from "./ui"

export function SettingsScreen(props: {
  context: Context
  page: SettingsPage
  /** Bumped by the controller on every state change. */
  version: () => number
  active: () => boolean
  onExit: () => void
}) {
  const ctx = props.context
  const dims = useTerminalDimensions()
  const page = props.page
  const th = () => ctx.theme
  let input: InputRenderable | undefined
  let prompt: InputRenderable | undefined
  /** The row list's box and the boxes of its rows, so the cursor can be scrolled into view: `ScrollBoxRenderable` has
   * no focus-follow, and the page's layer eats j/k before the box could scroll. */
  let scroller: ScrollBoxRenderable | undefined
  const rowBoxes = new Map<string, BoxRenderable>()

  // The page can live in a dialog, which is smaller than the terminal: measure its own frame, and only fall back to
  // the terminal dimensions before the first layout pass has run.
  const [measured, setMeasured] = createSignal(0)
  let frame: BoxRenderable | undefined

  const width = () => Math.max(20, (measured() || dims().width) - 4)

  /** The label column is as wide as the longest label on the page (plus a two-cell gap), so the values start right
   * after the labels — a column of values, not a value drifting toward the middle of a wide dialog. A fixed x is
   * also what keeps the editor in place: a terminal input draws its text from its own left edge, so a value pushed
   * to the row's right edge would jump the moment it opened. */
  const labelWidth = () => {
    let widest = 0
    for (const group of model().groups)
      for (const row of group.rows) if (row.kind !== "info") widest = Math.max(widest, row.title.length)
    return Math.max(14, Math.min(Math.floor(width() * 0.6), widest + 2))
  }
  const valueWidth = () => Math.max(8, width() - labelWidth() - 2)

  /** How many lines the row list needs: section titles (with their top padding) plus each row and its help line. */
  const contentHeight = () => {
    let lines = 0
    for (const group of model().groups) {
      lines += 2 // the section title plus its top padding
      for (const row of group.rows) lines += row.help ? 2 : 1
    }
    return lines
  }
  /** The chrome around the list: the header line, the optional error/warning lines, and the footer band (margin,
   * border, padding, the hint line(s) and the trailing padding). Counting it keeps the dialog from outgrowing the
   * screen on a long list. */
  const chromeHeight = () => 1 + (model().error ? 1 : 0) + (model().blocked.length > 0 ? 1 : 0) + 6
  /** The list's height: the content, capped by the terminal minus the chrome — so the dialog shrinks to the page
   * instead of filling the screen. Only the terminal bounds it: the frame is content-sized and centred, so it cannot
   * bound its own height (and `measured` is its width). */
  const listHeight = () => {
    const available = Math.max(6, dims().height - chromeHeight())
    return Math.max(4, Math.min(contentHeight() + 1, available))
  }

  // Everything the page draws is a pure function of the controller's state; `version` is what makes it reactive —
  // the controller is a plain object, so every dynamic read must happen inside this memo.
  const model = createMemo(() => {
    void props.version()
    const groups = page.groups()
    const order: string[] = []
    for (const group of groups) for (const row of group.rows) if (row.kind !== "info") order.push(row.id)
    return {
      groups,
      order,
      editing: page.editing,
      canSave: page.canSave,
      canDiscard: page.canDiscard,
      saving: page.saving,
      error: page.error,
      loaded: page.out !== null && page.info !== null,
      project: page.scope === "project",
      blocked: page.blockedKeys().map((key) => page.blockedTitle(key)),
      cursor: page.cursor,
    }
  })

  // Keep the selected row on screen: with ~44 rows the Gateway and provider rows sit below the fold, and a cursor that
  // moved there would highlight an invisible row (Enter would then toggle something the person cannot see).
  createEffect(
    on(props.version, () => {
      const row = page.current()
      const box = row ? rowBoxes.get(row.id) : undefined
      if (!box || !scroller) return
      scroller.scrollChildIntoView(box, { align: "nearest", inset: 1 })
    }),
  )

  // A field that just opened takes the focus (the input mounts in the same render as the flag flips); the limit
  // prompt does the same when its sub-mode appears.
  createEffect(
    on(props.version, () => {
      if (page.editing !== null) input?.focus()
      if (page.mode.kind === "provider-limit") prompt?.focus()
    }),
  )

  // --- keys --------------------------------------------------------------------------------------------------

  /** Whether no field is open — read through `version` so the host sees the flag flip. */
  const browsing = () => {
    void props.version()
    return page.editing === null && page.mode.kind === "browse"
  }

  /** The page's own sub-mode — read through `version` so the host sees it flip. */
  const mode = () => {
    void props.version()
    return page.mode
  }

  ctx.keymap.layer(() => ({
    mode: "modal",
    enabled: () => props.active() && browsing(),
    priority: 80,
    commands: [
      { title: "Down", group: "Settings", bind: "j", run: () => page.move(1) },
      { title: "Down", group: "Settings", bind: "down", run: () => page.move(1) },
      { title: "Up", group: "Settings", bind: "k", run: () => page.move(-1) },
      { title: "Up", group: "Settings", bind: "up", run: () => page.move(-1) },
      { title: "Page down", group: "Settings", bind: "pagedown", run: () => page.move(listHeight() - 2) },
      { title: "Page up", group: "Settings", bind: "pageup", run: () => page.move(-(listHeight() - 2)) },
      { title: "Next value", group: "Settings", bind: "right", run: () => page.cycleRow(page.current(), 1) },
      { title: "Next value", group: "Settings", bind: "l", run: () => page.cycleRow(page.current(), 1) },
      { title: "Previous value", group: "Settings", bind: "left", run: () => page.cycleRow(page.current(), -1) },
      { title: "Previous value", group: "Settings", bind: "h", run: () => page.cycleRow(page.current(), -1) },
      { title: "Change", group: "Settings", bind: "return", run: () => void activate(page.current()) },
      {
        title: "Remove",
        group: "Settings",
        bind: "d",
        enabled: () => browsing() && page.current()?.action?.kind === "remove-provider",
        run: () => {
          const row = page.current()
          if (row?.action?.kind === "remove-provider") page.removeProviderLimit(row.action.id)
        },
      },
      { title: "Save", group: "Settings", bind: "s", enabled: () => model().canSave, run: () => void page.save() },
      { title: "Discard", group: "Settings", bind: "u", enabled: () => model().canDiscard, run: () => page.discard() },
      { title: "Reload", group: "Settings", bind: "r", run: () => void page.load() },
      { title: "Close", group: "Settings", bind: "escape", run: () => props.onExit() },
      { title: "Close", group: "Settings", bind: "backspace", run: () => props.onExit() },
    ],
  }))

  // While a field is open, only Escape and Enter are ours: the input owns the rest of the typing.
  ctx.keymap.layer(() => ({
    mode: "modal",
    enabled: () => props.active() && !browsing(),
    priority: 90,
    commands: [{ title: "Cancel editing", group: "Settings", bind: "escape", run: () => page.stopEditing() }],
  }))

  /** The provider picker: its own cursor and keys, above the row list's layer. */
  ctx.keymap.layer(() => ({
    mode: "modal",
    enabled: () => props.active() && mode().kind === "pick-provider",
    priority: 92,
    commands: [
      { title: "Down", group: "Settings", bind: "down", run: () => page.movePicker(1) },
      { title: "Down", group: "Settings", bind: "j", run: () => page.movePicker(1) },
      { title: "Up", group: "Settings", bind: "up", run: () => page.movePicker(-1) },
      { title: "Up", group: "Settings", bind: "k", run: () => page.movePicker(-1) },
      { title: "Pick", group: "Settings", bind: "return", run: () => page.pickProvider() },
      { title: "Cancel", group: "Settings", bind: "escape", run: () => page.closeMode() },
    ],
  }))

  // The limit prompt's input owns the typing; Enter submits it, Escape backs out. The submit key is handled by the
  // input itself (`onSubmit`), so only Escape needs a binding here.
  ctx.keymap.layer(() => ({
    mode: "modal",
    enabled: () => props.active() && mode().kind === "provider-limit",
    priority: 92,
    commands: [{ title: "Cancel", group: "Settings", bind: "escape", run: () => page.closeMode() }],
  }))

  // The "return to the global options?" confirmation: two answers, nothing else.
  ctx.keymap.layer(() => ({
    mode: "modal",
    enabled: () => props.active() && mode().kind === "confirm-return",
    priority: 92,
    commands: [
      { title: "Confirm", group: "Settings", bind: "return", run: () => page.answerReturn(true) },
      { title: "Confirm", group: "Settings", bind: "y", run: () => page.answerReturn(true) },
      { title: "Cancel", group: "Settings", bind: "escape", run: () => page.answerReturn(false) },
      { title: "Cancel", group: "Settings", bind: "n", run: () => page.answerReturn(false) },
    ],
  }))

  // --- view --------------------------------------------------------------------------------------------------

  const hints = () => [
    { key: "↑↓", label: "move", run: () => page.move(1) },
    { key: "←→", label: "value", run: () => page.cycleRow(page.current(), 1) },
    { key: "enter", label: "change", run: () => void activate(page.current()) },
    ...(model().canSave ? [{ key: "s", label: "save", run: () => void page.save() }] : []),
    ...(model().canDiscard ? [{ key: "u", label: "discard", run: () => page.discard() }] : []),
    { key: "r", label: "reload", run: () => void page.load() },
    { key: "esc", label: "close", run: () => props.onExit() },
  ]

  /** The keys the open sub-mode takes — the footer follows whatever is actually on screen. */
  const subModeHints = () => {
    const m = mode()
    if (m.kind === "pick-provider")
      return [
        { key: "↑↓", label: "move", run: () => page.movePicker(1) },
        { key: "enter", label: "pick", run: () => page.pickProvider() },
        { key: "esc", label: "cancel", run: () => page.closeMode() },
      ]
    if (m.kind === "provider-limit")
      return [
        { key: "enter", label: "add", run: () => page.submitPrompt() },
        { key: "esc", label: "cancel", run: () => page.closeMode() },
      ]
    return [
      { key: "y", label: "remove", run: () => page.answerReturn(true) },
      { key: "n", label: "keep", run: () => page.answerReturn(false) },
    ]
  }

  /** Enter (or a click) on a row. The add-a-limit row opens the page's own provider picker (`subMode`), which is
   * drawn in place — the host's `dialog.select`/`prompt` would replace this dialog and take the page off screen. */
  const activate = async (row: SettingsRow | undefined) => {
    if (!row || row.disabled) return
    page.select(row.id)
    const result = page.activate(row)
    if (result === "edit") input?.focus()
  }

  /** The width of an open editor: the value's own width plus a caret cell, so the chip stays tight. */
  const editorWidth = (row: SettingsRow) =>
    Math.max(6, Math.min(valueWidth(), Math.max((row.value ?? "").length + 2, (row.placeholder ?? "").length + 2)))

  /** The value cell: the value (or its editor) opening exactly where the value stood. */
  const valueCell = (row: SettingsRow, editing: () => boolean) => (
    <box flexShrink={0} flexDirection="row" justifyContent="flex-start" overflow="hidden">
      <Show
        when={editing()}
        fallback={
          <text fg={row.invalid ? th().text.feedback.error.base : th().text.formfield.base} wrapMode="none">
            {row.value === undefined || row.value === "" ? "—" : truncate(row.value, valueWidth())}
          </text>
        }
      >
        <input
          ref={(renderable: InputRenderable) => (input = renderable)}
          focused={true}
          value={row.value ?? ""}
          placeholder={row.placeholder ?? ""}
          width={editorWidth(row)}
          backgroundColor={th().background.formfield.base}
          textColor={th().text.formfield.base}
          focusedBackgroundColor={th().background.formfield.focused}
          focusedTextColor={th().text.formfield.focused}
          placeholderColor={th().text.muted}
          onSubmit={
            ((value: unknown) => page.stopEditing(typeof value === "string" ? value : (input?.value ?? ""))) as never
          }
        />
      </Show>
    </box>
  )

  const rowLine = (row: SettingsRow, selected: boolean) => {
    const editing = () => model().editing !== null && model().editing === row.key
    return (
      <box
        ref={(box: BoxRenderable) => {
          if (row.kind === "info") return
          rowBoxes.set(row.id, box)
        }}
        flexDirection="column"
        flexShrink={0}
        backgroundColor={selected ? th().background.raised.high : undefined}
        onMouseMove={() => {
          if (row.kind !== "info") page.select(row.id)
        }}
        onMouseUp={() => {
          if (row.kind !== "info") void activate(row)
        }}
      >
        <Show
          when={row.kind !== "info"}
          fallback={
            <box paddingLeft={2} flexShrink={0}>
              <text fg={th().text.muted} wrapMode="none">
                {truncate(row.title, width() - 2)}
              </text>
            </box>
          }
        >
          {/* One line: the accent bar, the setting's name, and its value in the value column right after the labels
            — or, while editing, the input opening exactly where the value stood. */}
          <box flexDirection="row" flexShrink={0} alignItems="center">
            <text fg={th().background.action.primary.focused}>{selected ? "┃ " : "  "}</text>
            <box width={labelWidth()} flexShrink={0} overflow="hidden">
              <text fg={row.invalid ? th().text.feedback.error.base : th().text.base} wrapMode="none">
                {truncate(row.title, labelWidth())}
              </text>
            </box>
            {valueCell(row, editing)}
          </box>
          <Show when={row.help}>
            <box paddingLeft={4} flexShrink={0}>
              <text fg={th().text.muted} wrapMode="none">
                {truncate(row.help!, width() - 4)}
              </text>
            </box>
          </Show>
        </Show>
      </box>
    )
  }

  /** The sub-mode drawn in place of the row list: the provider picker, the limit prompt, or the "return" question. */
  const subMode = () => {
    const m = mode()
    if (m.kind === "pick-provider") {
      const providers = page.providersToAdd()
      const cursor = Math.min(m.cursor, Math.max(0, providers.length - 1))
      return (
        <box flexDirection="column" flexShrink={0} paddingTop={1}>
          <text fg={th().text.base} wrapMode="none">
            <b>Add a provider limit</b>
          </text>
          <text fg={th().text.muted} wrapMode="none">
            {truncate("Pick a provider — ↑↓ to move, enter to pick, esc to cancel.", width())}
          </text>
          <scrollbox maxHeight={Math.max(3, Math.min(providers.length, listHeight() - 3))}>
            <For each={providers}>
              {(provider, index) => (
                <box
                  flexDirection="row"
                  flexShrink={0}
                  backgroundColor={index() === cursor ? th().background.raised.high : undefined}
                  onMouseUp={() => {
                    page.movePicker(index() - cursor)
                    page.pickProvider()
                  }}
                >
                  <text fg={th().background.action.primary.focused}>{index() === cursor ? "┃ " : "  "}</text>
                  <text fg={th().text.base} wrapMode="none">
                    {truncate(provider.name, Math.max(10, width() - 4))}
                  </text>
                </box>
              )}
            </For>
          </scrollbox>
          <Show when={providers.length === 0}>
            <text fg={th().text.muted} wrapMode="none">
              Every provider already carries a limit.
            </text>
          </Show>
        </box>
      )
    }
    if (m.kind === "provider-limit") {
      return (
        <box flexDirection="column" flexShrink={0} paddingTop={1}>
          <text fg={th().text.base} wrapMode="none">
            <b>{truncate(`${page.providerName(m.id)}: concurrent Units`, width())}</b>
          </text>
          <text fg={th().text.muted} wrapMode="none">
            {truncate(
              "Across all Runs; applies without a restart. Digits only — enter to add, esc to cancel.",
              width(),
            )}
          </text>
          <box flexDirection="row" flexShrink={0} paddingTop={1}>
            <text fg={th().background.action.primary.focused}>{"> "}</text>
            <input
              ref={(renderable: InputRenderable) => (prompt = renderable)}
              focused={true}
              value={m.text}
              placeholder="4"
              width={Math.max(6, Math.min(16, valueWidth()))}
              backgroundColor={th().background.formfield.base}
              textColor={m.rejected ? th().text.feedback.error.base : th().text.formfield.base}
              focusedBackgroundColor={th().background.formfield.focused}
              focusedTextColor={th().text.formfield.focused}
              placeholderColor={th().text.muted}
              onInput={((value: unknown) => page.setPromptText(typeof value === "string" ? value : "")) as never}
              onSubmit={
                ((value: unknown) => {
                  page.setPromptText(typeof value === "string" ? value : (prompt?.value ?? ""))
                  page.submitPrompt()
                }) as never
              }
            />
          </box>
        </box>
      )
    }
    if (m.kind !== "confirm-return") return null
    return (
      <box flexDirection="column" flexShrink={0} paddingTop={1}>
        <text fg={th().text.base} wrapMode="none">
          <b>Return to the global options?</b>
        </text>
        <text fg={th().text.muted} wrapMode="none">
          {truncate(`Remove the Workflows entry from ${m.file}? The global options apply again.`, width())}
        </text>
        <text fg={th().text.muted} wrapMode="none">
          enter / y — remove it · esc / n — keep the project entry
        </text>
      </box>
    )
  }

  return (
    <box
      ref={(renderable: BoxRenderable) => (frame = renderable)}
      onSizeChange={() => {
        if (frame && frame.width > 0) setMeasured(frame.width)
      }}
      flexDirection="column"
      width="100%"
      paddingLeft={1}
      paddingRight={1}
    >
      <box flexDirection="row" justifyContent="space-between" flexShrink={0} paddingBottom={1}>
        <box flexDirection="row" alignItems="center" flexShrink={1} overflow="hidden">
          <text fg={th().background.action.primary.focused}>⟡ </text>
          <text fg={th().text.base} wrapMode="none">
            <b>{truncate(`Workflows settings — ${model().project ? "this project" : "global"}`, width())}</b>
          </text>
        </box>
        <Show when={model().saving}>
          <text fg={th().text.muted}>saving…</text>
        </Show>
      </box>

      <Show when={model().error}>
        <text fg={th().text.feedback.error.base} wrapMode="none">
          {truncate(`! ${model().error!}`, width())}
        </text>
      </Show>
      <Show when={model().blocked.length > 0}>
        <text fg={th().text.feedback.warning.base} wrapMode="none">
          {truncate(`Saving is blocked: ${model().blocked.join(", ")}.`, width())}
        </text>
      </Show>

      <Show
        when={model().loaded}
        fallback={<text fg={th().text.muted}>{model().error ?? "Loading the settings…"}</text>}
      >
        {/* A sub-mode (provider picker, limit prompt, confirmation) replaces the list in place: the host's own
            dialogs would swap this page out of the dialog stack, so these flows never leave the page. */}
        <Show when={mode().kind === "browse"} fallback={subMode()}>
          <box flexShrink={1} overflow="hidden">
            <scrollbox
              ref={(box: ScrollBoxRenderable) => (scroller = box)}
              maxHeight={listHeight()}
              verticalScrollbarOptions={{
                trackOptions: {
                  backgroundColor: th().background.raised.base,
                  foregroundColor: th().scrollbar.base,
                },
              }}
            >
              <For each={model().groups}>
                {(group) => (
                  <box flexDirection="column" flexShrink={0}>
                    <box paddingTop={1} paddingLeft={1} flexShrink={0}>
                      <text fg={th().text.base}>
                        <b>{group.title}</b>
                      </text>
                    </box>
                    <For each={group.rows}>
                      {(row) => rowLine(row, row.kind !== "info" && model().order.indexOf(row.id) === model().cursor)}
                    </For>
                  </box>
                )}
              </For>
            </scrollbox>
          </box>
        </Show>
      </Show>

      {/* The footer is its own band: a divider line above it, plus a breathing space above the line and below the
        hints, so the block never touches the list or the dialog's edge. */}
      <box
        flexDirection="column"
        flexShrink={0}
        width="100%"
        marginTop={1}
        paddingTop={1}
        paddingBottom={1}
        border={["top"]}
        borderColor={th().border.base}
      >
        <Show when={model().editing === null}>
          <text fg={th().text.muted} wrapMode="none" paddingLeft={1}>
            {truncate("an empty field resets the option to its default", width())}
          </text>
        </Show>
        {/* The hints act on the row list: with a sub-mode open they would be dead controls (and "enter" would
            re-trigger the row under the question). */}
        <Show when={mode().kind === "browse"} fallback={<KeyHints theme={th()} hints={subModeHints()} />}>
          <KeyHints theme={th()} hints={hints()} />
        </Show>
      </box>
    </box>
  )
}

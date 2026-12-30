# Host facts for TUI and desktop reviews

Read this when the change touches `src/tui/` or `src/gui-ps/` (under `packages/plugin/src/`). Every fact below is a
behaviour of the host that a reasonable reading of the plugin code gets wrong. Each was verified against OpenCode
2.6.7 and `@opentui/core` 0.9.18 — re-check it against the sources when the plugin's target moves.

## Where the host is read

- **What the TUI plugin API allows** (`ui.dialog`, `ui.tabs`, `keymap`, `router`, the data collections):
  `packages/plugin/node_modules/@opencode/plugin/dist/tui/context.d.ts` — the doc comments are the contract.
- **How the TUI host behaves at run time** (the dialog stack, the plugin lifecycle, keymap modes): the OpenCode
  sources — `packages/tui/src/ui/dialog.tsx`, `packages/tui/src/plugin/context.tsx`,
  `packages/tui/src/plugin/api.tsx`.
- **What a renderable does** (scrollbox, input, focus): `packages/plugin/node_modules/@opentui/core/` — read the
  class, not its name.
- **The desktop plugin API**: the `@opencode/plugin/gui-experimental` types; https://opencode.ai/v2/docs/ (V2 only).
- **Which version to read**: `packages/core/package.json` in the OpenCode clone — not the tag name.

Find the file before reading it: a file search over `packages/tui/src` beats guessing a path, and several of the
files involved moved between versions.

## TUI dialogs

- `ui.dialog.show(render, onClose)` goes through the dialog store's `replace()`: it calls `onClose` on every dialog
  already stacked and replaces the stack. The host's own `select`/`prompt`/`confirm` do the same, so calling one from
  inside a plugin dialog unmounts that dialog. A page that needs a sub-dialog draws it in place.
- While the stack is not empty the host pushes the `modal` keymap mode. A layer without `mode: "modal"` never sees a
  key inside a dialog.
- The backdrop closes the dialog on **mouse-up**. A dialog opened from `onMouseDown` is shut by the same click's
  release; open it from `onMouseUp`.
- The host's own Esc and Ctrl+C close the active dialog through its `onClose`, not through anything the page renders.
  A page with its own sub-modes (an open field, a pending question) resets them in `onClose`, or they resurface on
  the next open.
- The host's dialog layer declares no `priority`; the plugin API documents a layer's `priority` as "resolves
  conflicts with other active layers". A page with sub-modes gives its layers explicit priorities (the deeper the
  sub-mode, the higher) — and a review checks on a live TUI that Esc reaches the intended layer, because that
  ordering belongs to the host, not to the page.

## TUI plugin lifecycle

- `ctx.keymap.layer()` disposes its layer when the creating component is disposed **and** when the plugin
  deactivates. A change to the plugin's own options — the settings page writing them — makes the host replace the
  plugin's generation (version and options are compared), which disposes every layer the plugin registered while a
  dialog element it showed stays mounted. A dialog whose action writes the plugin's options loses its keys after
  that action: it should close, or be re-shown by the new generation.
- The same swap re-runs the plugin's setup: routes, slots, commands and the sidebar entry are re-registered, and
  state captured in the old setup closure (a page controller, a signal) now belongs to nobody.

## TUI rendering

- `ScrollBoxRenderable` has no focus-follow: nothing scrolls a `<scrollbox>` towards a focused or selected row. A
  cursor list scrolls itself (an effect on the cursor that calls `scrollTo`) or renders a window with
  `visibleWindow` from `src/ui/nav.ts`.
- A keymap layer sees a key before the focused input does — the plugin's own lists disable their layer while a
  field is `typing` for that reason. Bindings for `j`, `k`, `s`, `r` and the arrows must be disabled while a text
  input is open.
- A `<For>` keyed by freshly built objects re-creates every row on each rebuild. A handler that bumps the version
  on every mouse-move rebuilds the whole list per cell; skip the bump when nothing changed.

## Desktop plugin (GUI)

- The GUI runs in a sandbox without Node APIs and without `setTimeout`: `src/ui/` must stay host-agnostic, and
  timers go through the host's `task` library.
- Saving the plugin's options reloads it, and a read right after the write can still answer the pre-save config (the
  reload is debounced). A settings page gates its reads on what the save expects, or the controls flip back.
- A render only reads state: editors are created once in setup, and every load or action runs from an async handler.

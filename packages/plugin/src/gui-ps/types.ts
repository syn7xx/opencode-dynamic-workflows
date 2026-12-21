/**
 * The Psychoscript GUI plugin's context alias. The host provides the ambient `WindowContext`
 * (`@opencode/plugin/gui-experimental` declarations, vendored under `./contract`), so components can share one
 * narrow type without pulling the entrypoint in.
 *
 * This is the OpenCode 2.6+ GUI paradigm (`plugin.toml` + declarative `ui.*` nodes), replacing the legacy Electron
 * `.cjs` bundle that lived in `src/gui/`. There is no dual-host mode: older desktop builds that only load a
 * `gui-experimental.cjs` are no longer supported (the server and TUI halves still are).
 */
export type PluginContext = WindowContext

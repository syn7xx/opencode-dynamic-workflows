/**
 * Shared facts of the settings page (desktop Settings › Workflows).
 *
 * The zod shapes the page speaks (`SettingsOutput`/`SaveSettingsInput`) live in `../protocol/settings` —
 * `src/ui` imports them and must stay node-free for the gui-ps typecheck project; this module re-exports
 * them for the service side. Option values themselves are validated by `settings-file.ts` at save time.
 */
import { existsSync } from "node:fs"
import path from "node:path"

import { globalConfigDir } from "../registry"
import { realish } from "./settings-file"

export { SaveSettingsInput, SettingsOutput } from "../protocol/settings"

/** The plugin's own directory — where a local (path) install points, same trick as `SKILL_PATH` in host/skill.ts. Real-pathed: config entry paths arrive realpath'd, and the page compares them with this. */
export const PACKAGE_DIR = realish(path.join(import.meta.dir, "..", ".."))

/**
 * The global config file OpenCode's own writer would pick: the last existing `opencode.json(c)` in the global
 * dir, else `<globalConfigDir()>/opencode.jsonc` (core config.ts, `Config.update`).
 */
export function defaultConfigFile(): string {
  const dir = globalConfigDir()
  const existing = ["opencode.json", "opencode.jsonc"]
    .map((name) => path.join(dir, name))
    .findLast((file) => existsSync(file))
  return realish(existing ?? path.join(dir, "opencode.jsonc"))
}

/**
 * Whether project config files are read at all: OpenCode hides them under `OPENCODE_DISABLE_PROJECT_CONFIG`
 * (alias `OPENCODE_CONFIG_PROJECT_DISABLE`, server-process.ts); only "true"/"1" count, like OpenCode's `Flag`.
 */
export function projectConfigEnabled(): boolean {
  const disabled = ["OPENCODE_DISABLE_PROJECT_CONFIG", "OPENCODE_CONFIG_PROJECT_DISABLE"].some((key) => {
    const value = process.env[key]?.toLowerCase()
    return value === "true" || value === "1"
  })
  return !disabled
}

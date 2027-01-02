/**
 * Shapes of the settings page (desktop Settings › Workflows), as the `settings`/`saveSettings` RPC methods
 * carry them — RPC-only, not part of `PUBLISHED_SCHEMAS`.
 *
 * These live under `src/protocol` (not `src/service/settings.ts`) because that module needs `node:fs`, and
 * `src/ui` (the desktop client's shared code) must stay node-free for the gui-ps typecheck project.
 */
import { z } from "zod"

export const PluginConfigSchema = z.object({
  inline: z.enum(["ask", "allow", "deny"]),
  inlineCapabilities: z.boolean(),
  notify: z.boolean(),
  askGraceMinutes: z.number(),
  startMode: z.enum(["background", "sync"]),
  maxConcurrentUnits: z.number(),
  maxConcurrentRuns: z.number(),
  providerConcurrency: z.record(z.string(), z.number()),
  retention: z.enum(["keep", "delete-on-success"]),
  limits: z.object({ maxUnits: z.number(), maxItemsPerCall: z.number(), maxUnitSteps: z.number() }),
  gateway: z.object({
    enabled: z.boolean(),
    bind: z.string(),
    port: z.number(),
    allowedOrigins: z.array(z.string()),
    auth: z.enum(["token", "none"]),
    web: z.boolean(),
  }),
})

/** What `settings()` answers: effective options, defaults, project approval, and where the files live. */
export const SettingsOutput = z.object({
  /** The location's parsed plugin options (invalid/missing values are already defaults — `parseConfig`). */
  config: PluginConfigSchema,
  defaults: PluginConfigSchema,
  /** "Always allow inline Workflows for this project" (plugin storage; the page's Reset clears it). */
  inlineApproval: z.boolean(),
  /** The plugin's own directory on disk (a local install may be recorded by this path, not by package name). */
  packageDir: z.string(),
  /** The global config file OpenCode itself would edit, else the one it would create. */
  defaultFile: z.string(),
  globalDir: z.string(),
  /** `$OPENCODE_CONFIG_DIR`, when set — a second editable global root for the page (and its `project/` a second overlay root). */
  configDir: z.string().optional(),
  /** The canonical (realpath) location this answer came from — config entry paths arrive realpath'd, so the page's scope compares must use it (`/tmp` vs `/private/tmp`). */
  location: z.string(),
  /** False when project configs are disabled (`OPENCODE_DISABLE_PROJECT_CONFIG` / `…_PROJECT_DISABLE`). */
  projectConfig: z.boolean(),
})
export type SettingsOutput = z.infer<typeof SettingsOutput>

/** Dotted option keys → new value; `null` removes the key (validated per key by `settings-file.ts`). */
const OptionPatchSchema = z.record(
  z.string(),
  z.union([z.string(), z.number(), z.boolean(), z.array(z.string()), z.null()]),
)

/** What `saveSettings()` takes: a config file plus either a patch or "remove our whole entry". */
export const SaveSettingsInput = z.object({
  /** An `opencode.json(c)` the page may edit (asserted before anything is written). */
  file: z.string(),
  patch: OptionPatchSchema.optional(),
  removeEntry: z.boolean().optional(),
})
export type SaveSettingsInput = z.infer<typeof SaveSettingsInput>

/**
 * Where the plugin's options come from and which file the settings page writes — pure helpers of the desktop
 * settings page. No `node:*` imports: `src/ui` is compiled into the gui-ps project.
 *
 * `entries` is the `Config.Entry[]` of `GET /api/config`, ordered lowest → highest. Plugin options resolve
 * last-entry-wins across files, and the `OPENCODE_CONFIG_CONTENT` pseudo-entry (a document without a `path`)
 * is applied to plugins last and overrides every file entry (`config/plugin/source.ts:168-169`) — while it
 * mentions our plugin, file edits would not take effect.
 */

/** One `Config.Entry` of `GET /api/config` — the structural subset the page needs. */
export interface ConfigEntry {
  type: "document" | "directory"
  /** Absent for the `OPENCODE_CONFIG_CONTENT` pseudo-entry (config arrives via the environment). */
  path?: string
  info?: { plugins?: (string | { package: string; options?: Record<string, unknown> })[] }
}

/** Which entry is ours in a config and where the session sits. */
export interface MatchContext {
  /** The package name, e.g. `@syn7xx/opencode-dynamic-workflows`. */
  package: string
  /** The plugin's own directory — a local install may be recorded by this path instead of the name. */
  packageDir: string
  /** The session directory; files inside it or its ancestors are project scope. */
  directory: string
}

export interface SourceRef {
  /** The config file the entry lives in. */
  path: string
  scope: "global" | "project"
  /** The entry's `options` (`{}` for a string entry) — the keys the page shows and edits. */
  options: Record<string, unknown>
}

export interface ConfigSource {
  /** The effective file entry, or `null` when no file entry applies (none at all, or env content overrides). */
  source: SourceRef | null
  /** `OPENCODE_CONFIG_CONTENT` mentions the plugin: it is applied last, so file edits would not take effect. */
  envContent: boolean
}

/** A Windows drive prefix (`C:`) — a drive path is absolute even though it does not start with a slash. */
const DRIVE = /^([a-zA-Z]):(?=\/|$)/

/** Lexical path normalization: no `file://`, no trailing slash, resolved `.`/`..`, single slashes; a Windows drive path (`C:\x`, `file:///C:/x`) is absolute and its drive letter folds to upper case, so the spellings a config file, a realpath and this module builds all compare equal. */
function normalize(target: string, baseDir?: string): string {
  let value = target.replaceAll("\\", "/")
  if (value.startsWith("file://")) value = value.slice("file://".length).replace(/^\/(?=[a-zA-Z]:)/, "")
  if (!value.startsWith("/") && !DRIVE.test(value) && baseDir !== undefined) value = `${baseDir}/${value}`
  // computed after the base is joined — a relative path resolved against it is absolute
  const drive = DRIVE.exec(value)?.[1]?.toUpperCase() ?? null
  if (drive !== null) value = value.slice(drive.length + 1) // the walk below is separator-driven
  const absolute = drive !== null || value.startsWith("/")
  const segments: string[] = []
  for (const segment of value.split("/")) {
    if (segment === "" || segment === ".") continue
    if (segment === "..") {
      if (segments.length > 0 && segments.at(-1) !== "..") segments.pop()
      else if (!absolute) segments.push("..") // a relative path climbing above its base keeps the climb
      continue // absolute path at root — nothing to climb
    }
    segments.push(segment)
  }
  const body = segments.join("/")
  return drive !== null ? `${drive}:/${body}` : absolute ? `/${body}` : body
}

/** Equal after normalization; two Windows drive paths also compare case-insensitively (NTFS paths are case-insensitive), POSIX ones stay exact. */
export function samePath(a: string, b: string): boolean {
  const left = normalize(a)
  const right = normalize(b)
  if (left === right) return true
  const drivePath = /^[A-Z]:\//
  return drivePath.test(left) && drivePath.test(right) && left.toLowerCase() === right.toLowerCase()
}

function joinPath(dir: string, ...segments: string[]): string {
  return normalize(`${dir}/${segments.join("/")}`)
}

/** The parent directory of a normalized absolute path. */
function parentOf(dir: string): string {
  const cut = dir.lastIndexOf("/")
  return cut <= 0 ? "/" : dir.slice(0, cut)
}

/** The directory and every ancestor. */
function ancestorDirs(dir: string): string[] {
  const out: string[] = []
  for (let current = normalize(dir); ; current = parentOf(current)) {
    out.push(current)
    if (current === "/") return out
  }
}

function inside(root: string, target: string): boolean {
  const base = normalize(root)
  return target === base || target.startsWith(base.endsWith("/") ? base : `${base}/`)
}

/** `<dir>` and `<dir>/.opencode` for the session directory and every ancestor — OpenCode's project config chain. */
function projectChainDirs(directory: string): string[] {
  return ancestorDirs(directory).flatMap((dir) => [dir, joinPath(dir, ".opencode")])
}

/** Whether a config file sits in the project chain: directly in an ancestor of the session directory, or in its `.opencode` (matches the service's `assertConfigTarget`, which compares `dirname(file)`). */
function isProjectFile(file: string, directory: string): boolean {
  return projectChainDirs(directory).includes(parentOf(normalize(file)))
}

/** The `plugins` value is ours: the package name, or a path that normalizes to `packageDir` (`file://`, a trailing slash, extra `..`, or relative to the entry's file are all tolerated). A `-`-prefixed remove operation is not ours to edit. */
function mentionsPlugin(
  plugin: unknown,
  ctx: { package: string; packageDir: string },
  baseDir: string | undefined,
): plugin is string | { package: string; options?: Record<string, unknown> } {
  const name =
    typeof plugin === "string"
      ? plugin
      : typeof plugin === "object" && plugin !== null
        ? (plugin as { package?: unknown }).package
        : undefined
  if (typeof name !== "string" || name.length === 0 || name.startsWith("-")) return false
  return name === ctx.package || samePath(normalize(name, baseDir), ctx.packageDir)
}

function optionsOf(plugin: string | { options?: Record<string, unknown> }): Record<string, unknown> {
  return typeof plugin === "string" ? {} : (plugin.options ?? {})
}

/**
 * The effective options entry: the last file document mentioning our plugin, its scope decided by the file's
 * place in the project chain. A path-less document (env content) mentioning the plugin sets `envContent` and
 * nulls the source — it is applied last, so no file edit would win.
 */
export function configSource(entries: ConfigEntry[], ctx: MatchContext): ConfigSource {
  let source: SourceRef | null = null
  let envContent = false
  for (const entry of entries) {
    if (entry.type !== "document") continue // directory entries only auto-discover plugin dirs, never options
    const baseDir = entry.path ? parentOf(normalize(entry.path)) : ctx.directory
    for (const plugin of entry.info?.plugins ?? []) {
      if (!mentionsPlugin(plugin, ctx, baseDir)) continue
      if (!entry.path) {
        envContent = true
        continue
      }
      source = {
        path: entry.path,
        scope: isProjectFile(entry.path, ctx.directory) ? "project" : "global",
        options: optionsOf(plugin),
      }
    }
  }
  return { source: envContent ? null : source, envContent }
}

/** Facts `settings()` already knows, plus which files exist (the module stays node-free — the caller passes fs). */
export interface TargetInput extends MatchContext {
  entries: ConfigEntry[]
  /** The global config dir (`globalConfigDir()`). */
  globalDir: string
  /** `$OPENCODE_CONFIG_DIR`, when set — also editable, also global scope. */
  configDir?: string
  /** `defaultConfigFile()` — the global file OpenCode itself would pick. */
  defaultFile: string
  /** File-existence predicate (the gui-ps caller passes `existsSync`). */
  exists: (file: string) => boolean
}

export interface SaveTarget {
  /** The file `saveSettings({ file })` receives for this scope. */
  file: string
  /** False when the effective source is outside the editable scopes: the page shows it, and a save is rejected naming that path. */
  editable: boolean
}

/** The last file entry of our plugin whose path passes `where` (entries are lowest → highest, so last wins). */
function lastEntryFile(entries: ConfigEntry[], ctx: MatchContext, where: (file: string) => boolean): SourceRef | null {
  let found: SourceRef | null = null
  for (const entry of entries) {
    if (entry.type !== "document" || !entry.path || !where(entry.path)) continue
    const baseDir = parentOf(normalize(entry.path))
    for (const plugin of entry.info?.plugins ?? []) {
      if (!mentionsPlugin(plugin, ctx, baseDir)) continue
      found = {
        path: entry.path,
        scope: isProjectFile(entry.path, ctx.directory) ? "project" : "global",
        options: optionsOf(plugin),
      }
    }
  }
  return found
}

/** Files the page may write: `opencode.json(c)` under the global dir, under `$OPENCODE_CONFIG_DIR`, or in the project chain. Anything else — the per-project overlay (`<root>/project/<id>/`, which the server refuses to write), a system config, an explicit `OPENCODE_CONFIG` — is a source to show, not to edit. */
function editableFile(file: string, input: { globalDir: string; configDir?: string; directory: string }): boolean {
  const normalized = normalize(file)
  const roots = [input.globalDir, input.configDir].filter(
    (root): root is string => root !== undefined && root.length > 0,
  )
  // `ConfigDiscovery.overlay` layers `<root>/project/<id>/` above every repo config — a file there wins over
  // anything the page could write, so it must show as uneditable instead of inviting a `forbidden` save.
  if (roots.some((root) => inside(joinPath(root, "project"), normalized))) return false
  return roots.some((root) => inside(root, normalized)) || isProjectFile(normalized, input.directory)
}

/**
 * The file the page writes for a scope («Как страница работает с областями»): project — the project entry's file,
 * else an existing project config (`<каталог>/.opencode` first, then `<каталог>`, `jsonc` before `json`), else a
 * new `<каталог>/.opencode/opencode.jsonc`; global — the last global file carrying our entry, else `defaultFile`.
 * A source outside the editable scopes pins the target to itself, so `saveSettings` answers `forbidden` with
 * that path and the user edits the file manually.
 */
export function settingsTarget(scope: "global" | "project", input: TargetInput): SaveTarget {
  const { source } = configSource(input.entries, input)
  if (source && !editableFile(source.path, input)) return { file: source.path, editable: false }
  if (scope === "project") {
    const entry = lastEntryFile(input.entries, input, (file) => isProjectFile(file, input.directory))
    if (entry) return { file: entry.path, editable: true }
    const candidates = [
      joinPath(input.directory, ".opencode", "opencode.jsonc"),
      joinPath(input.directory, ".opencode", "opencode.json"),
      joinPath(input.directory, "opencode.jsonc"),
      joinPath(input.directory, "opencode.json"),
    ]
    return { file: candidates.find((file) => input.exists(file)) ?? candidates[0]!, editable: true }
  }
  const entry = lastEntryFile(input.entries, input, (file) => !isProjectFile(file, input.directory))
  return { file: entry ? entry.path : input.defaultFile, editable: true }
}

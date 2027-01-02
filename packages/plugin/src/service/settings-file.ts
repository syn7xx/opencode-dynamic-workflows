import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs"
import { isIP } from "node:net"
import path from "node:path"

/**
 * JSONC editing of this plugin's options entry in an `opencode.json(c)` config file.
 *
 * The settings page writes the plugin's `plugins` entry; everything else in the file must survive verbatim. That is
 * why every edit goes through `jsonc-parser` `modify` + `applyEdits` on the original text — the same way OpenCode
 * itself edits its config (`config.ts` `editConfigJson`) — and why a patch is validated against per-key schemas
 * BEFORE the first edit is computed (a rejected patch leaves the text byte-identical).
 */
import { applyEdits, modify, parse, stripComments, type ParseError } from "jsonc-parser"
import { z } from "zod"

import { globalConfigDir } from "../registry"

/** The `package` value of our entry. Same string as `PLUGIN_NAME` (service.ts); declared here to avoid an import cycle. */
const PACKAGE = "@syn7xx/opencode-dynamic-workflows"

/** Flat dotted keys → new value; `null` removes the key. Nested paths create missing intermediate objects. */
export type OptionPatch = Record<string, string | number | boolean | string[] | null>

/** A rejected edit or save target, carrying the protocol error code the caller should answer with. */
export class SettingsFileError extends Error {
  constructor(
    readonly code: "invalid_args" | "invalid_state" | "forbidden",
    message: string,
  ) {
    super(message)
  }
}

const positiveInt = z.number().int().positive()
// Sanity ceilings for NEW saves from the page (owner's guard choice 29.12): `parseConfig` never clamps, so
// hand-edited bigger values in the file keep working — the page only refuses to save them back.
const providerLimit = positiveInt.max(64)
const concurrency = positiveInt.max(64)
const origin = z.string().refine((value) => {
  try {
    // A CORS origin: scheme + host only — a path or a scheme-less string does not round-trip through `.origin`.
    // A wildcard host (`https://*`) matches no real origin, so it is refused instead of silently inert.
    const url = new URL(value)
    return url.origin === value && !url.hostname.includes("*")
  } catch {
    return false
  }
})
const bind = z.union([
  z.literal("loopback"),
  z.literal("lan"),
  z.literal("tailscale"),
  z.string().refine((value) => isIP(value) !== 0),
])

/** Value schemas for every option key the page writes (limits/gateway rules mirror `parseConfig` in service/config.ts). */
const KEY_SCHEMAS: Record<string, z.ZodType> = {
  inline: z.enum(["ask", "allow", "deny"]),
  inlineCapabilities: z.boolean(),
  notify: z.boolean(),
  startMode: z.enum(["background", "sync"]),
  retention: z.enum(["keep", "delete-on-success"]),
  askGraceMinutes: z.number().int().min(0).max(1440),
  maxConcurrentUnits: concurrency,
  maxConcurrentRuns: concurrency,
  "limits.maxUnits": positiveInt.max(1_000),
  "limits.maxItemsPerCall": positiveInt.max(100_000),
  "limits.maxUnitSteps": positiveInt.max(10_000),
  "gateway.enabled": z.boolean(),
  "gateway.bind": bind,
  "gateway.port": z.number().int().min(0).max(65_535),
  "gateway.auth": z.enum(["token", "none"]),
  "gateway.allowedOrigins": z.array(origin),
  "gateway.web": z.boolean(),
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** First schema violation in the patch, or null when every key/value is known and valid. */
function checkPatch(patch: OptionPatch): string | null {
  for (const key of Object.keys(patch)) {
    const providerId = key.slice("providerConcurrency.".length)
    const schema =
      KEY_SCHEMAS[key] ?? (key.startsWith("providerConcurrency.") && providerId.length > 0 ? providerLimit : undefined)
    if (!schema) return `unknown option key: ${key}`
    if (patch[key] !== null && !schema.safeParse(patch[key]).success) return `invalid value for ${key}`
  }
  return null
}

/**
 * The file's own indentation, taken from its first indented line (`tabSize: 2` when the file gives no signal) —
 * a fixed 2 would leave the edited region in a foreign style in a 4-space or tab-indented file.
 */
function formatting(text: string): { formattingOptions: { tabSize: number; insertSpaces: boolean } } {
  for (const line of text.split("\n")) {
    const indent = /^[ \t]+/.exec(line)?.[0] ?? ""
    if (indent === "") continue
    return indent.includes("\t")
      ? { formattingOptions: { tabSize: 4, insertSpaces: false } }
      : { formattingOptions: { tabSize: indent.length, insertSpaces: true } }
  }
  return { formattingOptions: { tabSize: 2, insertSpaces: true } }
}

type EditResult = { ok: true; text: string } | { ok: false; kind: "args" | "state"; message: string }

function parseRoot(text: string): { ok: true; root: Record<string, unknown> } | { ok: false; message: string } {
  // A file holding only comments (and whitespace) behaves as `{}` — OpenCode reads it the same way; `stripComments`
  // keeps string contents verbatim (`"http://x"` survives), so only real comments and whitespace empty the text.
  if (stripComments(text).trim().length === 0) return { ok: true, root: {} }
  const errors: ParseError[] = []
  const parsed: unknown = parse(text, errors, { allowTrailingComma: true })
  if (errors.length > 0) return { ok: false, message: "the file is not valid JSONC" }
  if (!isRecord(parsed)) return { ok: false, message: "the config file must be a JSON object" }
  return { ok: true, root: parsed }
}

/**
 * Our entry: the exact package name, or — when `packageDir` is known — a path resolving to it (a local install,
 * `docs/development.md`); resolved like `assertConfigTarget`, not lexically. A `-`-prefixed name is a remove
 * operation, not ours to edit.
 */
function isOurEntry(entry: unknown, ours?: { packageDir?: string; baseDir?: string }): boolean {
  const name = typeof entry === "string" ? entry : isRecord(entry) ? entry.package : undefined
  if (typeof name !== "string" || name.length === 0 || name.startsWith("-")) return false
  if (name === PACKAGE) return true
  if (!ours?.packageDir) return false
  return realish(path.resolve(ours.baseDir ?? path.sep, name)) === realish(ours.packageDir)
}

/**
 * JSONC path segments of a flat option key. Only `providerConcurrency.` keeps its tail unsplit: provider ids may
 * contain dots («vllm.local»), and the config reads the map one level deep (`parseConfig`).
 */
function optionSegments(key: string): string[] {
  const prefix = "providerConcurrency."
  return key.startsWith(prefix) ? [prefix.slice(0, -1), key.slice(prefix.length)] : key.split(".")
}

/** Deep-set/delete dotted keys on a plain record, creating missing intermediate objects. */
function applyPatchToRecord(target: Record<string, unknown>, patch: OptionPatch): Record<string, unknown> {
  const out = structuredClone(target)
  for (const [key, value] of Object.entries(patch)) {
    const segments = optionSegments(key)
    const leaf = segments.pop()
    if (leaf === undefined) continue // unreachable: split(".") always yields at least one segment
    let node = out
    for (const segment of segments) {
      const child = node[segment]
      node = isRecord(child) ? child : (node[segment] = {})
    }
    if (value === null) delete node[leaf]
    else node[leaf] = value
  }
  return out
}

/**
 * Edit our `plugins` entry in `text` (never touches any other byte; each edit is computed on the text as it stands,
 * sequentially, so several keys sharing a new parent cannot collide). Fails as `state` when the file is not a
 * JSONC object (or `plugins`/`options` are not the right shape, or a patch value's parent is a scalar), as `args`
 * when the patch is invalid. A rejection always answers the ORIGINAL `text` — a patch never half-applies.
 */
function editEntry(
  text: string,
  action: { patch?: OptionPatch; removeEntry?: true },
  ours?: { packageDir?: string; baseDir?: string },
): EditResult {
  if (action.patch) {
    const problem = checkPatch(action.patch)
    if (problem) return { ok: false, kind: "args", message: problem }
  }
  const parsed = parseRoot(text)
  if (!parsed.ok) return { ok: false, kind: "state", message: parsed.message }
  const { root } = parsed
  if (root.plugins !== undefined && !Array.isArray(root.plugins))
    return { ok: false, kind: "state", message: '"plugins" must be an array' }
  const plugins = (root.plugins ?? []) as unknown[]
  // The LAST our entry is the effective one (`configSource` reads last-wins) — a duplicate must not leave the
  // patch on a dead first entry while the page shows the last one's values.
  const index = plugins.findLastIndex((entry) => isOurEntry(entry, ours))

  let current = text
  let failure: string | null = null
  const set = (jsonPath: (string | number)[], value: unknown): void => {
    if (failure) return
    let edits
    try {
      edits = modify(current, jsonPath, value, formatting(current))
    } catch {
      if (value === undefined) return // deleting where the parent is missing — nothing to remove, a safe no-op
      // A write that throws (parent is a scalar) would be silently lost — reject the whole edit instead.
      failure = `cannot write ${jsonPath.join(".")}: its parent is not an object`
      return
    }
    current = applyEdits(current, edits)
  }

  if (action.removeEntry) {
    if (index === -1) return { ok: true, text }
    for (let i = plugins.length - 1; i >= 0; i--) if (isOurEntry(plugins[i], ours)) set(["plugins", i], undefined)
    // jsonc-parser's delete-edit corrupts any array written on one line (ours last, compact or not) — verify
    // before trusting it, and fall back to replacing the `plugins` array wholesale. The fallback MUST restart
    // from the ORIGINAL text: `modify` cannot locate the path in text that no longer parses, so editing the
    // corrupted `current` would silently produce no edits and return the corruption as a success.
    const check: ParseError[] = []
    parse(current, check, { allowTrailingComma: true })
    if (check.length > 0) {
      current = text
      failure = null
      set(
        ["plugins"],
        plugins.filter((entry) => !isOurEntry(entry, ours)),
      )
      const verify: ParseError[] = []
      parse(current, verify, { allowTrailingComma: true })
      if (failure || verify.length > 0)
        return { ok: false, kind: "state", message: "removing the entry would corrupt the file" }
    }
    return { ok: true, text: current }
  }

  const patch = action.patch ?? {}
  if (index === -1) {
    const entry = { package: PACKAGE, options: applyPatchToRecord({}, patch) }
    if (root.plugins === undefined) set(["plugins"], [entry])
    else set(["plugins", -1], entry) // -1 = jsonc-parser's "append at the end of the array"
    if (failure) return { ok: false, kind: "state", message: failure }
    return { ok: true, text: current }
  }
  const entry = plugins[index] as Record<string, unknown>
  if (entry.options !== undefined && !isRecord(entry.options))
    return { ok: false, kind: "state", message: '"options" must be an object' }
  // A string entry keeps its original name — for a path install, swapping it for the package name would load the
  // published npm package instead of the checkout.
  if (typeof plugins[index] === "string") set(["plugins", index], { package: plugins[index] as string, options: {} })
  for (const [key, value] of Object.entries(patch)) {
    set(["plugins", index, "options", ...optionSegments(key)], value === null ? undefined : value)
  }
  if (failure) return { ok: false, kind: "state", message: failure }
  return { ok: true, text: current }
}

/** Apply a validated patch to our entry; on any rejection the text comes back unchanged. */
export function applyOptionPatch(text: string, patch: OptionPatch, packageDir?: string): string {
  const result = editEntry(text, { patch }, { packageDir })
  return result.ok ? result.text : text
}

/** Remove our entry (string or object form); other entries and the rest of the file survive verbatim. */
export function removeOptionEntry(text: string, packageDir?: string): string {
  const result = editEntry(text, { removeEntry: true }, { packageDir })
  return result.ok ? result.text : text
}

/**
 * Resolve a path through existing symlinks; a missing tail keeps its names over the nearest existing ancestor
 * (so a not-yet-created `opencode.jsonc` compares against its real directory).
 */
export function realish(target: string): string {
  let current = target
  const tail: string[] = []
  while (true) {
    try {
      return path.join(realpathSync(current), ...tail)
    } catch {}
    const base = path.basename(current)
    const parent = path.dirname(current)
    if (parent === current) return target
    tail.unshift(base)
    current = parent
  }
}

/** `<dir>` and `<dir>/.opencode` for the session directory and every ancestor — OpenCode's project config chain. */
function projectConfigDirs(location: string): string[] {
  const dirs: string[] = []
  let current = path.resolve(location)
  while (true) {
    dirs.push(current, path.join(current, ".opencode"))
    const parent = path.dirname(current)
    if (parent === current) return dirs
    current = parent
  }
}

/**
 * Only config files OpenCode actually reads for plugin options may be edited: `opencode.json(c)` in the global
 * config dir, in `$OPENCODE_CONFIG_DIR`, or anywhere along the project directory chain. Paths and symlinks are
 * resolved before comparing, so a config reached through a link is judged by where it really lives.
 */
export function assertConfigTarget(file: string, options: { location: string }): void {
  const real = realish(path.resolve(file))
  const name = path.basename(real)
  if (name !== "opencode.json" && name !== "opencode.jsonc")
    throw new SettingsFileError("forbidden", `only opencode.json/opencode.jsonc can be edited, got: ${file}`)
  const dir = path.dirname(real)
  const dirs = [globalConfigDir(), ...projectConfigDirs(options.location)]
  const envDir = process.env.OPENCODE_CONFIG_DIR
  if (envDir && envDir.length > 0) dirs.push(envDir)
  if (dirs.some((candidate) => realish(path.resolve(candidate)) === dir)) return
  throw new SettingsFileError("forbidden", `options are set in ${file}, which the settings page does not edit`)
}

/**
 * Read → edit → write back in place. Like OpenCode's own config writer: `writeFileSync` follows symlinks and keeps
 * the file's permissions, and the saved text always ends with a newline. A rejected patch/unparseable file throws
 * {@link SettingsFileError} and leaves the file untouched; an unchanged result is not written at all.
 */
export function saveOptions(
  file: string,
  action: { patch: OptionPatch } | { removeEntry: true },
  packageDir?: string,
): string {
  let text: string
  let bom = false
  try {
    text = readFileSync(file, "utf8")
  } catch (error) {
    // Only a missing file starts from an empty config: any other read failure (EACCES, EISDIR…) must not turn into a
    // write over a path whose contents we never saw.
    const code = (error as NodeJS.ErrnoException).code
    if (code !== "ENOENT")
      throw new SettingsFileError("invalid_state", `cannot read ${file}: ${code ?? "unknown error"}`)
    text = "{}" // the file does not exist yet — start from an empty config
  }
  // A UTF-8 BOM (Windows editors write it) breaks jsonc-parser at offset 0 — strip it for the edit and put it back.
  if (text.startsWith("\uFEFF")) {
    bom = true
    text = text.slice(1)
  }
  const result = editEntry(text, action, { packageDir, baseDir: path.dirname(file) })
  if (!result.ok) throw new SettingsFileError(result.kind === "args" ? "invalid_args" : "invalid_state", result.message)
  if (result.text === text && !bom) return text
  // Last line of defence before the write: whatever the edit produced must parse, or nothing is written.
  const verify: ParseError[] = []
  parse(result.text, verify, { allowTrailingComma: true })
  if (verify.length > 0) throw new SettingsFileError("invalid_state", `refusing to write an invalid config to ${file}`)
  mkdirSync(path.dirname(file), { recursive: true })
  const updated = (bom ? "\uFEFF" : "") + (result.text.endsWith("\n") ? result.text : `${result.text}\n`)
  writeFileSync(file, updated)
  return updated
}

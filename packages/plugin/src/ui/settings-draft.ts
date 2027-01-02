/**
 * The settings page's draft model (desktop Settings › Workflows): the active entry's options under flat dotted
 * keys («limits.maxUnits», «gateway.port», «providerConcurrency.<id>»), with edits, per-key validation, the save
 * patch and the restart flag. Pure and import-free: `src/ui` is compiled into the gui-ps project.
 *
 * The value rules are a hand-rolled mirror of the service's KEY_SCHEMAS (`service/settings-file.ts`) — they only
 * give instant Save-blocking and field marking; the service's `invalid_args` stays the source of truth. Fix both
 * sides when they drift apart.
 */

/** One option value as the page edits it (the `null` "remove" marker lives only in the patch). */
export type OptionValue = string | number | boolean | string[]

/** Flat dotted keys → new value; `null` removes the key. Same shape as the service's `OptionPatch` (kept local: `src/ui` must stay node-free). */
export type OptionPatch = Record<string, OptionValue | null>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const isPositiveInt = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value > 0

/** Same ceilings as the service's `KEY_SCHEMAS` (settings-file.ts): only new saves are gated — `parseConfig` never clamps. */
const isCappedInt = (value: unknown, max: number): value is number => isPositiveInt(value) && value <= max

/** `node:net`'s isIP, hand-rolled to keep the module import-free (an IPv4 tail inside IPv6, like `::ffff:1.2.3.4`, is rewritten as its hex groups so it passes here the way it passes in the service). */
export function isIp(value: string): boolean {
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(value)) {
    // A leading zero is not a valid IPv4 octet (`isIP("010.1.1.1") === 0`) — mirror the service exactly.
    return value.split(".").every((octet) => /^(0|[1-9]\d*)$/.test(octet) && Number(octet) <= 255)
  }
  const tail = /:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(value)
  if (tail) {
    const octets = tail[1]!.split(".")
    if (!octets.every((octet) => /^(0|[1-9]\d*)$/.test(octet) && Number(octet) <= 255)) return false
    const hex = octets.map((octet) => Number(octet).toString(16).padStart(2, "0"))
    value = `${value.slice(0, -tail[1]!.length)}${hex[0]}${hex[1]}:${hex[2]}${hex[3]}`
  }
  if (!/^[0-9a-fA-F:]+$/.test(value) || !value.includes(":") || value.includes(":::")) return false
  const halves = value.split("::")
  if (halves.length > 2) return false
  const groups = halves.flatMap((half) => (half === "" ? [] : half.split(":")))
  return (
    groups.length <= 8 &&
    groups.every((group) => /^[0-9a-fA-F]{1,4}$/.test(group)) &&
    (halves.length === 2 || groups.length === 8)
  )
}

/** A CORS origin the service accepts: `new URL(value).origin === value` — a lowercase-scheme URL with a host, no
 * userinfo, and a port that is either absent or explicit and not the scheme's default (the round-trip folds case
 * and default ports away). A textual mirror: exact WHATWG parity (IDNA, `http://127.1`) is unreachable without
 * `URL` in this import-free module — the service's check stays the backstop. */
function isOrigin(value: string): boolean {
  const match = /^(https?|wss?|ftp):\/\/([^/?#]+)$/.exec(value)
  if (match === null) return false
  const authority = match[2]!
  if (authority.includes("@")) return false
  const port = /:(\d{1,5})$/.exec(authority)?.[1]
  const host = port === undefined ? authority : authority.slice(0, -port.length - 1)
  if (!/^[a-z0-9._~-]+$|^\[[0-9a-f:.]+\]$/.test(host)) return false // a `*` host matches no real origin
  if (port === undefined) return true
  if (port.length > 1 && port[0] === "0") return false // `URL` normalizes `:080` to `:80`, so it would not round-trip
  if (Number(port) > 65_535) return false // `URL` throws on an out-of-range port, so the service rejects the value
  const scheme = value.slice(0, value.indexOf(":"))
  const defaultPort = scheme === "ftp" ? 21 : scheme === "https" || scheme === "wss" ? 443 : 80
  return Number(port) !== defaultPort
}

/** First broken rule for a draft key, as a boolean: known key with a schema-valid value. The settings page reuses it to mark a field invalid while the person types. */
export function isValidValue(key: string, value: unknown): boolean {
  switch (key) {
    case "inline":
      return value === "ask" || value === "allow" || value === "deny"
    case "inlineCapabilities":
    case "notify":
    case "gateway.enabled":
    case "gateway.web":
      return typeof value === "boolean"
    case "retention":
      return value === "keep" || value === "delete-on-success"
    case "askGraceMinutes":
      // `0` disables the ask grace period, so it is valid alongside the 1..1440 range
      return value === 0 || isCappedInt(value, 1440)
    case "startMode":
      return value === "background" || value === "sync"
    case "maxConcurrentUnits":
    case "maxConcurrentRuns":
      return isCappedInt(value, 64)
    case "limits.maxUnits":
      return isCappedInt(value, 1_000)
    case "limits.maxItemsPerCall":
      return isCappedInt(value, 100_000)
    case "limits.maxUnitSteps":
      return isCappedInt(value, 10_000)
    case "gateway.bind":
      return (
        value === "loopback" || value === "lan" || value === "tailscale" || (typeof value === "string" && isIp(value))
      )
    case "gateway.port":
      return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 65_535
    case "gateway.auth":
      return value === "token" || value === "none"
    case "gateway.allowedOrigins":
      return Array.isArray(value) && value.every((item) => typeof item === "string" && isOrigin(item))
  }
  if (key.startsWith("providerConcurrency.") && key.length > "providerConcurrency.".length)
    return isCappedInt(value, 64)
  return false // unknown key
}

/** Deep-equal enough for option values: arrays (allowedOrigins) by content, the rest by identity. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, i) => item === b[i])
  return a === b
}

/** The structural slice of a `settings-source` {@link SourceRef} the expectation check reads (kept local: the draft module knows nothing about config files beyond this). */
export interface ExpectationSource {
  readonly path: string
  readonly options: Record<string, unknown>
}

/**
 * Whether a freshly read source reflects an in-flight save: the target file carries our entry (or no longer does
 * after a removal) and every patched key shows its new value. The plugin's config update is debounced, so a read
 * right after a write can still answer the PRE-save config — applying it would flip the controls back mid-save.
 */
export function matchesExpectation(
  source: ExpectationSource | null,
  e: { file: string; patch: OptionPatch; removeEntry: boolean },
): boolean {
  if (e.removeEntry) return source?.path !== e.file
  if (source === null || source.path !== e.file) return false
  const saved = new SettingsDraft(source.options).saved
  for (const [key, value] of Object.entries(e.patch)) {
    if (value === null) {
      if (key in saved) return false
    } else if (!sameValue(saved[key], value)) return false
  }
  return true
}

/** The options the page edits, flat, with no nesting — the keys a text field or a picker can own. */
const TOP_KEYS: readonly string[] = [
  "inline",
  "inlineCapabilities",
  "startMode",
  "notify",
  "retention",
  "maxConcurrentUnits",
  "maxConcurrentRuns",
  "askGraceMinutes",
]
const LIMIT_KEYS: readonly string[] = ["maxUnits", "maxItemsPerCall", "maxUnitSteps"]
const GATEWAY_KEYS: readonly string[] = ["enabled", "bind", "port", "allowedOrigins", "auth", "web"]

/** The keys whose value a text field carries (a number typed as digits), as opposed to a switch or a picker. */
export const NUMBER_KEYS = [
  "maxConcurrentUnits",
  "maxConcurrentRuns",
  "limits.maxUnits",
  "limits.maxItemsPerCall",
  "limits.maxUnitSteps",
  "gateway.port",
  "askGraceMinutes",
] as const

/**
 * The entry's options → flat dotted keys: the 15 fixed options plus `providerConcurrency.<id>`. Unknown keys are
 * not the model's concern — a patch save leaves them in the file untouched, and a transfer (a new entry) can only
 * carry keys the service accepts.
 */
function flatten(options: Record<string, unknown>): Record<string, OptionValue> {
  const out: Record<string, OptionValue> = {}
  for (const key of TOP_KEYS) if (options[key] !== undefined) out[key] = options[key] as OptionValue
  const limits = isRecord(options.limits) ? options.limits : {}
  for (const key of LIMIT_KEYS) if (limits[key] !== undefined) out[`limits.${key}`] = limits[key] as OptionValue
  const gateway = isRecord(options.gateway) ? options.gateway : {}
  for (const key of GATEWAY_KEYS) if (gateway[key] !== undefined) out[`gateway.${key}`] = gateway[key] as OptionValue
  const providers = isRecord(options.providerConcurrency) ? options.providerConcurrency : {}
  for (const [id, value] of Object.entries(providers))
    if (id.length > 0 && value !== undefined) out[`providerConcurrency.${id}`] = value as OptionValue
  return out
}

/**
 * The value a text field's text carries: empty resets the key (`null`); a number key (or a provider limit) takes
 * plain decimal digits and anything else stays a string, so `isValidValue` marks the field and Save stays off
 * (`Number` alone would take "0x10" or "1e2" as a valid integer); a list key splits on lines and commas.
 */
export function parseText(key: string, text: string): OptionValue | null {
  const trimmed = text.trim()
  if (trimmed === "") return null
  if ((NUMBER_KEYS as readonly string[]).includes(key) || key.startsWith("providerConcurrency."))
    return /^\d+$/.test(trimmed) ? Number(trimmed) : text
  if (key === "gateway.allowedOrigins")
    return text
      .split(/[\n,]/)
      .map((item) => item.trim())
      .filter((item) => item !== "")
  return text
}

/** A value as a text field would show it: an array one item per line, everything else `String(value)`. */
export function formatValue(value: unknown): string {
  if (value === undefined) return ""
  return Array.isArray(value) ? value.join("\n") : String(value)
}

/** The working copy of the active entry's options: `saved` is what the file holds, `draft` is what a save would write. */
export class SettingsDraft {
  /** The active entry's options under flat dotted keys — what the file holds right now. */
  readonly saved: Record<string, OptionValue>
  /** The working copy: what the entry would hold if saved right now. */
  draft: Record<string, OptionValue>

  constructor(entryOptions: Record<string, unknown>) {
    this.saved = flatten(entryOptions)
    this.draft = { ...this.saved }
  }

  /** Edit one key in the draft. */
  set(key: string, value: OptionValue): void {
    this.draft[key] = value
  }

  /** Drop the key: the patch removes it from the file; a key the file never had stays unchanged. */
  reset(key: string): void {
    delete this.draft[key]
  }

  /** Forget every edit. */
  discard(): void {
    this.draft = { ...this.saved }
  }

  /** Saving would write a non-empty patch — with the transfer counting when the target file has no entry yet. */
  dirty(targetHasEntry = true): boolean {
    return Object.keys(this.patchFor(targetHasEntry)).length > 0
  }

  /** Every draft key is known and schema-valid (a hand-edited broken value stays invalid until fixed or discarded). */
  isValid(): boolean {
    return Object.entries(this.draft).every(([key, value]) => isValidValue(key, value))
  }

  /** Every draft key whose current value fails validation — the page names them at Save. The draft is the whole
   * truth: it starts as a copy of the file's values (hand-edited junk stays blocked), and a key the person reset
   * (`reset`/an emptied field) leaves via the patch's `null`, so it no longer blocks even while the file still
   * holds junk — exactly the state where Save is enabled and the hint must agree. */
  invalidKeys(): string[] {
    return Object.keys(this.draft)
      .filter((key) => !isValidValue(key, this.draft[key]))
      .toSorted()
  }

  /** The save needs an OpenCode restart: the written patch touches a `gateway.*` option (Gateway reads them once at startup). */
  restartNeeded(targetHasEntry = true): boolean {
    return Object.keys(this.patchFor(targetHasEntry)).some((key) => key.startsWith("gateway."))
  }

  /** The patch for `saveSettings`: changed keys with their new values, `null` for keys to delete. */
  patch(): OptionPatch {
    return this.patchFor(true)
  }

  /** The patch for the save target: a file already carrying our entry gets the diff; a file without one gets the transfer — every explicitly set key of the active entry plus the edits (without it the new entry would reset the rest to defaults). */
  patchFor(targetHasEntry: boolean): OptionPatch {
    if (!targetHasEntry) return { ...this.draft }
    const patch: OptionPatch = {}
    for (const key of Object.keys(this.saved)) if (!(key in this.draft)) patch[key] = null
    for (const [key, value] of Object.entries(this.draft))
      if (!(key in this.saved) || !sameValue(this.saved[key], value)) patch[key] = value
    return patch
  }
}

/**
 * The TUI's row model: the option rows `SettingsScreen` draws, in their sections, built purely from a
 * {@link SettingsState}. What both surfaces share is that state (plus the value rules in `settings-draft.ts`) — the
 * desktop page builds its own `ui.*` nodes and translations from it, so the sections and labels here can differ.
 *
 * Every value rule comes from `settings-draft.ts` (`isValidValue`, `parseText`, `NUMBER_KEYS`) and every scope fact
 * from `settings-source.ts`, through the state, so the two surfaces cannot drift apart on what an option accepts.
 */
import { isValidValue } from "./settings-draft"
import { displayValue, ROW_TITLES, type ProviderRef, type SettingsState } from "./settings-state"

/** The action a non-editing row performs on Enter. */
export type RowAction =
  | { readonly kind: "set-scope"; readonly scope: "global" | "project" }
  | { readonly kind: "reset-approval" }
  | { readonly kind: "return-global" }
  | { readonly kind: "add-provider" }
  | { readonly kind: "remove-provider"; readonly id: string }

/** One row of the page. Option rows carry the draft `key` they edit; info rows are not selectable. */
export interface SettingsRow {
  readonly id: string
  readonly kind: "switch" | "select" | "text" | "action" | "info"
  readonly title: string
  readonly help?: string
  /** The draft key an option row edits (`undefined` for action/info rows). */
  readonly key?: string
  /** The shown value: a switch's on/off, a select's label, a text field's text. */
  readonly value?: string
  readonly invalid?: boolean
  readonly placeholder?: string
  readonly options?: readonly { readonly value: string; readonly label: string }[]
  readonly action?: RowAction
  readonly disabled?: boolean
}

export interface SettingsGroup {
  readonly title: string
  readonly rows: readonly SettingsRow[]
}

/** The help text under a row, from the option's key (hosts may translate their own). */
export const ROW_HELP: Record<string, string> = {
  inline: "Model-written Workflows: ask a person each time, allow, or deny.",
  inlineCapabilities: "Give inline Runs ctx.$, ctx.file and ctx.fetch. Durable Runs always have them.",
  notify: "When a background Run ends, post a notification into its session.",
  startMode:
    "Background — a tool call returns the runId at once and a notification arrives when the Run ends. Wait — the call waits for the Workflow to finish.",
  retention: "What happens to Unit sessions of a Run that succeeded.",
  maxConcurrentUnits: "Units in flight per Run (a Workflow's concurrency can only lower it).",
  maxConcurrentRuns: "Runs executing at once; further Runs wait, queued.",
  "limits.maxUnits": "Hard limit on Units per Run. Empty — the default applies.",
  "limits.maxItemsPerCall": "Hard limit on items per parallel call. Empty — the default applies.",
  "limits.maxUnitSteps": "Hard limit on model requests per Unit. Empty — the default applies.",
  "gateway.enabled": "Off stops the HTTP + SSE server; the TUI keeps using plugin RPC.",
  "gateway.bind": "This computer (loopback), the local network (lan), Tailscale, or an IP address.",
  "gateway.port": "The port the Gateway listens on.",
  "gateway.auth": "Token auth for control requests; loopback reads need none.",
  "gateway.allowedOrigins": "CORS origins for the web app and third parties, comma-separated.",
  "gateway.web": "On serves the web app from the Gateway; the API and events keep working when off.",
  askGraceMinutes:
    "Minutes a recommended option waits for a person before the answer applies itself. 0 — disabled (recommended options only badge).",
}

/** The rows the page draws, section by section — a pure read of the state. */
export function settingsGroups(state: SettingsState): SettingsGroup[] {
  if (!state.out || !state.info) return []
  return [whereGroup(state), runsGroup(state), limitsGroup(state), providersGroup(state), gatewayGroup(state)]
}

/** Whether the draft drops a key the file still carries — Save will remove it, so the row must not show the file's
 * value again (it would look like the edit never happened while Save sits enabled). */
function pendingRemoval(state: SettingsState, key: string): boolean {
  const draft = state.draft
  return draft !== null && key in draft.saved && !(key in draft.draft)
}

function textRow(
  state: SettingsState,
  key: string,
  options: { placeholder?: string; multiline?: boolean } = {},
): SettingsRow {
  const value = state.value(key)
  const defaultOf = state.defaultValue(key)
  const base = ROW_HELP[key]
  const removed = pendingRemoval(state, key)
  const note = removed && defaultOf !== undefined ? ` Empty — the default ${defaultOf} applies on Save.` : ""
  return {
    id: key,
    key,
    kind: "text",
    title: ROW_TITLES[key] ?? key,
    ...(base ? { help: `${defaultOf !== undefined ? `${base} Default: ${defaultOf}.` : base}${note}` } : {}),
    value: removed ? "" : displayValue(value, ", "),
    invalid: !removed && value !== undefined && !isValidValue(key, value),
    ...(options.placeholder ? { placeholder: options.placeholder } : {}),
  }
}

function switchRow(state: SettingsState, key: string): SettingsRow {
  return {
    id: key,
    key,
    kind: "switch",
    title: ROW_TITLES[key] ?? key,
    ...(ROW_HELP[key] ? { help: ROW_HELP[key] } : {}),
    value: state.value(key) === true ? "on" : "off",
  }
}

function selectRow(
  state: SettingsState,
  key: string,
  options: readonly { value: string; label: string }[],
): SettingsRow {
  const current = String(state.value(key) ?? options[0]?.value ?? "")
  return {
    id: key,
    key,
    kind: "select",
    title: ROW_TITLES[key] ?? key,
    ...(ROW_HELP[key] ? { help: ROW_HELP[key] } : {}),
    value: options.find((option) => option.value === current)?.label ?? current,
    options,
  }
}

function whereGroup(state: SettingsState): SettingsGroup {
  const rows: SettingsRow[] = []
  if (state.canProject())
    rows.push({
      id: "scope",
      kind: "select",
      title: "Write to",
      help: "A project entry replaces the global one entirely; a save carries the keys set here over.",
      value: state.scope === "project" ? "This project" : "Global",
      options: [
        { value: "global", label: "Global" },
        { value: "project", label: "This project" },
      ],
      action: { kind: "set-scope", scope: state.scope === "project" ? "global" : "project" },
    })
  else
    rows.push({
      id: "scope-info",
      kind: "info",
      title: "Scope: global",
      help: state.out?.projectConfig
        ? "Per-project options appear once a session in a project is open."
        : "Project configs are disabled (OPENCODE_DISABLE_PROJECT_CONFIG).",
    })
  const target = state.target()
  if (target) {
    const where = target.editable
      ? state.fileExists(target.file)
        ? `Saved in ${target.file}`
        : `Will be created: ${target.file}`
      : `The options live in ${target.file}, which is not edited here — change the file manually.`
    rows.push({ id: "target", kind: "info", title: where })
  }
  if (state.envContent)
    rows.push({
      id: "env-content",
      kind: "info",
      title: "Options come from OPENCODE_CONFIG_CONTENT and cannot be edited here.",
    })
  if (state.scope === "global" && state.source?.scope === "project")
    rows.push({
      id: "overridden",
      kind: "action",
      title: "A project file overrides the global options",
      ...(state.source.path ? { help: state.source.path } : {}),
      value: "return to global",
      action: { kind: "return-global" },
      disabled: state.saving,
    })
  if (state.scope === "project" && (target?.editable ?? false))
    rows.push({
      id: "shared",
      kind: "info",
      title: "A project file is shared: if it is committed to git, the whole team gets these options.",
    })
  return { title: "Settings — Workflows", rows }
}

function runsGroup(state: SettingsState): SettingsGroup {
  const rows: SettingsRow[] = [
    selectRow(state, "inline", [
      { value: "ask", label: "Ask" },
      { value: "allow", label: "Allow" },
      { value: "deny", label: "Deny" },
    ]),
    switchRow(state, "inlineCapabilities"),
    selectRow(state, "startMode", [
      { value: "background", label: "Background" },
      { value: "sync", label: "Wait for completion" },
    ]),
    switchRow(state, "notify"),
    selectRow(state, "retention", [
      { value: "keep", label: "Keep Unit sessions" },
      { value: "delete-on-success", label: "Mark for cleanup" },
    ]),
    textRow(state, "askGraceMinutes"),
  ]
  if (state.out?.inlineApproval)
    rows.push({
      id: "inline-approval",
      kind: "action",
      title: "Inline: always for this project",
      help: "Inline Workflows were allowed for this project without asking.",
      value: "reset",
      action: { kind: "reset-approval" },
      disabled: state.saving,
    })
  return { title: "Runs", rows }
}

function limitsGroup(state: SettingsState): SettingsGroup {
  return {
    title: "Limits",
    rows: [
      textRow(state, "maxConcurrentUnits"),
      textRow(state, "maxConcurrentRuns"),
      textRow(state, "limits.maxUnits"),
      textRow(state, "limits.maxItemsPerCall"),
      textRow(state, "limits.maxUnitSteps"),
    ],
  }
}

function providersGroup(state: SettingsState): SettingsGroup {
  const rows: SettingsRow[] = []
  const limits = state.providerLimits()
  for (const id of state.providerIds()) {
    const key = `providerConcurrency.${id}`
    const value = limits[id]
    const removed = pendingRemoval(state, key)
    rows.push({
      id: `provider-${id}`,
      kind: "text",
      key,
      title: state.providerName(id),
      help: removed
        ? "Concurrent Units for this provider — removed on Save."
        : "Concurrent Units for this provider across all Runs.",
      value: removed ? "" : displayValue(value, ", "),
      invalid: !removed && value !== undefined && !isValidValue(key, value),
      action: { kind: "remove-provider", id },
    })
  }
  if (rows.length === 0) rows.push({ id: "providers-none", kind: "info", title: "No provider limits set." })
  const remaining = state.providers.filter((provider) => !(provider.id in limits))
  if (remaining.length > 0)
    rows.push({
      id: "providers-add",
      kind: "action",
      title: "Add a provider limit",
      help: "For a rate-limited subscription; applies without a restart.",
      value: "add…",
      action: { kind: "add-provider" },
      disabled: state.saving,
    })
  return { title: "Provider limits", rows }
}

function gatewayGroup(state: SettingsState): SettingsGroup {
  const rows: SettingsRow[] = [
    {
      id: "gateway-status",
      kind: "info",
      title: state.info?.gateway.url
        ? `Gateway status: on — the web panel lives at ${state.info.gateway.url}`
        : "Gateway status: off — the TUI and this app use plugin RPC.",
    },
    switchRow(state, "gateway.enabled"),
  ]
  // With the server off the rest configures nothing: the section keeps the status and the master toggle.
  if (state.gatewayOn) {
    rows.push(textRow(state, "gateway.bind", { placeholder: "loopback | lan | tailscale | <ip>" }))
    if (state.value("gateway.bind") !== "loopback")
      rows.push({
        id: "gateway-bind-warning",
        kind: "info",
        title: "A network-facing bind lets other machines reach the Gateway.",
        ...(state.value("gateway.auth") === "none"
          ? { help: "\u201cNone\u201d only applies on a bind to this computer — it has no effect here." }
          : {}),
      })
    rows.push(
      selectRow(state, "gateway.auth", [
        { value: "token", label: "Token" },
        { value: "none", label: "None" },
      ]),
      textRow(state, "gateway.port"),
      textRow(state, "gateway.allowedOrigins", { placeholder: "https://example.com, https://other.example" }),
      switchRow(state, "gateway.web"),
    )
  }
  return { title: "Gateway (these options apply after OpenCode restarts)", rows }
}

/** The providers that do not carry a limit yet — the add-a-limit row filters the catalog with this. */
export function remainingProviders(state: SettingsState): readonly ProviderRef[] {
  const taken = new Set(state.providerIds())
  return state.providers.filter((provider) => !taken.has(provider.id))
}

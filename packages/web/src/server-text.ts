/**
 * The server composes some texts in English (the permission and inline-Workflow prompts in `broker.ts`, the
 * `session is gone` error in `service.ts`) and the protocol carries them as plain strings: known shapes are matched
 * by that wording and localized, anything else shows verbatim. Kept out of the `.tsx` views because under `bun test`
 * the root preload compiles every `.tsx` for OpenTUI, which the web package cannot load, so a view module cannot be
 * imported by a test.
 */
import { t } from "./i18n/i18n"

const PERMISSION_ACTION_KEYS: Record<string, string> = {
  external_directory: "ix.actionExternalDirectory",
}

/** The localized permission action; unknown server values show as-is, like opencode's own untranslated tool names. */
function permissionAction(action: string): string {
  const key = PERMISSION_ACTION_KEYS[action]
  return key ? t(key) : action
}

/** The server composes `Permission: <action>` headers and `A Unit wants to <action>: <resources>` prompts; known shapes localize, others verbatim. */
export function ixHeader(header: string): string {
  const m = /^Permission: (.+)$/.exec(header)
  if (m) return t("ix.permissionHeader", { action: permissionAction(m[1] ?? header) })
  if (header === "Save inline Workflow?") return t("ix.approvalHeaderSave")
  if (header === "Run inline Workflow?") return t("ix.approvalHeaderRun")
  return header
}

const APPROVAL_SAVE =
  /^A model wants to save an inline Workflow as (.+?) \((\d+) bytes, sha256 ([0-9a-f]+)\)\. A saved Workflow runs by name, without approval, with your permissions\.$/
const APPROVAL_RUN =
  /^A model wants to run an inline Workflow \((\d+) bytes, sha256 ([0-9a-f]+)\)\. Inline Workflows run with your permissions inside the OpenCode service\.$/

export function ixPrompt(prompt: string): string {
  const unit = /^A Unit wants to (\S+): (.*)$/.exec(prompt)
  if (unit) {
    const resources = unit[2] ?? ""
    // The server writes `(no resource)` when the request names none (broker.ts).
    return t("ix.permissionPrompt", {
      action: permissionAction(unit[1] ?? prompt),
      resources: resources === "(no resource)" ? t("ix.noResource") : resources,
    })
  }
  const save = APPROVAL_SAVE.exec(prompt)
  if (save) return t("ix.approvalPromptSave", { target: save[1] ?? prompt, bytes: save[2] ?? "", sha: save[3] ?? "" })
  const run = APPROVAL_RUN.exec(prompt)
  if (run) return t("ix.approvalPromptRun", { bytes: run[1] ?? "", sha: run[2] ?? "" })
  return prompt
}

const SERVER_MESSAGE_PATTERNS: ReadonlyArray<{ pattern: RegExp; key: string }> = [
  { pattern: /^The Unit's session is gone \((.+)\)\.$/, key: "error.sessionGone" },
]

/** Localized known server error messages; anything else shows verbatim. */
export function serverMessage(message: string): string {
  for (const { pattern, key } of SERVER_MESSAGE_PATTERNS) {
    const m = pattern.exec(message)
    if (m) return t(key, { reason: m[1] ?? "" })
  }
  return message
}

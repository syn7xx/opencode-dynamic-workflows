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

/** Canned answer labels the server sends, keyed by their exact English text. Unknown answers show verbatim. */
export const ANSWER_KEYS: Record<string, string> = {
  "Allow once": "ix.answerAllowOnce",
  "Always allow": "ix.answerAlwaysAllow",
  Reject: "ix.answerReject",
  "Run once": "ix.answerRunOnce",
  "Always for this project": "ix.answerAlwaysProject",
  Save: "ix.answerSave",
}

/** Canned option descriptions the server sends, keyed by their exact English text. Unknown ones show verbatim. */
export const OPTION_DESCRIPTION_KEYS: Record<string, string> = {
  "Allow this request only.": "ix.optDescAllowOnce",
  "Allow matching requests from now on (saved by OpenCode).": "ix.optDescAlwaysAllow",
  "Refuse; the Unit is told why.": "ix.optDescRejectPermission",
  "Run this inline Workflow now.": "ix.optDescRunOnce",
  "Run inline Workflows in this project without asking.": "ix.optDescAlwaysProject",
  "Do not run it.": "ix.optDescRejectRun",
  "Save it as a durable Workflow. It then runs by name without approval.": "ix.optDescSave",
  "Do not save it.": "ix.optDescRejectSave",
}

/** The localized label of a known canned answer; free-text and unknown server values are shown verbatim. */
export function answerLabel(answer: string): string {
  const key = ANSWER_KEYS[answer]
  return key ? t(key) : answer
}

/** The localized description of a known canned option; unknown server values are shown verbatim. */
export function optionDescription(description: string): string {
  const key = OPTION_DESCRIPTION_KEYS[description]
  return key ? t(key) : description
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

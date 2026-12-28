/**
 * The interaction texts the server composes in English and the protocol carries as plain strings.
 *
 * They live here, not inline in `broker.ts` / `service.ts`, because the web app *parses* these exact shapes to
 * localize them (`packages/web/src/server-text.ts`): one module both sides can import means a reworded string fails
 * a test instead of silently dropping the Russian at runtime. Keep the shapes, not just the intent.
 *
 * No imports: the web app loads this through the package's `./interaction-text` export, without `broker.ts`.
 */

/** A canned answer the server offers. Localized by label in the web app (`answerLabel`). */
export interface CannedOption {
  readonly label: string
  readonly description: string
}

export const PERMISSION_OPTIONS: readonly CannedOption[] = [
  { label: "Allow once", description: "Allow this request only." },
  { label: "Always allow", description: "Allow matching requests from now on (saved by OpenCode)." },
  { label: "Reject", description: "Refuse; the Unit is told why." },
]

export const APPROVAL_OPTIONS: readonly CannedOption[] = [
  { label: "Run once", description: "Run this inline Workflow now." },
  { label: "Always for this project", description: "Run inline Workflows in this project without asking." },
  { label: "Reject", description: "Do not run it." },
]

export const SAVE_OPTIONS: readonly CannedOption[] = [
  { label: "Save", description: "Save it as a durable Workflow. It then runs by name without approval." },
  { label: "Reject", description: "Do not save it." },
]

/** The header of a permission interaction, e.g. `Permission: read`. Parsed by the web app (`ixHeader`). */
export const permissionHeader = (action: string): string => `Permission: ${action}`

/** A permission prompt. Parsed by the web app (`ixPrompt`); `(no resource)` is its own case. */
export const permissionPrompt = (action: string, resources: readonly string[]): string =>
  `A Unit wants to ${action}: ${resources.join(", ") || "(no resource)"}`

export const SAVE_HEADER = "Save inline Workflow?"
export const RUN_HEADER = "Run inline Workflow?"

/** A save approval's prompt. Parsed by the web app (`ixPrompt`); `sha` is the 12-character prefix. */
export const approvalSavePrompt = (target: string, bytes: number, sha: string): string =>
  `A model wants to save an inline Workflow as ${target} (${bytes} bytes, sha256 ${sha}). ` +
  "A saved Workflow runs by name, without approval, with your permissions."

/** A run approval's prompt. Parsed by the web app (`ixPrompt`). */
export const approvalRunPrompt = (bytes: number, sha: string): string =>
  `A model wants to run an inline Workflow (${bytes} bytes, sha256 ${sha}). ` +
  "Inline Workflows run with your permissions inside the OpenCode service."

/**
 * The error the transcript read reports when a Unit's session is gone. Wording the web app parses
 * (`packages/web/src/server-text.ts`, key `error.sessionGone`).
 */
export const sessionGoneMessage = (error: unknown): string =>
  `The Unit's session is gone (${error instanceof Error ? error.message : String(error)}).`

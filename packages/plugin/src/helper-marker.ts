/**
 * The helper-session convention shared by the engine and the cleanup surfaces: a Unit's helper sessions are
 * discovered by cleanup through either ancestry or this marker —
 *  - helpers created with `session.create` and `parentID` = the Unit's session are removed by the server's
 *    cascade when the Unit session is deleted;
 *  - forks and pre-convention orphans carry the marker in their title: the full `runId` after `wf/`, then a
 *    space, then a purpose. A fork cannot take a title at creation (`SessionForkInput = { sessionID, before? }`)
 *    and inherits "<title> (fork #N)", so the marker is set by renaming the fork right after `session.fork`.
 * The strings live here so the prompt directive and the cleanup discovery cannot drift apart.
 */

/** Title prefix that marks a helper session as this Run's: `wf/<runId> <purpose>`. */
export function helperMarker(runId: string): string {
  return `wf/${runId} `
}

/** True when a session title carries this Run's helper marker. */
export function isHelperSession(title: string | null | undefined, runId: string): boolean {
  return !!title && title.startsWith(helperMarker(runId))
}

/**
 * The one unconditional directive appended to every Unit prompt (first prompt and every restart — the restart
 * text is re-built from the raw prompt). A Unit cannot know its own ids (neither the system prompt nor the
 * `opencode.tools` surface exposes the current session id), so the runner injects them here.
 */
export function helperPromptDirective(runId: string, sessionID: string): string {
  return (
    `Helper sessions: create them with \`session.create\` passing \`parentID\` = "${sessionID}" — this Unit ` +
    `session's id; they are then removed with it by the cascade. To fork your own session (\`session.fork\` ` +
    `with \`sessionID\` = "${sessionID}"), rename the fork immediately afterwards to "${helperMarker(runId)}<purpose>" ` +
    `via \`opencode.session.rename\`, passing the fork's id from the \`session.fork\` result as \`sessionID\` — ` +
    `without that argument rename renames your own session and the fork stays unmarked.`
  )
}

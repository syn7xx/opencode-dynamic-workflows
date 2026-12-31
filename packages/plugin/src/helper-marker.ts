/**
 * The helper-session convention shared by the engine and the cleanup surfaces: a Unit's helper sessions are
 * discovered by cleanup through either ancestry or this marker —
 *  - helpers created with `session.create` and `parentID` = the Unit's session are removed by the server's
 *    cascade when the Unit session is deleted;
 *  - forks and pre-convention orphans carry the marker in their title: the full `runId` after `wf/`, then a
 *    space, then a purpose. A fork cannot take a title at creation (`SessionForkInput = { sessionID, before? }`)
 *    and inherits "<title> (fork #N)", so the marker is set by renaming the fork right after `session.fork`.
 * The mechanics are for the Unit's own opencode client (the SDK session API): the model-facing session tools
 * cannot follow them — `opencode.session.create` has no `parentID` parameter and there is no `session.fork` tool.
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

/** A restarted Unit's turn opens with this text before the raw prompt; `turnBoundaries` matches it too. */
export const RESTART_TURN_PREFIX = "The workflow operator restarted this task. Start again from the beginning:\n\n"

/**
 * The one unconditional directive appended to every Unit prompt (first prompt and every restart — the restart
 * text is re-built from the raw prompt). A Unit cannot know its own ids (neither the system prompt nor the
 * `opencode.tools` surface exposes the current session id), so the runner injects them here.
 */
export function helperPromptDirective(runId: string, sessionID: string): string {
  return (
    `Helper sessions: via your own opencode client (the SDK session API — the session model-tools cannot do ` +
    `this). Create them with \`session.create\` and \`parentID\` = "${sessionID}"; they are removed with this ` +
    `Unit by the cascade. To fork your session (\`session.fork\` with \`sessionID\` = "${sessionID}"), rename ` +
    `the fork at once (\`session.update\`) to "${helperMarker(runId)}<purpose>", passing the fork's id — ` +
    `renaming without it marks your own session, not the fork.`
  )
}

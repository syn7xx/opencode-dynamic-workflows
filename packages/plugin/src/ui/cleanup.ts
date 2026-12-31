/**
 * Retention from a surface with a full client: the server plugin cannot delete sessions, so a Run marked
 * `cleanup: "pending"` waits for such a surface. The surface deletes the Unit sessions and their helpers (the
 * exact-marker ones as targets, the `parentID` ones by the server's cascade) with `client.session.remove` and
 * reports what it deleted with `cleanupRun`. Only ever on an explicit user action. Shared by the TUI and the GUI.
 */
import { isHelperSession } from "../helper-marker"
import type { LibraryEntry, Run } from "../protocol"
import { isTerminal } from "../runs"
import { errorText, type WorkflowApi } from "./api"

export interface CleanupOutcome {
  readonly runId: string
  readonly deleted: number
  readonly pending: number
  readonly failures: ReadonlyArray<{ sessionID: string; error: string }>
}

/** The Unit sessions of a Run, each once. */
export function cleanupTargets(run: Pick<Run, "units">): string[] {
  return [...new Set(run.units.map((unit) => unit.sessionID).filter((id): id is string => !!id))]
}

/** A helper session a surface discovered — only what the marker rule needs. */
export interface HelperSession {
  id: string
  title?: string | null
}

/** One page of a surface's session listing — the `client.session.list` shape. */
export interface SessionListPage {
  readonly data: ReadonlyArray<HelperSession>
  readonly cursor?: { readonly next?: string | null }
}

/** A surface's `list`: the SDK's `client.session.list` (TUI) or a `GET /api/session` adapter (GUI). */
export type ListSessions = (input: {
  parentID?: string
  directory?: string
  cursor?: string
}) => Promise<SessionListPage>

/** What a cleanup surface provides: Run bookkeeping, session removal, and session listing for discovery. */
export interface CleanupDeps {
  readonly api: WorkflowApi
  readonly remove: (sessionID: string, directory: string | undefined) => Promise<void>
  readonly list: ListSessions
}

/** What discovery produced: the ids to delete, the directory to delete each in, and the cascade children count. */
export interface CleanupDiscovery {
  readonly targets: string[]
  readonly cascadeCount: number
  /** Each target's own directory — a worktree Unit's (and its helpers') sessions live outside the Run's location. */
  readonly at: Record<string, string>
}

/**
 * The Run's Unit sessions plus its marker helper sessions (forks and pre-convention orphans), each once, Unit
 * sessions first. Only the exact `wf/<runId> ` marker counts — a session without it is never a target, so
 * foreign sessions in the same directory stay untouched. `parentID` children are not targets: the server removes
 * them with their Unit by the cascade (counted separately by {@link fetchHelperSessions}).
 */
export function discoverCleanupTargets(
  run: Pick<Run, "runId" | "units">,
  helperSessions: readonly HelperSession[],
): string[] {
  const targets = cleanupTargets(run)
  const seen = new Set(targets)
  for (const helper of helperSessions) {
    if (seen.has(helper.id) || !isHelperSession(helper.title, run.runId)) continue
    seen.add(helper.id)
    targets.push(helper.id)
  }
  return targets
}

/** Every session a `list` call can return, following the pages. */
const allPages = async (
  list: ListSessions,
  input: { parentID?: string; directory?: string },
): Promise<HelperSession[]> => {
  const sessions: HelperSession[] = []
  let cursor: string | undefined
  do {
    const page = await list({ ...input, cursor })
    sessions.push(...page.data)
    cursor = page.cursor?.next ?? undefined
  } while (cursor)
  return sessions
}

/**
 * Discover a terminal Run's helper sessions from a surface with a full client, before any deletion. Two streams:
 * (a) each Unit's exact `parentID` children in that Unit's directory (`unit.location ?? run.location` — Units of
 * one Run may live in different directories, and children inherit the parent's cwd) — the cascade removes them
 * with the Unit, so they are counted, never targeted; (b) the marker filter over every Unit directory (where the
 * Units' forks live — a fork inherits its parent's directory) plus always a sample over `run.location` (legacy
 * orphans — with all-worktree Units it would never be scanned otherwise). A session that has both a parent and
 * the marker counts once: in `targets`, not in `cascadeCount`.
 */
export async function fetchHelperSessions(run: Run, list: ListSessions): Promise<CleanupDiscovery> {
  const children: HelperSession[] = []
  const directories = new Set([run.location])
  const at: Record<string, string> = {}
  for (const unit of run.units) {
    const directory = unit.location ?? run.location
    directories.add(directory)
    if (unit.sessionID) {
      at[unit.sessionID] = directory
      children.push(...(await allPages(list, { parentID: unit.sessionID, directory })))
    }
  }
  const marked: HelperSession[] = []
  for (const directory of directories) {
    const sessions = await allPages(list, { directory })
    for (const session of sessions) {
      if (!isHelperSession(session.title, run.runId)) continue
      marked.push(session)
      at[session.id] ??= directory
    }
  }
  const targets = discoverCleanupTargets(run, marked)
  const targeted = new Set(targets)
  return { targets, cascadeCount: children.filter((child) => !targeted.has(child.id)).length, at }
}

/**
 * Unit sessions only, each in its own directory — the fallback when helper discovery fails, so a broken listing
 * cannot block deleting the sessions that are reachable. Nothing is promised about helpers.
 */
export function unitOnlyDiscovery(run: Pick<Run, "runId" | "location" | "units">): CleanupDiscovery {
  const at: Record<string, string> = {}
  for (const unit of run.units) if (unit.sessionID) at[unit.sessionID] = unit.location ?? run.location
  return { targets: discoverCleanupTargets(run, []), cascadeCount: 0, at }
}

/** A session that is already gone counts as deleted. */
export function alreadyGone(error: unknown): boolean {
  return /not.?found/i.test(errorText(error)) || /NotFound/.test(JSON.stringify(error ?? ""))
}

/**
 * Delete one terminal Run's Unit sessions and its discovered helpers, and record the result on the Run. Discovery
 * runs first — reuse the surface's pre-confirm result when given (the confirm text's numbers are then exactly what
 * is deleted), otherwise repeat it here (the bulk path, where no per-Run confirm was shown), falling back to
 * Unit-only if that fails — a broken listing must not block the reachable Units. Helper ids ride in
 * `deleted` too; the service's `pending` accounting only counts Unit sessions, so extra ids are harmless.
 */
export async function cleanupRun(run: Run, deps: CleanupDeps, discovery?: CleanupDiscovery): Promise<CleanupOutcome> {
  if (!isTerminal(run.status)) throw new Error("Stop the Run before deleting its Unit sessions.")
  const { targets, at } = discovery ?? (await fetchHelperSessions(run, deps.list).catch(() => unitOnlyDiscovery(run)))
  const deleted: string[] = []
  const failures: Array<{ sessionID: string; error: string }> = []
  for (const sessionID of targets) {
    try {
      // A worktree Unit's session (and its helpers) lives in its own directory — delete it there, not in the Run's.
      await deps.remove(sessionID, at[sessionID])
      deleted.push(sessionID)
    } catch (error) {
      if (alreadyGone(error)) deleted.push(sessionID)
      else failures.push({ sessionID, error: errorText(error) })
    }
  }
  // Any failure this pass — a Unit's or a helper's — records nothing: the service counts Unit sessions only, so a
  // failed helper would otherwise be marked `done` and orphaned with no retry path. Deletion is idempotent
  // (`alreadyGone`), so the retry re-attempts everything.
  const recorded = await deps.api.cleanupRun({ runId: run.runId, deleted: failures.length ? [] : deleted })
  return { runId: run.runId, deleted: deleted.length, pending: recorded.pending, failures }
}

/**
 * The bulk confirm text's volume, summed over every terminal Run whose retention is `pending`: Unit sessions,
 * marker helpers discovery finds, and the cascade children that go with their Unit. Helpers without the marker
 * and without ancestry are found by nobody — they are promised here never. Returns each Run's discovery so the
 * same bulk action's {@link cleanupPending} reuses it (the confirm's numbers are exactly what is deleted) instead
 * of listing every directory a second time.
 */
export async function pendingVolume(
  entries: readonly LibraryEntry[],
  deps: Pick<CleanupDeps, "api" | "list">,
): Promise<{
  runs: number
  units: number
  marked: number
  cascade: number
  discoveries: ReadonlyMap<string, CleanupDiscovery>
}> {
  const volume = { runs: 0, units: 0, marked: 0, cascade: 0 }
  const discoveries = new Map<string, CleanupDiscovery>()
  for (const entry of entries) {
    if (!isTerminal(entry.status)) continue
    const { run } = await deps.api.getRun({ runId: entry.runId })
    if (run.cleanup !== "pending") continue
    volume.runs += 1
    // Same fallback as {@link cleanupRun}: one Run with a broken listing (a vanished worktree) must not abort the
    // whole bulk action — it contributes its Unit sessions only, and the reused discovery stays consistent with it.
    const discovery = await fetchHelperSessions(run, deps.list).catch(() => unitOnlyDiscovery(run))
    discoveries.set(run.runId, discovery)
    volume.units += cleanupTargets(run).length
    volume.marked += discovery.targets.length - cleanupTargets(run).length
    volume.cascade += discovery.cascadeCount
  }
  return { ...volume, discoveries }
}

/**
 * Every finished Run whose retention is `pending`: read each in full, clean up the ones that are. A Run's
 * pre-confirm discovery from {@link pendingVolume} — the same bulk action's cache, held by the caller only
 * from the dialog to the deletion — is used as is; without it each Run discovers here as before.
 */
export async function cleanupPending(
  entries: readonly LibraryEntry[],
  deps: CleanupDeps,
  discoveries?: ReadonlyMap<string, CleanupDiscovery>,
): Promise<CleanupOutcome[]> {
  const outcomes: CleanupOutcome[] = []
  for (const entry of entries) {
    if (!isTerminal(entry.status)) continue
    const { run } = await deps.api.getRun({ runId: entry.runId })
    if (run.cleanup !== "pending") continue
    outcomes.push(await cleanupRun(run, deps, discoveries?.get(run.runId)))
  }
  return outcomes
}

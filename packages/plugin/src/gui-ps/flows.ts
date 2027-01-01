/**
 * The Psychoscript GUI plugin's flows: user actions that need both the host context (`ctx`) and a controller. Kept
 * out of the views so rendering stays about rendering and actions read the same wherever they are triggered.
 *
 * Host services replace the legacy client calls:
 *  - Toast → `Toast` service; dialogs → `Dialog.ConfirmAsync`/`AlertAsync`/`PromptAsync`/`SelectAsync`.
 *  - Session create/remove/command and native OpenCode forms → `Server.RequestAsync` (the same HTTP endpoints the
 *    old `client.session.*`/`client.session.form.*` hit).
 */
import type { PendingInteraction, Run, WorkflowListing } from "../protocol"
import { findForm, formAnswer } from "../ui/answer"
import { cleanupTargets, type ListSessions, unitOnlyDiscovery } from "../ui/cleanup"
import { savedArgs, workflowName } from "../ui/format"
import { prettyJson } from "./format"
import { t } from "./i18n"
import type { WorkflowController } from "./model"
import type { PluginContext } from "./types"

/** The `Server` host service, narrowed to what the flows call. */
interface ServerRequests {
  RequestAsync<T = unknown>(
    method: "GET" | "POST" | "DELETE" | "PATCH" | "PUT",
    path: string,
    body?: unknown,
    options?: { directory?: string },
  ): Promise<{ ok: boolean; status: number; json?: T; text: string; error?: string }>
}

function serverOf(ctx: PluginContext): ServerRequests {
  return ctx.GetService("Server") as unknown as ServerRequests
}

/** The window's routed session, or the session that owns a Run (needed before the panel has a mounted session). */
function directoryOf(ctx: PluginContext): string | undefined {
  return ctx.GetService("Sessions").Routed()?.directory
}

/**
 * Removal of one session (a Unit's transcript), through the server the surface talks to. `directory` is the
 * session's own location (the Run's, or the Unit's for worktree Units); the routed session's directory is only
 * the fallback. A 404 is "already gone": it resolves, so the caller counts the session as deleted even when the
 * client's error text names nothing ("HTTP 404"). Every other failure throws the response's message — a refusal
 * the person must see.
 */
export async function removeSession(ctx: PluginContext, sessionID: string, directory?: string): Promise<void> {
  const res = await serverOf(ctx).RequestAsync("DELETE", `/api/session/${encodeURIComponent(sessionID)}`, undefined, {
    directory: directory ?? directoryOf(ctx),
  })
  if (res.status === 404) return
  // `ok` is the host's 2xx verdict; the status check is belt-and-braces for a host that sets `ok` on an error.
  if (!res.ok || res.status >= 400) throw new Error(res.error || res.text || `HTTP ${res.status}`)
}

/**
 * The listing half of helper discovery: `GET /api/session` scoped to a directory (the same routing as
 * `removeSession`), `parentID` narrowing to a Unit's exact children, `cursor` walking the pages.
 */
function listSessions(ctx: PluginContext): ListSessions {
  return async ({ parentID, directory, cursor }) => {
    const query = [
      parentID && `parentID=${encodeURIComponent(parentID)}`,
      cursor && `cursor=${encodeURIComponent(cursor)}`,
    ]
      .filter(Boolean)
      .join("&")
    const res = await serverOf(ctx).RequestAsync<{
      data?: Array<{ id: string; title?: string | null }>
      cursor?: { next?: string | null }
    }>("GET", `/api/session${query ? `?${query}` : ""}`, undefined, { directory: directory ?? directoryOf(ctx) })
    if (!res.ok || res.status >= 400) throw new Error(res.error || res.text || `HTTP ${res.status}`)
    return { data: res.json?.data ?? [], cursor: { next: res.json?.cursor?.next ?? null } }
  }
}

/**
 * Answer or dismiss a pending interaction. A native OpenCode form is answered through OpenCode's own form API (the
 * server refuses `replyInteraction` for it); every other interaction goes through the controller. Resolves to an
 * error message, or null when it was accepted.
 */
export async function replyInteraction(
  ctx: PluginContext,
  controller: WorkflowController,
  interaction: PendingInteraction,
  answers: string[][] | null,
): Promise<string | null> {
  if (!interaction.form) {
    return answers === null
      ? controller.dismiss(interaction.runId, interaction.interactionId)
      : controller.reply(interaction.runId, interaction.interactionId, answers)
  }
  const formID = interaction.form.formID
  const server = serverOf(ctx)
  const directory = directoryOf(ctx)
  try {
    const listed = await server.RequestAsync<{ data: unknown[] }>(
      "GET",
      `/api/session/${encodeURIComponent(interaction.sessionID)}/form`,
      undefined,
      { directory },
    )
    const form = findForm((listed.json?.data ?? []) as never, formID)
    if (!form) return "the form is no longer pending"
    if (answers === null) {
      await server.RequestAsync(
        "DELETE",
        `/api/session/${encodeURIComponent(interaction.sessionID)}/form/${encodeURIComponent(formID)}`,
        undefined,
        { directory },
      )
      return null
    }
    const mapped = formAnswer(form.fields, answers)
    if ("error" in mapped) return mapped.error
    await server.RequestAsync(
      "POST",
      `/api/session/${encodeURIComponent(interaction.sessionID)}/form/${encodeURIComponent(formID)}/reply`,
      { answer: mapped.answer },
      { directory },
    )
    return null
  } catch (error) {
    return String(error)
  }
}

/** Delete the Unit and helper sessions of every finished Run marked for cleanup, and report the outcome. */
export async function cleanupPending(ctx: PluginContext, controller: WorkflowController): Promise<void> {
  const outcomes = await controller.cleanupPending({
    remove: (id, directory) => removeSession(ctx, id, directory),
    list: listSessions(ctx),
  })
  if (!outcomes) return
  const deleted = outcomes.reduce((sum, outcome) => sum + outcome.deleted, 0)
  const failures = outcomes.flatMap((outcome) => outcome.failures)
  const toast = ctx.GetService("Toast")
  if (outcomes.length === 0) {
    toast.Show({ title: t(ctx, "toast.noSaved"), description: "" })
    return
  }
  if (failures.length)
    toast.Show({
      title: t(ctx, "toast.cleanupFailed", { deleted, failed: failures.length, error: failures[0]!.error }),
    })
  else
    toast.Show({
      title: t(ctx, "toast.cleaned", { runs: outcomes.length, deleted }),
      variant: "success",
    })
}

/** Ask for a one-use pairing code and show it, so a browser on another device can pair. */
export async function pairDevice(ctx: PluginContext, controller: WorkflowController): Promise<void> {
  const out = await controller.pair()
  if (!out) return
  await ctx.GetService("Dialog").AlertAsync({
    title: t(ctx, "pair.title"),
    body: t(ctx, "pair.body", {
      url: out.url,
      code: out.code,
      time: new Date(out.expiresAt).toLocaleTimeString(),
    }),
  })
}

/**
 * Start a saved Workflow as-is (no request, empty args), when it needs none. Opens its Run. Returns the Run's id, or
 * null when the Workflow needs args or the start failed.
 */
export async function startSaved(
  ctx: PluginContext,
  controller: WorkflowController,
  listing: WorkflowListing,
): Promise<string | null> {
  if (!savedArgs(listing).startable) return null
  const runId = await controller.startSaved(listing.key)
  if (runId) ctx.GetService("Toast").Show({ title: t(ctx, "toast.started", { name: listing.key }), variant: "success" })
  return runId
}

/**
 * Ask what a saved Workflow should do, then hand the request to an agent session via the server's slash command (the
 * same path the TUI takes): the agent builds the args and runs it. Opens the session the request was sent to.
 */
export async function useSaved(
  ctx: PluginContext,
  listing: WorkflowListing,
  sessionID: string | undefined,
  serverID: string | undefined,
): Promise<void> {
  const request = await ctx.GetService("Dialog").PromptAsync({
    title: t(ctx, "saved.runTitle", { key: listing.key }),
    body: t(ctx, "saved.runDescription", { description: listing.description }),
    placeholder: listing.whenToUse ?? t(ctx, "saved.runPlaceholder"),
  })
  if (request === undefined || request === null) return
  const target = sessionID ?? (await newSession(ctx, listing.key))
  if (!target) return
  // `/workflow` and `/workflows` are the plugin's own commands: such a key goes through `/workflow <key> <request>`.
  const name = listing.key.replaceAll(":", "/")
  const command =
    name === "workflow" || name === "workflows"
      ? { name: "workflow", text: `${listing.key} ${request}`.trim() }
      : { name, text: request }
  try {
    await serverOf(ctx).RequestAsync(
      "POST",
      `/api/session/${encodeURIComponent(target)}/command`,
      { ...command, delivery: "queue" },
      { directory: directoryOf(ctx) },
    )
  } catch (error) {
    ctx.GetService("Toast").Show({
      title: t(ctx, "saved.failed", { action: t(ctx, "action.runInSession"), error: String(error) }),
      variant: "error",
    })
    return
  }
  if (serverID) ctx.GetService("Tabs").Open({ server: serverID, sessionId: target, focus: true })
  ctx.GetService("Toast").Show({ title: t(ctx, "toast.sent", { command: command.name }), variant: "success" })
}

async function newSession(ctx: PluginContext, title: string): Promise<string | null> {
  try {
    const res = await serverOf(ctx).RequestAsync<{ id: string }>(
      "POST",
      `/api/session`,
      { title, location: directoryOf(ctx) },
      { directory: directoryOf(ctx) },
    )
    return res.json?.id ?? null
  } catch {
    return null
  }
}

/** Save a finished Run's script as a durable Workflow under a name the person chooses. */
export async function saveRun(
  ctx: PluginContext,
  controller: WorkflowController,
  runId: string,
  suggested: string,
): Promise<void> {
  const name = await ctx.GetService("Dialog").PromptAsync({
    title: t(ctx, "action.save"),
    body: t(ctx, "saved.saveDescription"),
    initial: suggested,
  })
  if (!name) return
  const saved = await controller.saveRun(runId, name)
  if (saved) ctx.GetService("Toast").Show({ title: t(ctx, "toast.saved", { key: saved.key }), variant: "success" })
}

/** Delete a terminal Run's Unit and helper sessions, after a confirmation that states the volume honestly. */
export async function deleteUnits(ctx: PluginContext, controller: WorkflowController, run: Run): Promise<void> {
  const io = {
    remove: (id: string, directory: string | undefined) => removeSession(ctx, id, directory),
    list: listSessions(ctx),
  }
  // Discovery before the confirm: the text's numbers are exactly what cleanupRun then deletes (passed through).
  // A failed listing falls back to Unit sessions only — a broken listing must not block what is reachable.
  const discovery = (await controller.discoverCleanup(run, io.list)) ?? unitOnlyDiscovery(run)
  if (discovery.targets.length === 0) {
    ctx.GetService("Toast").Show({ title: t(ctx, "toast.noSessions") })
    return
  }
  const units = cleanupTargets(run).length
  const marked = discovery.targets.length - units
  const ok = await ctx.GetService("Dialog").ConfirmAsync({
    title: t(ctx, "confirm.deleteTitle"),
    body: t(ctx, "confirm.deleteBody", {
      count: units,
      name: workflowName(run),
      helpers: marked + discovery.cascadeCount,
      marked,
      cascade: discovery.cascadeCount,
    }),
    confirmLabel: t(ctx, "confirm.delete"),
    destructive: true,
  })
  if (!ok) return
  const outcome = await controller.cleanupRun(run, io, discovery)
  if (!outcome) return
  if (outcome.failures.length)
    ctx.GetService("Toast").Show({
      title: t(ctx, "toast.cleanupFailed", {
        deleted: outcome.deleted,
        failed: outcome.failures.length,
        error: outcome.failures[0]!.error,
      }),
    })
  else
    ctx.GetService("Toast").Show({
      title: t(ctx, "toast.cleaned", { runs: 1, deleted: outcome.deleted }),
      variant: "success",
    })
}

/** (`prettyJson` is re-exported for the Unit view, which pretty-prints typed JSON output.) */
export { prettyJson }

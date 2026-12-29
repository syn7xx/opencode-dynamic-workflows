/**
 * The Psychoscript GUI plugin's host adapter: the workflow RPC (protocol v1) reached through the desktop app's host
 * services instead of an OpenCode client. The legacy Electron bundle called `client.rpc(WorkflowRpc)`; the
 * `plugin.toml` GUI runs in a sandboxed VM with no `fetch`, so the same methods go through
 * `Server.RpcAsync("workflow", …)` and the live stream through `Server.OnEvent("rpc.workflow.event")`.
 *
 * Only I/O lives here: the pure reducer (`src/ui/state.ts`), navigation, the answer state machine and the formatters
 * are reused unchanged. Every method is bound to one location (the panel's session directory), exactly as the client
 * binding did, so a Run is always read from and mutated at its own location.
 */
import type { ProtocolEvent } from "../protocol"
import type { WorkflowApi } from "../ui/api"

/** The result of one host RPC call, as `Server.RpcAsync` returns it (`{ ok, json, text }`). */
interface HostRpcResponse<T> {
  readonly ok: boolean
  readonly status: number
  readonly json?: T
  readonly text: string
  readonly error?: string
}

/** The `Server` host service, narrowed to the two methods this plugin uses. */
export interface ServerLike {
  RpcAsync<T = unknown>(
    rpcId: string,
    method: string,
    input?: unknown,
    options?: { directory?: string },
  ): Promise<HostRpcResponse<{ output?: T }>>
  OnEvent<T = unknown>(
    prefix: string,
    options?: { allServers?: boolean },
  ): { Connect(cb: (event: { data: T }) => void): unknown }
}

const RPC_ID = "workflow"

/** Unwrap the RPC envelope (`{ output }`) and throw the protocol message on a failed call. */
function unwrap<T>(res: HostRpcResponse<{ output?: T }>, method: string): T {
  if (!res.ok) {
    const body = res.json as { message?: string; data?: { message?: string } } | undefined
    throw new Error(body?.data?.message ?? body?.message ?? (res.error || `workflow.${method}: ${res.status}`))
  }
  return (res.json?.output ?? undefined) as T
}

/** Bind the workflow RPC to one location directory (undefined = the server's default location). */
export function createApi(server: ServerLike, directory: string | undefined): WorkflowApi {
  const options = directory ? { directory } : undefined
  const call =
    <T>(method: string) =>
    async (input: unknown = {}): Promise<T> =>
      unwrap<T>(await server.RpcAsync<T>(RPC_ID, method, input, options), method)
  return {
    info: call("info"),
    listRuns: call("listRuns"),
    getRun: call("getRun"),
    getUnit: call("getUnit"),
    getResult: call("getResult"),
    getTranscript: call("getTranscript"),
    getActivity: call("getActivity"),
    listWorkflows: call("listWorkflows"),
    startRun: call("startRun"),
    stopRun: call("stopRun"),
    stopUnit: call("stopUnit"),
    restartUnit: call("restartUnit"),
    resumeRun: call("resumeRun"),
    replyInteraction: call("replyInteraction"),
    cancelInteraction: call("cancelInteraction"),
    saveRun: call("saveRun"),
    cleanupRun: call("cleanupRun"),
    attach: call("attach"),
    detach: call("detach"),
    eventsSince: call("eventsSince"),
    pair: call("pair"),
    settings: call("settings"),
    saveSettings: call("saveSettings"),
    resetInlineApproval: call("resetInlineApproval"),
  }
}

/**
 * Subscribe to the workflow event stream (`rpc.workflow.event`). Events arrive for every location the server
 * serves; the caller filters by `data.location`. Returns an unsubscribe function.
 */
export function subscribeEvents(server: ServerLike, onEvent: (event: ProtocolEvent) => void): () => void {
  const connection = server.OnEvent<ProtocolEvent>("rpc.workflow.event", { allServers: true }).Connect((event) => {
    if (event?.data && typeof event.data === "object") onEvent(event.data)
  }) as { Disconnect?(): void }
  return () => connection?.Disconnect?.()
}

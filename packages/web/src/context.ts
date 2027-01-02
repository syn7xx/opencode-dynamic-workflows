import type { LibraryEntry } from "@syn7xx/opencode-dynamic-workflows/protocol"
import { createContext, useContext, type Accessor } from "solid-js"

import type { Api, GatewayInfo } from "./api"
import type { EventHub } from "./hub"

export interface AppContext {
  api: Api
  hub: EventHub
  info: Accessor<GatewayInfo>
  /** Ticks every second while something is running; drives elapsed figures. */
  now: Accessor<number>
  /** Announce through the polite live region (screen readers) and the toast strip. */
  announce(message: string, tone?: "info" | "attention" | "error"): void
  /** Open the pairing dialog; resolves true once paired. */
  requestPairing(reason?: string): Promise<boolean>
  /** Runs with at least one interaction waiting on a person, by run id. The rack's call reads this. */
  pending: Accessor<Map<string, number>>
  /** Runs the reader has already attended to; those stop counting toward the call until something new arrives. */
  seen: Accessor<Set<string>>
  markSeen(runId: string): void
  /** Every Run the Gateway knows about, newest first; the rail lists these. */
  runs: Accessor<LibraryEntry[]>
  runsLoaded: Accessor<boolean>
  /** The failure of the last list load, or null. A failed poll keeps the previous list; this says it happened. */
  runsError: Accessor<unknown>
  /** Ask for the list again — what an error note's retry button calls. */
  refreshRuns(): Promise<void>
}

export const App = createContext<AppContext>()

export function useApp(): AppContext {
  const context = useContext(App)
  if (!context) throw new Error("useApp outside <App.Provider>")
  return context
}

/**
 * The session-header strip: one line for the live Runs of the session in view, a click opens the panel. Ported from
 * the old `SessionStripView`, rendered as `ui.*` nodes on the `session.header` slot.
 */
import ui from "@opencode/ui"

import { formatElapsed } from "../progress"
import { elapsedOf } from "../ui/format"
import { sessionEntries } from "../ui/state"
import { t } from "./i18n"
import type { Loop } from "./views"

/** Render the strip for a session header, or null when the session has no live Runs. */
export function renderStrip(
  loop: Loop,
  sessionId: string | undefined,
  directory: string | undefined,
  onOpen: () => void,
): UiNode | null {
  if (!sessionId) return null
  const controller = loop.controllerFor(directory)
  const live = sessionEntries(controller.state, sessionId).filter((entry) => entry.live)
  if (live.length === 0) return null
  const now = controller.now
  const waiting = live.some((entry) => entry.waiting)
  const text =
    live.length === 1
      ? `${live[0]!.workflow.key ?? live[0]!.workflow.name} · ${live[0]!.settledUnits}/${live[0]!.units} · ${formatElapsed(elapsedOf(live[0]!, now))}${live[0]!.waiting ? " · ?" : ""}`
      : `${live.length} workflows · ${live.reduce((s, e) => s + e.settledUnits, 0)}/${live.reduce((s, e) => s + e.units, 0)} units${waiting ? " · ?" : ""}`
  return ui.frame(
    {
      direction: "row",
      align: "center",
      gap: 6,
      px: 8,
      py: 2,
      radius: 6,
      hover: "surface-hover",
      onPress: onOpen,
      focusable: true,
    },
    [
      ui.icon("task", { size: 12, tone: waiting ? "warning" : "accent" }),
      ui.text(text, { size: 12, truncate: true }),
      ui.text(t(loop.ctx, "command.openPanel"), { size: 11, color: "text-weaker", truncate: true }),
    ],
  )
}

/**
 * Per-panel UI state: the navigation stack (`src/ui/nav.ts`), the cursor, the phase filter, answer mode and the last
 * note — the reactive bits the old Electron panel kept in Solid signals. Here they are plain fields on one object
 * owned by the panel render, mutated through handlers that bump the controller version (which the memo key reads), so
 * a host redraw follows every change.
 */
import type { PendingInteraction } from "../protocol"
import { startAnswer, type AnswerState } from "../ui/answer"
import type { Tone } from "../ui/format"
import { initialNav, type Nav } from "../ui/nav"

export interface Note {
  readonly text: string
  readonly tone: Tone
}

/** A Run to open on (and, with `answer`, straight into its pending question), seeded by the composer badge. */
export type StartTarget = { runId?: string; answer?: boolean; at?: number } | undefined

export class PanelState {
  nav: Nav
  answer: AnswerState | null = null
  /** The phase whose Units are shown (null = all). */
  phase: string | null = null
  autoAnswer: boolean
  typingText = ""
  note: Note | null = null
  sending = false
  /** The last `start` seen, so a repeat of the same target re-seeds the navigation. */
  lastStart: string

  constructor(start: StartTarget) {
    this.nav = initialNav(start?.runId ? { runId: start.runId } : {})
    this.autoAnswer = start?.answer === true
    this.lastStart = JSON.stringify(start ?? {})
  }

  /** Apply a fresh `start` (the composer badge jumping to a Run). Returns true when it changed. */
  reseed(start: StartTarget): boolean {
    const key = JSON.stringify(start ?? {})
    if (key === this.lastStart) return false
    this.lastStart = key
    this.nav = initialNav(start?.runId ? { runId: start.runId } : {})
    this.answer = null
    this.autoAnswer = start?.answer === true
    return true
  }

  beginAnswer(interaction: PendingInteraction | undefined): void {
    if (!interaction) return
    this.note = null
    this.typingText = ""
    this.answer = startAnswer(interaction)
  }
}

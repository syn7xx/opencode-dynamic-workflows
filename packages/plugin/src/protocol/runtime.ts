/**
 * The protocol's zod-free runtime pieces: the version constant and the `Usage` helpers, split out of
 * `./index.ts` so a surface that must not carry zod (the Psychoscript GUI's sandboxed VM rejects `Symbol()`, which
 * zod uses) can import them without pulling the schemas. `./index.ts` re-exports them, so existing imports keep
 * working.
 *
 * Keep this module free of any `zod` import: it is the one protocol module a non-zod host may bundle.
 */
import type { Usage } from "./index"

export const PROTOCOL_VERSION = 1 as const

export function emptyUsage(): Usage {
  return { tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 }, cost: 0 }
}

export function addUsage(into: Usage, add: Usage): Usage {
  return {
    tokens: {
      input: into.tokens.input + add.tokens.input,
      output: into.tokens.output + add.tokens.output,
      reasoning: into.tokens.reasoning + add.tokens.reasoning,
      cacheRead: into.tokens.cacheRead + add.tokens.cacheRead,
      cacheWrite: into.tokens.cacheWrite + add.tokens.cacheWrite,
    },
    cost: into.cost + add.cost,
  }
}

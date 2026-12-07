import { expect, test } from "bun:test"
import path from "node:path"

test("our @opentui/core and @opentui/solid pins match @opencode/theme", () => {
  // @opencode/theme pins @opentui/core exactly; a drift resolves two copies and breaks tsc in src/tui/ui.tsx.
  const result = Bun.spawnSync(["bun", "run", path.join(import.meta.dir, "..", "script", "sync-opentui.ts"), "--check"])
  expect(result.stderr.toString()).toBe("")
  expect(result.exitCode).toBe(0)
})

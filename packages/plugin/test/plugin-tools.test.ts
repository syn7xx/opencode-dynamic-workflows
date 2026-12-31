/**
 * The `background` resolution of the `workflow` and `workflow_inline` tools (plugin.ts): an explicit argument
 * wins; omission follows the plugin's `startMode` option, read at call time (a config reload changes the default).
 */
import { describe, expect, it } from "bun:test"

import { resolveBackground } from "../src/host/plugin"

describe("resolveBackground", () => {
  it("an explicit argument wins; omission follows startMode", () => {
    expect(resolveBackground({}, "background")).toBe(true)
    expect(resolveBackground({}, "sync")).toBe(false)
    expect(resolveBackground({ background: true }, "sync")).toBe(true)
    expect(resolveBackground({ background: false }, "background")).toBe(false)
  })
})

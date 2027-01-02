/**
 * The settings page's draft model (settings-draft.ts): the active entry's options under flat dotted keys —
 * edits, per-key validation, the save patch, key transfer into a file without our entry, the restart flag.
 */
import { describe, expect, it } from "bun:test"

import {
  formatValue,
  isValidValue,
  matchesExpectation,
  parseText,
  SettingsDraft,
  type OptionValue,
} from "../src/ui/settings-draft"

/** An object-form entry's options, as a real config file would hold them. */
const PKG_ENTRY = {
  inline: "allow",
  startMode: "sync",
  notify: false,
  maxConcurrentUnits: 2,
  limits: { maxUnits: 500 },
  gateway: { enabled: false, port: 5000, allowedOrigins: ["http://a.example"] },
  providerConcurrency: { "github-copilot": 4 },
}

/** The same options under the model's flat dotted keys. */
const SAVED_FLAT: Record<string, OptionValue> = {
  inline: "allow",
  startMode: "sync",
  notify: false,
  maxConcurrentUnits: 2,
  "limits.maxUnits": 500,
  "gateway.enabled": false,
  "gateway.port": 5000,
  "gateway.allowedOrigins": ["http://a.example"],
  "providerConcurrency.github-copilot": 4,
}

describe("saved and draft", () => {
  it("nested options flatten into dotted keys, draft is a copy", () => {
    const draft = new SettingsDraft(PKG_ENTRY)
    expect(draft.saved).toEqual(SAVED_FLAT)
    expect(draft.draft).toEqual(SAVED_FLAT)
    expect(draft.dirty()).toBe(false)
    expect(draft.isValid()).toBe(true)
  })

  it("a string entry (no options) — empty saved and draft", () => {
    const draft = new SettingsDraft({})
    expect(draft.saved).toEqual({})
    expect(draft.draft).toEqual({})
    expect(draft.patch()).toEqual({})
  })

  it("junk in the file lands in the draft and keeps the model invalid until fixed", () => {
    const draft = new SettingsDraft({ maxConcurrentUnits: "many" })
    expect(draft.isValid()).toBe(false)
    draft.set("maxConcurrentUnits", 3)
    expect(draft.isValid()).toBe(true)
  })
})

describe("set / reset / discard", () => {
  it("set changes the draft, not saved", () => {
    const draft = new SettingsDraft(PKG_ENTRY)
    draft.set("maxConcurrentUnits", 7)
    expect(draft.draft.maxConcurrentUnits).toBe(7)
    expect(draft.saved.maxConcurrentUnits).toBe(2)
  })

  it("reset of a key from the file drops it from the draft, patch gives null", () => {
    const draft = new SettingsDraft(PKG_ENTRY)
    draft.reset("gateway.port")
    expect(draft.draft["gateway.port"]).toBeUndefined()
    expect(draft.patch()["gateway.port"]).toBeNull()
    expect(draft.dirty()).toBe(true)
  })

  it("reset of a key the file never had — no change", () => {
    const draft = new SettingsDraft(PKG_ENTRY)
    draft.reset("limits.maxItemsPerCall")
    expect(draft.patch()).toEqual({})
    expect(draft.dirty()).toBe(false)
  })

  it("reset of a draft-added key takes it out of the patch", () => {
    const draft = new SettingsDraft({})
    draft.set("providerConcurrency.gpt", 2)
    expect(draft.dirty()).toBe(true)
    draft.reset("providerConcurrency.gpt")
    expect(draft.patch()).toEqual({})
    expect(draft.dirty()).toBe(false)
  })

  it("discard returns to saved", () => {
    const draft = new SettingsDraft(PKG_ENTRY)
    draft.set("notify", true)
    draft.reset("limits.maxUnits")
    draft.discard()
    expect(draft.draft).toEqual(draft.saved)
    expect(draft.dirty()).toBe(false)
    expect(draft.isValid()).toBe(true)
  })
})

describe("patch", () => {
  it("changed keys with their values, untouched keys stay out", () => {
    const draft = new SettingsDraft(PKG_ENTRY)
    draft.set("notify", true)
    draft.set("limits.maxUnits", 50)
    expect(draft.patch()).toEqual({ notify: true, "limits.maxUnits": 50 })
  })

  it("arrays compare by content: the same list is not a change", () => {
    const draft = new SettingsDraft(PKG_ENTRY)
    draft.set("gateway.allowedOrigins", ["http://a.example"])
    expect(draft.patch()).toEqual({})
    draft.set("gateway.allowedOrigins", ["http://a.example", "http://b.example"])
    expect(draft.patch()).toEqual({ "gateway.allowedOrigins": ["http://a.example", "http://b.example"] })
  })

  it("an edit, an addition and a removal in one patch", () => {
    const draft = new SettingsDraft(PKG_ENTRY)
    draft.set("inline", "deny")
    draft.set("providerConcurrency.gpt", 2)
    draft.reset("notify")
    expect(draft.patch()).toEqual({ inline: "deny", notify: null, "providerConcurrency.gpt": 2 })
  })
})

describe("isValid", () => {
  /** Every rule mirrors the service's KEY_SCHEMAS (settings-file.ts) — the service stays the source of truth. */
  const valid: [string, OptionValue][] = [
    ["inline", "ask"],
    ["inline", "deny"],
    ["inlineCapabilities", false],
    ["notify", true],
    ["retention", "delete-on-success"],
    ["maxConcurrentUnits", 1],
    ["maxConcurrentRuns", 64],
    ["limits.maxUnits", 10],
    ["limits.maxItemsPerCall", 1],
    ["limits.maxUnitSteps", 2],
    ["gateway.enabled", true],
    ["gateway.bind", "loopback"],
    ["gateway.bind", "lan"],
    ["gateway.bind", "tailscale"],
    ["gateway.bind", "127.0.0.1"],
    ["gateway.bind", "::1"],
    ["gateway.bind", "::ffff:127.0.0.1"],
    ["gateway.bind", "0:0:0:0:0:ffff:1.2.3.4"],
    ["gateway.port", 0],
    ["gateway.port", 65_535],
    ["gateway.auth", "none"],
    ["gateway.web", false],
    ["gateway.allowedOrigins", []],
    ["gateway.allowedOrigins", ["https://x.test:8443"]],
    ["providerConcurrency.github-copilot", 1],
    ["askGraceMinutes", 0],
    ["askGraceMinutes", 5],
    ["askGraceMinutes", 1440],
  ]
  const invalid: [string, OptionValue][] = [
    ["inline", "maybe"],
    ["inlineCapabilities", "yes"],
    ["notify", 1],
    ["retention", "soon"],
    ["maxConcurrentUnits", 0],
    ["maxConcurrentUnits", 1.5],
    ["maxConcurrentUnits", 65],
    ["maxConcurrentRuns", -2],
    ["limits.maxUnits", 0],
    ["limits.maxUnits", 1_001],
    ["gateway.allowedOrigins", ["https://*"]],
    ["gateway.allowedOrigins", ["https://*.example.com"]],
    ["providerConcurrency.x", 65],
    ["gateway.bind", ""],
    ["gateway.bind", "http://x"],
    ["gateway.bind", "256.0.0.1"],
    ["gateway.bind", "010.1.1.1"],
    ["gateway.bind", "1.2.3.4.5"],
    ["gateway.bind", ":::"],
    ["gateway.bind", "::ffff:010.1.1.1"],
    ["gateway.bind", "::ffff:1.2.3.4.5"],
    ["gateway.port", -1],
    ["gateway.port", 65_536],
    ["gateway.port", 1.5],
    ["gateway.port", "80"],
    ["gateway.auth", "open"],
    ["gateway.allowedOrigins", "http://x.test"],
    ["gateway.allowedOrigins", ["http://x.test/path"]],
    ["gateway.allowedOrigins", ["not-an-origin"]],
    // `new URL(v).origin === v` rejects these (case folds, default ports drop, empty port), so the page must too:
    ["gateway.allowedOrigins", ["http://Example.com:80"]],
    ["gateway.allowedOrigins", ["http://host:"]],
    ["gateway.allowedOrigins", ["https://x.test:443"]],
    ["gateway.allowedOrigins", ["http://x.test:080"]],
    ["gateway.allowedOrigins", ["http://x.test:99999"]],
    ["providerConcurrency.github-copilot", 0],
    ["providerConcurrency.", 2],
    ["unknown.option", 1],
    ["askGraceMinutes", -1],
    ["askGraceMinutes", 1.5],
    ["askGraceMinutes", 1441],
    ["askGraceMinutes", "10"],
  ]

  it("valid values of every rule pass", () => {
    for (const [key, value] of valid) {
      const draft = new SettingsDraft({})
      draft.set(key, value)
      expect(draft.isValid()).toBe(true)
    }
  })

  it("invalid values and unknown keys block", () => {
    for (const [key, value] of invalid) {
      const draft = new SettingsDraft({})
      draft.set(key, value)
      expect(draft.isValid()).toBe(false)
    }
  })
})

describe("isValidValue: startMode", () => {
  it("background and sync pass", () => {
    expect(isValidValue("startMode", "background")).toBe(true)
    expect(isValidValue("startMode", "sync")).toBe(true)
  })

  it("anything else is rejected", () => {
    for (const value of ["later", "SYNC", "", 1, true, null, undefined])
      expect(isValidValue("startMode", value)).toBe(false)
  })
})

describe("invalidKeys", () => {
  it("names the draft keys that fail validation", () => {
    const draft = new SettingsDraft({ maxConcurrentUnits: "many" })
    draft.set("gateway.port", 99_999)
    expect(draft.invalidKeys()).toEqual(["gateway.port", "maxConcurrentUnits"])
  })

  it("a key reset out of the draft no longer blocks, even while the file still holds junk", () => {
    const draft = new SettingsDraft({ maxConcurrentUnits: "many" })
    expect(draft.invalidKeys()).toEqual(["maxConcurrentUnits"])
    draft.reset("maxConcurrentUnits")
    expect(draft.invalidKeys()).toEqual([])
    expect(draft.isValid()).toBe(true) // the patch removes the junk — Save is safe, so the hint must agree
  })
})

describe("restartNeeded", () => {
  it("an engine option is false, a gateway.* edit is true", () => {
    const draft = new SettingsDraft(PKG_ENTRY)
    draft.set("maxConcurrentUnits", 3)
    expect(draft.restartNeeded()).toBe(false)
    draft.set("gateway.port", 5050)
    expect(draft.restartNeeded()).toBe(true)
    draft.discard()
    expect(draft.restartNeeded()).toBe(false)
  })

  it("removing a gateway key needs a restart too", () => {
    const draft = new SettingsDraft(PKG_ENTRY)
    draft.reset("gateway.enabled")
    expect(draft.restartNeeded()).toBe(true)
  })

  it("a transfer without edits: gateway keys of the effective entry — true at targetHasEntry: false", () => {
    const draft = new SettingsDraft(PKG_ENTRY)
    expect(draft.patch()).toEqual({})
    expect(draft.restartNeeded()).toBe(false)
    expect(draft.restartNeeded(false)).toBe(true)
  })
})

describe("patchFor", () => {
  it("the file already carries the entry: patchFor(true) = patch()", () => {
    const draft = new SettingsDraft(PKG_ENTRY)
    draft.set("notify", true)
    expect(draft.patchFor(true)).toEqual(draft.patch())
    expect(draft.patchFor(true)).toEqual({ notify: true })
  })

  it("no entry in the file: the transfer — every saved key plus edits, reset keys stay out", () => {
    const draft = new SettingsDraft(PKG_ENTRY)
    draft.set("notify", true)
    draft.reset("gateway.port")
    expect(draft.patchFor(false)).toEqual({
      inline: "allow",
      startMode: "sync",
      notify: true,
      maxConcurrentUnits: 2,
      "limits.maxUnits": 500,
      "gateway.enabled": false,
      "gateway.allowedOrigins": ["http://a.example"],
      "providerConcurrency.github-copilot": 4,
    })
  })

  it("a transfer onto an empty entry — only the edits", () => {
    const draft = new SettingsDraft({})
    draft.set("gateway.port", 6000)
    expect(draft.patchFor(false)).toEqual({ "gateway.port": 6000 })
  })

  it("dirty(false) counts a transfer as a change, dirty() — only edits", () => {
    const draft = new SettingsDraft(PKG_ENTRY)
    expect(draft.dirty()).toBe(false)
    expect(draft.dirty(false)).toBe(true)
    expect(draft.dirty(true)).toBe(false)
  })
})

describe("parseText / formatValue", () => {
  it("empty text resets the key; digits become a number; junk stays a string so validation blocks it", () => {
    expect(parseText("maxConcurrentUnits", "   ")).toBeNull()
    expect(parseText("maxConcurrentUnits", "12")).toBe(12)
    expect(parseText("maxConcurrentUnits", "1e3")).toBe("1e3")
    expect(parseText("gateway.port", "0x10")).toBe("0x10")
    expect(parseText("providerConcurrency.github-copilot", "4")).toBe(4)
    expect(parseText("gateway.bind", "lan")).toBe("lan")
  })

  it("allowedOrigins split on lines and commas, trimming and dropping empties", () => {
    expect(parseText("gateway.allowedOrigins", "https://a.example\n https://b.example ,\n\nhttps://c.example")).toEqual(
      ["https://a.example", "https://b.example", "https://c.example"],
    )
    expect(parseText("gateway.allowedOrigins", "  ")).toBeNull()
  })

  it("formatValue shows an array one item per line", () => {
    expect(formatValue(undefined)).toBe("")
    expect(formatValue(5)).toBe("5")
    expect(formatValue(["a", "b"])).toBe("a\nb")
  })
})

describe("matchesExpectation", () => {
  it("a removal is settled when the source no longer points at the file", () => {
    const file = "/g/opencode.json"
    expect(matchesExpectation({ path: file, options: {} }, { file, patch: {}, removeEntry: true })).toBe(false)
    expect(matchesExpectation(null, { file, patch: {}, removeEntry: true })).toBe(true)
    expect(matchesExpectation({ path: "/other", options: {} }, { file, patch: {}, removeEntry: true })).toBe(true)
  })

  it("a write is settled only when the entry carries every patched value", () => {
    const file = "/g/opencode.json"
    const patch = { notify: true, "limits.maxUnits": 900 }
    const expectation = { file, patch, removeEntry: false }
    expect(matchesExpectation(null, expectation)).toBe(false)
    expect(matchesExpectation({ path: "/other", options: {} }, expectation)).toBe(false)
    // The pre-save options still answer: not settled.
    expect(matchesExpectation({ path: file, options: { notify: false, limits: { maxUnits: 900 } } }, expectation)).toBe(
      false,
    )
    expect(matchesExpectation({ path: file, options: { notify: true, limits: { maxUnits: 900 } } }, expectation)).toBe(
      true,
    )
    // A top-level key the flatten must carry (startMode) gates the same way.
    const start = { file, patch: { startMode: "sync" }, removeEntry: false }
    expect(matchesExpectation({ path: file, options: { startMode: "background" } }, start)).toBe(false)
    expect(matchesExpectation({ path: file, options: { startMode: "sync" } }, start)).toBe(true)
    // A `null` in the patch must be gone from the file.
    const removal = { file, patch: { notify: null }, removeEntry: false }
    expect(matchesExpectation({ path: file, options: { notify: true, limits: { maxUnits: 900 } } }, removal)).toBe(
      false,
    )
    expect(matchesExpectation({ path: file, options: { limits: { maxUnits: 900 } } }, removal)).toBe(true)
  })
})

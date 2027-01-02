/**
 * JSONC editing of the plugin's options entry in `opencode.json(c)` (settings-file.ts): the patcher changes only
 * our `plugins` entry — comments, key order and formatting of every other byte survive verbatim; every value is
 * validated before the file is touched; only config files inside the known scopes are accepted as save targets.
 */
import { afterEach, describe, expect, it } from "bun:test"
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"

import { parse } from "jsonc-parser"

import {
  applyOptionPatch,
  assertConfigTarget,
  type OptionPatch,
  removeOptionEntry,
  saveOptions,
  SettingsFileError,
} from "../src/service/settings-file"

const PKG = "@syn7xx/opencode-dynamic-workflows"

/** Root ignores file permissions — the EACCES scenario needs a real permission wall (CI and dev run unprivileged). */
const runningAsRoot = typeof process.getuid === "function" && process.getuid() === 0
/** Windows has no POSIX mode bits (chmod only toggles the read-only flag), so the permission-wall cases are POSIX-only. */
const windows = process.platform === "win32"

/** A realistic config: comments, trailing commas, another plugin, all option groups of ours. */
const COMMENTED = `{
  // user settings
  "theme": "dark",
  "plugins": [
    "other-plugin",
    {
      // the workflows plugin
      "package": "${PKG}",
      "options": {
        "inline": "ask",
        "notify": true,
        "limits": { "maxUnits": 500 },
        "gateway": { "port": 4320 },
      },
    },
  ],
}
`

function parseOptions(text: string): Record<string, unknown> {
  const root = parse(text, [], { allowTrailingComma: true }) as { plugins: unknown[] }
  const entry = root.plugins.find(
    (e) => typeof e === "object" && e !== null && (e as { package: string }).package === PKG,
  )
  return ((entry ?? {}) as { options?: Record<string, unknown> }).options ?? {}
}

/** Snapshot a set of env vars, run `fn`, restore them. */
function withEnv<T>(vars: Record<string, string | undefined>, fn: () => T): T {
  const saved = Object.fromEntries(Object.keys(vars).map((key) => [key, process.env[key]]))
  for (const [key, value] of Object.entries(vars)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  try {
    return fn()
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

describe("applyOptionPatch", () => {
  it("changes a scalar in options, leaving the surrounding bytes untouched", () => {
    const before = `{ "plugins": [{ "package": "${PKG}", "options": { "notify": true } }] }`
    expect(applyOptionPatch(before, { notify: false })).toBe(before.replace("true", "false"))
  })

  it("the same scalar — the text comes back unchanged", () => {
    const before = `{ "plugins": [{ "package": "${PKG}", "options": { "notify": true } }] }`
    expect(applyOptionPatch(before, { notify: true })).toBe(before)
  })

  it("changes a nested key and keeps comments and neighbours verbatim", () => {
    const after = applyOptionPatch(COMMENTED, { "limits.maxUnits": 200 })
    expect(parseOptions(after)).toMatchObject({ inline: "ask", notify: true, limits: { maxUnits: 200 } })
    expect(after).toContain("// user settings")
    expect(after).toContain("// the workflows plugin")
    expect(after).toContain('"theme": "dark"')
    expect(after).toContain('"other-plugin"')
  })

  it("creates missing intermediate objects (gateway.port, limits.maxUnitSteps)", () => {
    const before = `{ "plugins": [{ "package": "${PKG}", "options": {} }] }`
    const after = applyOptionPatch(before, { "gateway.port": 8080, "limits.maxUnitSteps": 100 })
    expect(parseOptions(after)).toEqual({ gateway: { port: 8080 }, limits: { maxUnitSteps: 100 } })
  })

  it("providerConcurrency.<id> — creates the map, neighbouring limits stay", () => {
    const after = applyOptionPatch(COMMENTED, { "providerConcurrency.github-copilot": 4 })
    expect(parseOptions(after)["providerConcurrency"]).toEqual({ "github-copilot": 4 })
    expect(parseOptions(after).limits).toEqual({ maxUnits: 500 })
  })

  it("providerConcurrency.<id> — adds to existing limits", () => {
    const before = `{ "plugins": [{ "package": "${PKG}", "options": { "providerConcurrency": { "a": 2 } } }] }`
    const after = applyOptionPatch(before, { "providerConcurrency.b": 3 })
    expect(parseOptions(after)["providerConcurrency"]).toEqual({ a: 2, b: 3 })
  })

  it("providerConcurrency.<dotted id> — written flat, not as a nested object", () => {
    const before = `{ "plugins": [{ "package": "${PKG}", "options": { "providerConcurrency": { "a": 2 } } }] }`
    const after = applyOptionPatch(before, { "providerConcurrency.vllm.local": 3 })
    expect(parseOptions(after)["providerConcurrency"]).toEqual({ a: 2, "vllm.local": 3 })
  })

  it("providerConcurrency.<dotted id> — flat when creating the entry too", () => {
    const after = applyOptionPatch(`{ "theme": "dark" }`, { "providerConcurrency.vllm.local": 3 })
    expect(parseOptions(after)["providerConcurrency"]).toEqual({ "vllm.local": 3 })
  })

  it("a duplicate entry — the patch edits the last one (last wins, like configSource)", () => {
    const before =
      `{ "plugins": [{ "package": "${PKG}", "options": { "inline": "deny" } }, ` +
      `{ "package": "${PKG}", "options": { "notify": false } }] }`
    const after = applyOptionPatch(before, { notify: true })
    const root = parse(after, [], { allowTrailingComma: true }) as {
      plugins: [{ options: { inline: string } }, { options: { notify: boolean } }]
    }
    expect(root.plugins[0].options).toEqual({ inline: "deny" })
    expect(root.plugins[1].options.notify).toBe(true)
  })

  it("null removes the key", () => {
    const after = applyOptionPatch(COMMENTED, { "gateway.port": null })
    expect(parseOptions(after).gateway).toEqual({})
    expect(after).toContain('"inline": "ask"')
  })

  it("null for a key the entry lacks — the text comes back unchanged", () => {
    const before = `{ "plugins": [{ "package": "${PKG}", "options": { "notify": true } }] }`
    expect(applyOptionPatch(before, { "gateway.port": null })).toBe(before)
  })

  it("an array value (gateway.allowedOrigins) is written wholesale", () => {
    const after = applyOptionPatch(COMMENTED, { "gateway.allowedOrigins": ["https://example.com"] })
    expect(parseOptions(after).gateway).toMatchObject({ allowedOrigins: ["https://example.com"] })
    expect(parseOptions(after).gateway).toMatchObject({ port: 4320 })
  })

  it("a string entry becomes { package, options } in place", () => {
    const before = `{\n  "plugins": [\n    "other",\n    "${PKG}",\n  ],\n}`
    const after = applyOptionPatch(before, { inline: "allow" })
    const root = parse(after, [], { allowTrailingComma: true }) as { plugins: unknown[] }
    expect(root.plugins[0]).toBe("other")
    expect(root.plugins[1]).toEqual({ package: PKG, options: { inline: "allow" } })
  })

  it("no entry yet — ours is appended to the end of plugins", () => {
    const before = `{\n  "plugins": [\n    "first",\n  ],\n}`
    const after = applyOptionPatch(before, { inline: "allow" })
    const root = parse(after, [], { allowTrailingComma: true }) as { plugins: unknown[] }
    expect(root.plugins).toEqual(["first", { package: PKG, options: { inline: "allow" } }])
  })

  it("no plugins array — it is created with our entry", () => {
    const before = `{\n  "theme": "dark",\n}`
    const after = applyOptionPatch(before, { inline: "allow" })
    expect(parse(after, [], { allowTrailingComma: true })).toEqual({
      theme: "dark",
      plugins: [{ package: PKG, options: { inline: "allow" } }],
    })
  })

  it("an empty file — an object with a plugins array is created", () => {
    const after = applyOptionPatch("", { inline: "allow" })
    expect(parse(after, [], { allowTrailingComma: true })).toEqual({
      plugins: [{ package: PKG, options: { inline: "allow" } }],
    })
  })

  it("a comments-only file behaves as empty; comments plus broken text is still a refusal", () => {
    const after = applyOptionPatch("// only comments\n// more\n", { inline: "allow" })
    expect(parse(after, [], { allowTrailingComma: true })).toEqual({
      plugins: [{ package: PKG, options: { inline: "allow" } }],
    })
    const broken = "/* block */ { broken"
    expect(applyOptionPatch(broken, { inline: "allow" })).toBe(broken)
  })

  it("a trailing comma is accepted", () => {
    const before = `{\n  "plugins": [\n    { "package": "${PKG}", "options": { "notify": true }, },\n  ],\n}`
    const after = applyOptionPatch(before, { notify: false })
    expect(parseOptions(after).notify).toBe(false)
  })

  it("an entry without options — options is created", () => {
    const before = `{ "plugins": [{ "package": "${PKG}" }] }`
    const after = applyOptionPatch(before, { inline: "deny" })
    expect(parseOptions(after)).toEqual({ inline: "deny" })
  })

  it("a file that is not an object — refused, text unchanged", () => {
    expect(applyOptionPatch("[]", { inline: "allow" })).toBe("[]")
    expect(applyOptionPatch('"x"', { inline: "allow" })).toBe('"x"')
  })

  it("broken JSONC — refused, text unchanged", () => {
    const broken = `{ "plugins": [ { "package": "${PKG}", "options":`
    expect(applyOptionPatch(broken, { inline: "allow" })).toBe(broken)
  })

  it("plugins that is not an array — refused, text unchanged", () => {
    const before = `{ "plugins": "x" }`
    expect(applyOptionPatch(before, { inline: "allow" })).toBe(before)
  })

  it("an unknown key — refused, text unchanged", () => {
    expect(applyOptionPatch(COMMENTED, { nope: 1 })).toBe(COMMENTED)
    expect(applyOptionPatch(COMMENTED, { "limits.nope": 1 })).toBe(COMMENTED)
    expect(applyOptionPatch(COMMENTED, { providerConcurrency: {} as never })).toBe(COMMENTED)
  })

  it("a value of the wrong type — refused, text unchanged", () => {
    const patches: Array<Record<string, unknown>> = [
      { inline: 5 },
      { inline: "sometimes" },
      { retention: "delete" },
      { inlineCapabilities: 1 },
      { notify: "yes" },
      { maxConcurrentUnits: 2.5 },
      { maxConcurrentUnits: 0 },
      { maxConcurrentRuns: -1 },
      { "limits.maxItemsPerCall": 0 },
      { "limits.maxUnitSteps": "many" },
      { "providerConcurrency.x": 1.5 },
      { "providerConcurrency.x": 0 },
      { "gateway.enabled": 1 },
      { "gateway.port": 65_536 },
      { "gateway.port": -1 },
      { "gateway.port": 1.5 },
      { "gateway.auth": "basic" },
      { "gateway.allowedOrigins": "https://example.com" },
      { "gateway.allowedOrigins": ["https://example.com/path"] },
      { "gateway.allowedOrigins": ["example.com"] },
    ]
    for (const patch of patches) expect(applyOptionPatch(COMMENTED, patch as OptionPatch)).toBe(COMMENTED)
  })

  it("startMode — background and sync apply, anything else is refused", () => {
    for (const mode of ["background", "sync"]) {
      const after = applyOptionPatch(COMMENTED, { startMode: mode })
      expect(parseOptions(after)).toMatchObject({ startMode: mode, notify: true })
    }
    for (const junk of ["later", "SYNC", "", 1, true]) {
      expect(applyOptionPatch(COMMENTED, { startMode: junk })).toBe(COMMENTED)
    }
  })

  it("an invalid bind — refused; loopback/lan/tailscale/IPv4/IPv6 pass", () => {
    expect(applyOptionPatch(COMMENTED, { "gateway.bind": "localhost" })).toBe(COMMENTED)
    expect(applyOptionPatch(COMMENTED, { "gateway.bind": "lan.example.com" })).toBe(COMMENTED)
    for (const bind of ["loopback", "lan", "tailscale", "0.0.0.0", "192.168.1.10", "::1", "::ffff:127.0.0.1"]) {
      const after = applyOptionPatch(COMMENTED, { "gateway.bind": bind })
      expect(parseOptions(after).gateway).toMatchObject({ bind })
    }
  })

  it("gateway.port = 0 passes (the OS picks the port)", () => {
    const after = applyOptionPatch(COMMENTED, { "gateway.port": 0 })
    expect(parseOptions(after).gateway).toMatchObject({ port: 0 })
  })

  it("askGraceMinutes — an integer 0..1440 applies, anything else is refused", () => {
    for (const minutes of [0, 5, 1440]) {
      const after = applyOptionPatch(COMMENTED, { askGraceMinutes: minutes })
      expect(parseOptions(after)).toMatchObject({ askGraceMinutes: minutes })
    }
    for (const junk of [-1, 1.5, 1441, "10", true]) {
      expect(applyOptionPatch(COMMENTED, { askGraceMinutes: junk })).toBe(COMMENTED)
    }
  })

  it("a patch is atomic: one valid key plus one invalid — text unchanged", () => {
    expect(applyOptionPatch(COMMENTED, { inline: "allow", "gateway.port": 99_999 })).toBe(COMMENTED)
  })

  it("an option whose parent is a scalar — refused, the whole patch is dropped", () => {
    const before = `{ "plugins": [{ "package": "${PKG}", "options": { "gateway": "oops" } }] }`
    expect(applyOptionPatch(before, { inline: "allow", "gateway.port": 8080 })).toBe(before)
  })
})

describe("removeOptionEntry", () => {
  it("removes the plugin's object entry, the rest verbatim", () => {
    const after = removeOptionEntry(COMMENTED)
    const root = parse(after, [], { allowTrailingComma: true }) as { plugins: unknown[] }
    expect(root.plugins).toEqual(["other-plugin"])
    expect(after).toContain("// user settings")
    expect(after).toContain('"theme": "dark"')
  })

  it("removes the plugin's string entry", () => {
    const before = `{\n  "plugins": [\n    "other",\n    "${PKG}",\n  ],\n}`
    const after = removeOptionEntry(before)
    expect((parse(after, [], { allowTrailingComma: true }) as { plugins: unknown[] }).plugins).toEqual(["other"])
  })

  it("no entry — text unchanged", () => {
    const before = `{\n  "plugins": ["other"],\n}`
    expect(removeOptionEntry(before)).toBe(before)
    expect(removeOptionEntry("{}")).toBe("{}")
  })

  it("a non-object or broken file — text unchanged", () => {
    expect(removeOptionEntry("[]")).toBe("[]")
    expect(removeOptionEntry("{ plugins: ")).toBe("{ plugins: ")
  })

  it("plugins that is not an array — text unchanged", () => {
    expect(removeOptionEntry('{ "plugins": 5 }')).toBe('{ "plugins": 5 }')
  })

  it("a compact array (no whitespace) — the fallback yields parseable text without our entry", () => {
    const before = `{"theme":"dark","plugins":["other",{"package":"${PKG}","options":{"a":1}}],"keep":true}`
    const after = removeOptionEntry(before)
    const root = parse(after, [], { allowTrailingComma: true }) as { plugins: unknown[]; theme: string; keep: boolean }
    expect(root.plugins).toEqual(["other"])
    expect(root.theme).toBe("dark")
    expect(root.keep).toBe(true)
  })

  // jsonc-parser's delete-edit corrupts any array written on one line when ours is last — the whole-array
  // fallback recomputes from the ORIGINAL text, and these spell out the shapes the corruption used to eat.
  it("one-line array, our string entry last, a key after plugins — valid output, neighbours survive", () => {
    const before = `{\n  "plugins": ["opencode-foo", "${PKG}"],\n  "model": "anthropic/claude"\n}\n`
    const after = removeOptionEntry(before)
    const root = parse(after, [], { allowTrailingComma: true }) as { plugins: string[]; model: string }
    expect(root.plugins).toEqual(["opencode-foo"])
    expect(root.model).toBe("anthropic/claude")
  })

  it("one-line array with a key before plugins — valid output, neighbours survive", () => {
    const before = `{\n  "model": "anthropic/claude",\n  "plugins": ["opencode-foo", "${PKG}"]\n}\n`
    const after = removeOptionEntry(before)
    const root = parse(after, [], { allowTrailingComma: true }) as { plugins: string[]; model: string }
    expect(root.plugins).toEqual(["opencode-foo"])
    expect(root.model).toBe("anthropic/claude")
  })

  it("a whole config on one line — valid output without our entry", () => {
    const before = `{"plugins":["opencode-foo","${PKG}"],"model":"m"}\n`
    const after = removeOptionEntry(before)
    const root = parse(after, [], { allowTrailingComma: true }) as { plugins: string[]; model: string }
    expect(root.plugins).toEqual(["opencode-foo"])
    expect(root.model).toBe("m")
  })
})

describe("assertConfigTarget", () => {
  let temp: string
  const makeTemp = (): string => mkdtempSync(path.join(os.tmpdir(), "wf-settings-"))

  afterEach(() => {
    if (temp) rmSync(temp, { recursive: true })
  })

  it("allows opencode.json(c) in the global dir", () => {
    temp = makeTemp()
    withEnv({ XDG_CONFIG_HOME: temp, OPENCODE_CONFIG_DIR: undefined }, () => {
      const dir = path.join(temp, "opencode")
      mkdirSync(dir)
      assertConfigTarget(path.join(dir, "opencode.json"), { location: temp })
      assertConfigTarget(path.join(dir, "opencode.jsonc"), { location: temp })
      expect(() => assertConfigTarget(path.join(dir, "settings.json"), { location: temp })).toThrow(SettingsFileError)
    })
  })

  it("allows a file in $OPENCODE_CONFIG_DIR and refuses a neighbouring one", () => {
    temp = makeTemp()
    withEnv({ XDG_CONFIG_HOME: temp, OPENCODE_CONFIG_DIR: path.join(temp, "custom") }, () => {
      assertConfigTarget(path.join(temp, "custom", "opencode.json"), { location: temp })
      expect(() => assertConfigTarget(path.join(temp, "elsewhere", "opencode.json"), { location: temp })).toThrow(
        SettingsFileError,
      )
    })
  })

  it("allows the project directory chain: direct files and .opencode at the session and its ancestors", () => {
    temp = makeTemp()
    withEnv({ XDG_CONFIG_HOME: temp, OPENCODE_CONFIG_DIR: undefined }, () => {
      const proj = path.join(temp, "proj")
      const sub = path.join(proj, "sub")
      mkdirSync(sub, { recursive: true })
      mkdirSync(path.join(proj, ".opencode"))
      assertConfigTarget(path.join(sub, "opencode.json"), { location: sub })
      assertConfigTarget(path.join(proj, "opencode.jsonc"), { location: sub })
      assertConfigTarget(path.join(proj, ".opencode", "opencode.json"), { location: sub })
      // Каталог-предок (temp) — тоже в цепочке; соседний каталог temp/other — нет.
      assertConfigTarget(path.join(temp, "opencode.json"), { location: sub })
      expect(() => assertConfigTarget(path.join(temp, "other", "opencode.json"), { location: sub })).toThrow(
        SettingsFileError,
      )
      expect(() =>
        assertConfigTarget(path.join(temp, "other", ".opencode", "opencode.json"), { location: sub }),
      ).toThrow(SettingsFileError)
    })
  })

  it("symlinks are resolved before the compare", () => {
    temp = makeTemp()
    withEnv({ XDG_CONFIG_HOME: temp, OPENCODE_CONFIG_DIR: undefined }, () => {
      const proj = path.join(temp, "proj")
      mkdirSync(proj)
      const real = path.join(temp, "real-config")
      mkdirSync(real)
      writeFileSync(path.join(real, "opencode.json"), "{}")
      symlinkSync(real, path.join(proj, ".opencode"), "dir")
      assertConfigTarget(path.join(proj, ".opencode", "opencode.json"), { location: proj })
      // Файл-симлинк в цепочке тоже разрешается.
      const real2 = path.join(temp, "real2")
      mkdirSync(real2)
      symlinkSync(path.join(real2, "opencode.json"), path.join(proj, "linked.json"))
      expect(() => assertConfigTarget(path.join(proj, "linked.json"), { location: proj })).toThrow(SettingsFileError)
    })
  })

  it("a path outside the editable scopes — SettingsFileError with code forbidden naming the file", () => {
    temp = makeTemp()
    const outside = path.join(temp, "elsewhere", "opencode.json")
    try {
      assertConfigTarget(outside, { location: temp })
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(SettingsFileError)
      expect((error as SettingsFileError).code).toBe("forbidden")
      expect((error as Error).message).toContain("opencode.json")
    }
  })

  it("relative paths and `..` are normalized before the compare", () => {
    temp = makeTemp()
    withEnv({ XDG_CONFIG_HOME: temp, OPENCODE_CONFIG_DIR: undefined }, () => {
      const proj = path.join(temp, "proj")
      mkdirSync(proj)
      const file = path.join(proj, "nested", "..", "opencode.json")
      assertConfigTarget(file, { location: proj })
    })
  })
})

describe("saveOptions", () => {
  let temp: string
  const makeTemp = (): string => mkdtempSync(path.join(os.tmpdir(), "wf-settings-save-"))

  afterEach(() => {
    if (temp) rmSync(temp, { recursive: true })
  })

  it("patches the file in place: the comment survives, permissions stay", () => {
    temp = makeTemp()
    const file = path.join(temp, "opencode.json")
    writeFileSync(file, `{\n  // mine\n  "plugins": [{ "package": "${PKG}", "options": { "notify": true } }],\n}\n`)
    chmodSync(file, 0o640)
    saveOptions(file, { patch: { inline: "allow" } })
    const after = readFileSync(file, "utf8")
    expect(after).toContain("// mine")
    expect(parseOptions(after)).toMatchObject({ notify: true, inline: "allow" })
    expect(lstatSync(file).isSymbolicLink()).toBe(false)
    if (!windows) expect(lstatSync(file).mode & 0o777).toBe(0o640)
  })

  it("a write through a symlink updates the target; the link stays a link", () => {
    temp = makeTemp()
    const target = path.join(temp, "real.json")
    writeFileSync(target, `{\n  "plugins": [{ "package": "${PKG}", "options": {} }]\n}`)
    const link = path.join(temp, "link.json")
    symlinkSync(target, link)
    saveOptions(link, { patch: { notify: false } })
    expect(parseOptions(readFileSync(target, "utf8")).notify).toBe(false)
    expect(lstatSync(link).isSymbolicLink()).toBe(true)
  })

  it("creates the missing .opencode dir and the new file", () => {
    temp = makeTemp()
    const file = path.join(temp, ".opencode", "opencode.jsonc")
    saveOptions(file, { patch: { "gateway.port": 0 } })
    const after = readFileSync(file, "utf8")
    expect(after.endsWith("\n")).toBe(true)
    expect(parseOptions(after).gateway).toEqual({ port: 0 })
  })

  it("removeEntry removes the entry from the file", () => {
    temp = makeTemp()
    const file = path.join(temp, "opencode.json")
    writeFileSync(file, `{\n  "plugins": ["other", { "package": "${PKG}", "options": { "notify": true } }],\n}\n`)
    saveOptions(file, { removeEntry: true })
    const after = readFileSync(file, "utf8")
    expect((parse(after, [], { allowTrailingComma: true }) as { plugins: unknown[] }).plugins).toEqual(["other"])
  })

  it("removeEntry on a one-line array writes a file that parses, with the neighbours intact", () => {
    temp = makeTemp()
    const file = path.join(temp, "opencode.json")
    const before = `{\n  "plugins": ["other", "${PKG}"],\n  "model": "m"\n}\n`
    writeFileSync(file, before)
    const after = saveOptions(file, { removeEntry: true })
    const root = parse(after, [], { allowTrailingComma: true }) as { plugins: string[]; model: string }
    expect(root.plugins).toEqual(["other"])
    expect(root.model).toBe("m")
  })

  it("a UTF-8 BOM survives the round-trip and the file stays valid", () => {
    temp = makeTemp()
    const file = path.join(temp, "opencode.json")
    writeFileSync(file, `\uFEFF{\n  "plugins": [{ "package": "${PKG}", "options": { "notify": true } }]\n}\n`)
    const after = saveOptions(file, { patch: { notify: false } })
    expect(after.startsWith("\uFEFF")).toBe(true)
    expect(parseOptions(after.slice(1)).notify).toBe(false)
  })

  it("a 4-space-indented file keeps its indent inside the edited region", () => {
    temp = makeTemp()
    const file = path.join(temp, "opencode.json")
    writeFileSync(
      file,
      `{\n    "plugins": [\n        {\n            "package": "${PKG}",\n            "options": {\n                "notify": true\n            }\n        }\n    ]\n}\n`,
    )
    const after = saveOptions(file, { patch: { inline: "allow" } })
    expect(after).toContain('\n                "inline": "allow"')
    expect(parseOptions(after)).toMatchObject({ notify: true, inline: "allow" })
  })

  it("a tab-indented file keeps tabs inside the edited region", () => {
    temp = makeTemp()
    const file = path.join(temp, "opencode.json")
    writeFileSync(
      file,
      `{\n\t"plugins": [\n\t\t{\n\t\t\t"package": "${PKG}",\n\t\t\t"options": {\n\t\t\t\t"notify": true\n\t\t\t}\n\t\t}\n\t]\n}\n`,
    )
    const after = saveOptions(file, { patch: { inline: "allow" } })
    expect(after).toContain('\n\t\t\t\t"inline": "allow"')
    expect(parseOptions(after)).toMatchObject({ notify: true, inline: "allow" })
  })

  it("a path entry (local install) — the patch edits it instead of appending a by-name entry", () => {
    temp = makeTemp()
    const file = path.join(temp, "opencode.json")
    // `JSON.stringify` escapes the Windows separators of `os.tmpdir()` — raw backslashes are not valid JSONC.
    writeFileSync(file, `{\n  "plugins": [{ "package": ${JSON.stringify(temp)}, "options": { "notify": true } }]\n}\n`)
    saveOptions(file, { patch: { inline: "allow" } }, temp)
    const after = readFileSync(file, "utf8")
    const root = parse(after, [], { allowTrailingComma: true }) as { plugins: unknown[] }
    expect(root.plugins).toEqual([{ package: temp, options: { notify: true, inline: "allow" } }])
  })

  it("a path entry — removeEntry removes it", () => {
    temp = makeTemp()
    const file = path.join(temp, "opencode.json")
    writeFileSync(
      file,
      `{\n  "plugins": ["other", { "package": ${JSON.stringify(temp)}, "options": { "notify": true } }]\n}\n`,
    )
    const after = saveOptions(file, { removeEntry: true }, temp)
    expect((parse(after, [], { allowTrailingComma: true }) as { plugins: unknown[] }).plugins).toEqual(["other"])
  })

  it("an invalid patch — SettingsFileError(invalid_args), file untouched", () => {
    temp = makeTemp()
    const file = path.join(temp, "opencode.json")
    const before = `{\n  "plugins": [{ "package": "${PKG}", "options": { "notify": true } }],\n}\n`
    writeFileSync(file, before)
    try {
      saveOptions(file, { patch: { "gateway.port": 99_999 } })
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(SettingsFileError)
      expect((error as SettingsFileError).code).toBe("invalid_args")
      expect(readFileSync(file, "utf8")).toBe(before)
    }
  })

  it("a non-enum startMode — SettingsFileError(invalid_args), file untouched", () => {
    temp = makeTemp()
    const file = path.join(temp, "opencode.json")
    const before = `{\n  "plugins": [{ "package": "${PKG}", "options": { "notify": true } }],\n}\n`
    writeFileSync(file, before)
    try {
      saveOptions(file, { patch: { startMode: "later" } })
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(SettingsFileError)
      expect((error as SettingsFileError).code).toBe("invalid_args")
      expect(readFileSync(file, "utf8")).toBe(before)
    }
  })

  it("a broken file — SettingsFileError(invalid_state)", () => {
    temp = makeTemp()
    const file = path.join(temp, "opencode.json")
    writeFileSync(file, "{ plugins: ")
    try {
      saveOptions(file, { patch: { inline: "allow" } })
      expect.unreachable()
    } catch (error) {
      expect((error as SettingsFileError).code).toBe("invalid_state")
    }
  })

  it("a directory at the read path (EISDIR) — SettingsFileError(invalid_state)", () => {
    temp = makeTemp()
    const file = path.join(temp, "opencode.json")
    mkdirSync(file)
    try {
      saveOptions(file, { patch: { inline: "allow" } })
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(SettingsFileError)
      expect((error as SettingsFileError).code).toBe("invalid_state")
      expect((error as Error).message).toContain(file)
    }
  })

  it.skipIf(runningAsRoot || windows)(
    "an unreadable file (EACCES) — SettingsFileError(invalid_state), not rewritten",
    () => {
      temp = makeTemp()
      const file = path.join(temp, "opencode.json")
      writeFileSync(file, "{\n}\n")
      chmodSync(file, 0o000)
      let failed: unknown
      try {
        saveOptions(file, { patch: { inline: "allow" } })
        expect.unreachable()
      } catch (error) {
        failed = error
      } finally {
        chmodSync(file, 0o600) // вернуть доступ до verify-read — сам файл всё ещё 0o000 внутри catch
      }
      expect(failed).toBeInstanceOf(SettingsFileError)
      expect((failed as SettingsFileError).code).toBe("invalid_state")
      expect(readFileSync(file, "utf8")).toBe("{\n}\n")
    },
  )
})

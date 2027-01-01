/**
 * Where the plugin's options come from and which file the settings page writes (settings-source.ts): the last
 * `info.plugins` entry of our package wins across `GET /api/config` entries, `OPENCODE_CONFIG_CONTENT` overrides
 * every file entry, and the save target follows the page's scope rules («Глобально / Этот проект»).
 */
import { describe, expect, it } from "bun:test"

import { configSource, samePath, settingsTarget, type ConfigEntry } from "../src/ui/settings-source"

const PKG = "@syn7xx/opencode-dynamic-workflows"
const PKG_DIR = "/repo/packages/plugin"
const DIR = "/work/project"
const GLOBAL_DIR = "/home/u/.config/opencode"

/** A document entry (a parsed config file); `path` omitted = `OPENCODE_CONFIG_CONTENT`. */
function doc(path: string, plugins: NonNullable<ConfigEntry["info"]>["plugins"]): ConfigEntry {
  return { type: "document", path, info: { plugins } }
}

const ctx = { package: PKG, packageDir: PKG_DIR, directory: DIR }

/** `settingsTarget` input: session facts plus which files exist on disk. */
function targetInput(entries: ConfigEntry[], existing: string[] = [], configDir?: string) {
  return {
    entries,
    ...ctx,
    globalDir: GLOBAL_DIR,
    configDir,
    defaultFile: `${GLOBAL_DIR}/opencode.jsonc`,
    exists: (file: string) => existing.includes(file),
  }
}

describe("configSource", () => {
  it("no entries mention the plugin — source: null", () => {
    const entries = [doc(`${GLOBAL_DIR}/opencode.json`, ["other-plugin", { package: "another", options: {} }])]
    expect(configSource(entries, ctx)).toEqual({ source: null, envContent: false })
    expect(configSource([], ctx)).toEqual({ source: null, envContent: false })
  })

  it("a string entry — global with empty options", () => {
    const file = `${GLOBAL_DIR}/opencode.json`
    expect(configSource([doc(file, ["other", PKG])], ctx)).toEqual({
      source: { path: file, scope: "global", options: {} },
      envContent: false,
    })
  })

  it("an object entry carries its options", () => {
    const file = `${GLOBAL_DIR}/opencode.jsonc`
    const options = { notify: true, limits: { maxUnits: 500 } }
    expect(configSource([doc(file, [{ package: PKG, options }])], ctx)).toEqual({
      source: { path: file, scope: "global", options },
      envContent: false,
    })
  })

  it("the last entry wins: a project entry beats the global one", () => {
    const global = `${GLOBAL_DIR}/opencode.json`
    const project = `${DIR}/.opencode/opencode.jsonc`
    const entries = [
      doc(global, [{ package: PKG, options: { notify: true } }]),
      doc(project, [{ package: PKG, options: { notify: false } }]),
    ]
    expect(configSource(entries, ctx).source).toEqual({ path: project, scope: "project", options: { notify: false } })
  })

  it("a file inside the session dir or its ancestors — project, otherwise global", () => {
    const inDir = configSource([doc(`${DIR}/opencode.json`, [PKG])], ctx).source
    const inDotOpencode = configSource([doc(`${DIR}/.opencode/opencode.json`, [PKG])], ctx).source
    const inAncestor = configSource([doc("/work/opencode.json", [PKG])], ctx).source
    expect([inDir?.scope, inDotOpencode?.scope, inAncestor?.scope]).toEqual(["project", "project", "project"])
    expect(configSource([doc("/elsewhere/opencode.json", [PKG])], ctx).source?.scope).toBe("global")
  })

  it("a local (path) install: matches packageDir after normalization", () => {
    const file = `${GLOBAL_DIR}/opencode.json`
    const variants = [
      PKG_DIR, // absolute path
      `file://${PKG_DIR}`, // file:// URL
      `${PKG_DIR}/`, // trailing slash
      `${PKG_DIR}/nested/..`, // an extra ..
      `./plugin`, // relative to the entry file's dir
    ]
    for (const variant of variants) {
      const entries = [doc("/repo/packages/opencode.jsonc", [variant])]
      expect(configSource(entries, ctx).source?.path).toBe(entries[0]!.path)
    }
    expect(configSource([doc(file, ["/repo/other/plugin"])], ctx).source).toBeNull()
  })

  it("a Windows path entry: drive spellings match packageDir and the file classifies as project", () => {
    const winCtx = { package: PKG, packageDir: "C:\\repo\\packages\\plugin", directory: "C:\\work\\project" }
    const file = "C:\\work\\project\\opencode.json"
    const variants = ["C:\\repo\\packages\\plugin", "c:/repo/packages/plugin", "file:///C:/repo/packages/plugin"]
    for (const variant of variants) {
      expect(configSource([doc(file, [variant])], winCtx).source?.scope).toBe("project")
    }
    expect(configSource([doc(file, ["C:\\repo\\other\\plugin"])], winCtx).source).toBeNull()
  })

  it("OPENCODE_CONFIG_CONTENT mentions the plugin — source: null and envContent, even with file entries", () => {
    const file = `${GLOBAL_DIR}/opencode.json`
    const envEntry: ConfigEntry = { type: "document", info: { plugins: [PKG] } }
    expect(configSource([doc(file, [{ package: PKG, options: { notify: true } }]), envEntry], ctx)).toEqual({
      source: null,
      envContent: true,
    })
    expect(configSource([envEntry], ctx)).toEqual({ source: null, envContent: true })
  })

  it("OPENCODE_CONFIG_CONTENT about another plugin — the file entry applies", () => {
    const file = `${GLOBAL_DIR}/opencode.json`
    const envEntry: ConfigEntry = { type: "document", info: { plugins: ["other-plugin"] } }
    expect(configSource([doc(file, [PKG]), envEntry], ctx).envContent).toBe(false)
  })

  it("type: directory entries are skipped", () => {
    const file = `${GLOBAL_DIR}/opencode.json`
    const entries: ConfigEntry[] = [{ type: "directory", path: PKG_DIR }, doc(file, ["other-plugin"])]
    expect(configSource(entries, ctx)).toEqual({ source: null, envContent: false })
    const withDoc: ConfigEntry[] = [{ type: "directory", path: PKG_DIR }, doc(file, [PKG])]
    expect(configSource(withDoc, ctx).source?.path).toBe(file)
  })
})

describe("samePath", () => {
  it("Windows drive paths are absolute and case-insensitive; POSIX paths stay exact", () => {
    expect(samePath("C:\\repo\\x", "file:///C:/repo/x")).toBe(true)
    expect(samePath("c:/repo/x", "C:/repo/x")).toBe(true)
    expect(samePath("C:/repo/x/../x", "C:/repo/x")).toBe(true)
    expect(samePath("C:/repo/x", "C:/repo/y")).toBe(false)
    expect(samePath("/repo/x", "/repo/X")).toBe(false)
  })
})

describe("settingsTarget", () => {
  it("project: a project entry exists — its file is written", () => {
    const project = `${DIR}/.opencode/opencode.jsonc`
    const entries = [doc(`${GLOBAL_DIR}/opencode.json`, [PKG]), doc(project, [PKG])]
    expect(settingsTarget("project", targetInput(entries))).toEqual({ file: project, editable: true })
  })

  it("project: no entry — an existing .opencode config, then the dir's own, else a new .opencode/opencode.jsonc", () => {
    const entries: ConfigEntry[] = []
    expect(settingsTarget("project", targetInput(entries, [`${DIR}/.opencode/opencode.jsonc`])).file).toBe(
      `${DIR}/.opencode/opencode.jsonc`,
    )
    expect(settingsTarget("project", targetInput(entries, [`${DIR}/.opencode/opencode.json`])).file).toBe(
      `${DIR}/.opencode/opencode.json`,
    )
    expect(settingsTarget("project", targetInput(entries, [`${DIR}/opencode.jsonc`])).file).toBe(
      `${DIR}/opencode.jsonc`,
    )
    expect(settingsTarget("project", targetInput(entries, [`${DIR}/opencode.json`])).file).toBe(`${DIR}/opencode.json`)
    expect(settingsTarget("project", targetInput(entries)).file).toBe(`${DIR}/.opencode/opencode.jsonc`)
  })

  it("project: with both existing, opencode.jsonc comes before opencode.json", () => {
    const existing = [`${DIR}/opencode.json`, `${DIR}/.opencode/opencode.json`]
    expect(settingsTarget("project", targetInput([], existing)).file).toBe(`${DIR}/.opencode/opencode.json`)
  })

  it("global: the last global file carrying the entry, even while a project one applies", () => {
    const global = `${GLOBAL_DIR}/opencode.json`
    const project = `${DIR}/opencode.json`
    const entries = [doc(global, [PKG]), doc(project, [PKG])]
    expect(settingsTarget("global", targetInput(entries))).toEqual({ file: global, editable: true })
  })

  it("global: no entry — defaultFile", () => {
    expect(settingsTarget("global", targetInput([], [])).file).toBe(`${GLOBAL_DIR}/opencode.jsonc`)
    expect(settingsTarget("global", targetInput([doc(`${DIR}/opencode.json`, [PKG])], [])).file).toBe(
      `${GLOBAL_DIR}/opencode.jsonc`,
    )
  })

  it("a source outside the editable scopes — the target is pinned to it, editable: false", () => {
    const system = "/etc/opencode/opencode.json"
    const entries = [doc(system, [PKG])]
    for (const scope of ["global", "project"] as const) {
      expect(settingsTarget(scope, targetInput(entries))).toEqual({ file: system, editable: false })
    }
  })

  it("a per-project overlay file (<globalDir>/project/<id>/) is shown but never editable", () => {
    const overlay = `${GLOBAL_DIR}/project/p-1/opencode.json`
    const entries = [doc(overlay, [PKG])]
    for (const scope of ["global", "project"] as const) {
      expect(settingsTarget(scope, targetInput(entries))).toEqual({ file: overlay, editable: false })
    }
  })

  it("an overlay under $OPENCODE_CONFIG_DIR is uneditable too", () => {
    const configDir = "/home/u/opencode-custom"
    const overlay = `${configDir}/project/p-1/opencode.json`
    expect(settingsTarget("global", targetInput([doc(overlay, [PKG])], [], configDir))).toEqual({
      file: overlay,
      editable: false,
    })
  })

  it("a source in $OPENCODE_CONFIG_DIR — editable: true, and the same target for the global scope", () => {
    const configDir = "/home/u/.config/opencode-extra"
    const file = `${configDir}/opencode.json`
    expect(settingsTarget("global", targetInput([doc(file, [PKG])], [], configDir))).toEqual({
      file,
      editable: true,
    })
  })

  it("a Windows project config exists under its native spelling — the page picks it instead of creating a new file", () => {
    const file = "C:\\work\\project\\.opencode\\opencode.jsonc"
    const input = {
      ...targetInput([], []),
      packageDir: "C:\\repo\\packages\\plugin",
      directory: "C:\\work\\project",
      // The gui-ps controller's `exists` is path-insensitive (`samePath`) — the host lists native `\` paths.
      exists: (candidate: string) => samePath(candidate, file),
    }
    const target = settingsTarget("project", input)
    expect(samePath(target.file, file)).toBe(true)
    expect(target.editable).toBe(true)
  })

  it("OPENCODE_CONFIG_CONTENT does not stop the entry file from being picked (the page itself blocks Save on envContent)", () => {
    const envEntry: ConfigEntry = { type: "document", info: { plugins: [PKG] } }
    expect(settingsTarget("global", targetInput([envEntry], []))).toEqual({
      file: `${GLOBAL_DIR}/opencode.jsonc`,
      editable: true,
    })
  })
})

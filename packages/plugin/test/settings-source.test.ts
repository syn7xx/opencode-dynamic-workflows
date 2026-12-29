/**
 * Where the plugin's options come from and which file the settings page writes (settings-source.ts): the last
 * `info.plugins` entry of our package wins across `GET /api/config` entries, `OPENCODE_CONFIG_CONTENT` overrides
 * every file entry, and the save target follows the page's scope rules («Глобально / Этот проект»).
 */
import { describe, expect, it } from "bun:test"

import { configSource, settingsTarget, type ConfigEntry } from "../src/ui/settings-source"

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
  it("записей про плагин нет — source: null", () => {
    const entries = [doc(`${GLOBAL_DIR}/opencode.json`, ["other-plugin", { package: "another", options: {} }])]
    expect(configSource(entries, ctx)).toEqual({ source: null, envContent: false })
    expect(configSource([], ctx)).toEqual({ source: null, envContent: false })
  })

  it("строковая запись — global с пустыми options", () => {
    const file = `${GLOBAL_DIR}/opencode.json`
    expect(configSource([doc(file, ["other", PKG])], ctx)).toEqual({
      source: { path: file, scope: "global", options: {} },
      envContent: false,
    })
  })

  it("объектная запись переносит options", () => {
    const file = `${GLOBAL_DIR}/opencode.jsonc`
    const options = { notify: true, limits: { maxUnits: 500 } }
    expect(configSource([doc(file, [{ package: PKG, options }])], ctx)).toEqual({
      source: { path: file, scope: "global", options },
      envContent: false,
    })
  })

  it("побеждает последняя запись: проектная перебивает глобальную", () => {
    const global = `${GLOBAL_DIR}/opencode.json`
    const project = `${DIR}/.opencode/opencode.jsonc`
    const entries = [
      doc(global, [{ package: PKG, options: { notify: true } }]),
      doc(project, [{ package: PKG, options: { notify: false } }]),
    ]
    expect(configSource(entries, ctx).source).toEqual({ path: project, scope: "project", options: { notify: false } })
  })

  it("файл внутри каталога сеанса или предков — project, иначе global", () => {
    const inDir = configSource([doc(`${DIR}/opencode.json`, [PKG])], ctx).source
    const inDotOpencode = configSource([doc(`${DIR}/.opencode/opencode.json`, [PKG])], ctx).source
    const inAncestor = configSource([doc("/work/opencode.json", [PKG])], ctx).source
    expect([inDir?.scope, inDotOpencode?.scope, inAncestor?.scope]).toEqual(["project", "project", "project"])
    expect(configSource([doc("/elsewhere/opencode.json", [PKG])], ctx).source?.scope).toBe("global")
  })

  it("локальная установка по пути: совпадение с packageDir после нормализации", () => {
    const file = `${GLOBAL_DIR}/opencode.json`
    const variants = [
      PKG_DIR, // абсолютный путь
      `file://${PKG_DIR}`, // file:// URL
      `${PKG_DIR}/`, // конечный слэш
      `${PKG_DIR}/nested/..`, // лишний ..
      `./plugin`, // относительно каталога файла записи
    ]
    for (const variant of variants) {
      const entries = [doc("/repo/packages/opencode.jsonc", [variant])]
      expect(configSource(entries, ctx).source?.path).toBe(entries[0]!.path)
    }
    expect(configSource([doc(file, ["/repo/other/plugin"])], ctx).source).toBeNull()
  })

  it("OPENCODE_CONFIG_CONTENT упоминает плагин — source: null и envContent, даже когда файловые записи есть", () => {
    const file = `${GLOBAL_DIR}/opencode.json`
    const envEntry: ConfigEntry = { type: "document", info: { plugins: [PKG] } }
    expect(configSource([doc(file, [{ package: PKG, options: { notify: true } }]), envEntry], ctx)).toEqual({
      source: null,
      envContent: true,
    })
    expect(configSource([envEntry], ctx)).toEqual({ source: null, envContent: true })
  })

  it("OPENCODE_CONFIG_CONTENT про другой плагин — файловая запись действует", () => {
    const file = `${GLOBAL_DIR}/opencode.json`
    const envEntry: ConfigEntry = { type: "document", info: { plugins: ["other-plugin"] } }
    expect(configSource([doc(file, [PKG]), envEntry], ctx).envContent).toBe(false)
  })

  it("записи type: directory пропускаются", () => {
    const file = `${GLOBAL_DIR}/opencode.json`
    const entries: ConfigEntry[] = [{ type: "directory", path: PKG_DIR }, doc(file, ["other-plugin"])]
    expect(configSource(entries, ctx)).toEqual({ source: null, envContent: false })
    const withDoc: ConfigEntry[] = [{ type: "directory", path: PKG_DIR }, doc(file, [PKG])]
    expect(configSource(withDoc, ctx).source?.path).toBe(file)
  })
})

describe("settingsTarget", () => {
  it("проект: запись проекта есть — пишем в её файл", () => {
    const project = `${DIR}/.opencode/opencode.jsonc`
    const entries = [doc(`${GLOBAL_DIR}/opencode.json`, [PKG]), doc(project, [PKG])]
    expect(settingsTarget("project", targetInput(entries))).toEqual({ file: project, editable: true })
  })

  it("проект: записи нет — существующий конфиг .opencode, затем каталога, иначе новый .opencode/opencode.jsonc", () => {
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

  it("проект: при обоих существующих берёт opencode.jsonc, затем opencode.json", () => {
    const existing = [`${DIR}/opencode.json`, `${DIR}/.opencode/opencode.json`]
    expect(settingsTarget("project", targetInput([], existing)).file).toBe(`${DIR}/.opencode/opencode.json`)
  })

  it("глобально: последний глобальный файл с записью, даже когда действует проектная", () => {
    const global = `${GLOBAL_DIR}/opencode.json`
    const project = `${DIR}/opencode.json`
    const entries = [doc(global, [PKG]), doc(project, [PKG])]
    expect(settingsTarget("global", targetInput(entries))).toEqual({ file: global, editable: true })
  })

  it("глобально: записи нет — defaultFile", () => {
    expect(settingsTarget("global", targetInput([], [])).file).toBe(`${GLOBAL_DIR}/opencode.jsonc`)
    expect(settingsTarget("global", targetInput([doc(`${DIR}/opencode.json`, [PKG])], [])).file).toBe(
      `${GLOBAL_DIR}/opencode.jsonc`,
    )
  })

  it("источник вне областей редактирования — target прижат к нему, editable: false", () => {
    const system = "/etc/opencode/opencode.json"
    const entries = [doc(system, [PKG])]
    for (const scope of ["global", "project"] as const) {
      expect(settingsTarget(scope, targetInput(entries))).toEqual({ file: system, editable: false })
    }
  })

  it("источник в $OPENCODE_CONFIG_DIR — editable: true и это же цель для глобальной области", () => {
    const configDir = "/home/u/.config/opencode-extra"
    const file = `${configDir}/opencode.json`
    expect(settingsTarget("global", targetInput([doc(file, [PKG])], [], configDir))).toEqual({
      file,
      editable: true,
    })
  })

  it("OPENCODE_CONFIG_CONTENT не мешает выбрать файл записи (Save блокирует сама страница по envContent)", () => {
    const envEntry: ConfigEntry = { type: "document", info: { plugins: [PKG] } }
    expect(settingsTarget("global", targetInput([envEntry], []))).toEqual({
      file: `${GLOBAL_DIR}/opencode.jsonc`,
      editable: true,
    })
  })
})

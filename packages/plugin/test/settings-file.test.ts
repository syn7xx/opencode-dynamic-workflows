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
  it("меняет скаляр в options, не трогая байты вокруг", () => {
    const before = `{ "plugins": [{ "package": "${PKG}", "options": { "notify": true } }] }`
    expect(applyOptionPatch(before, { notify: false })).toBe(before.replace("true", "false"))
  })

  it("тот же скаляр — текст без изменений", () => {
    const before = `{ "plugins": [{ "package": "${PKG}", "options": { "notify": true } }] }`
    expect(applyOptionPatch(before, { notify: true })).toBe(before)
  })

  it("меняет вложенный ключ и сохраняет комментарии и соседей дословно", () => {
    const after = applyOptionPatch(COMMENTED, { "limits.maxUnits": 200 })
    expect(parseOptions(after)).toMatchObject({ inline: "ask", notify: true, limits: { maxUnits: 200 } })
    expect(after).toContain("// user settings")
    expect(after).toContain("// the workflows plugin")
    expect(after).toContain('"theme": "dark"')
    expect(after).toContain('"other-plugin"')
  })

  it("создаёт недостающие промежуточные объекты (gateway.port, limits.maxUnitSteps)", () => {
    const before = `{ "plugins": [{ "package": "${PKG}", "options": {} }] }`
    const after = applyOptionPatch(before, { "gateway.port": 8080, "limits.maxUnitSteps": 100 })
    expect(parseOptions(after)).toEqual({ gateway: { port: 8080 }, limits: { maxUnitSteps: 100 } })
  })

  it("providerConcurrency.<id> — создаёт запись, соседние лимиты не трогает", () => {
    const after = applyOptionPatch(COMMENTED, { "providerConcurrency.github-copilot": 4 })
    expect(parseOptions(after)["providerConcurrency"]).toEqual({ "github-copilot": 4 })
    expect(parseOptions(after).limits).toEqual({ maxUnits: 500 })
  })

  it("providerConcurrency.<id> — добавляет к существующим", () => {
    const before = `{ "plugins": [{ "package": "${PKG}", "options": { "providerConcurrency": { "a": 2 } } }] }`
    const after = applyOptionPatch(before, { "providerConcurrency.b": 3 })
    expect(parseOptions(after)["providerConcurrency"]).toEqual({ a: 2, b: 3 })
  })

  it("providerConcurrency.<id с точкой> — пишется плоско, без вложенного объекта", () => {
    const before = `{ "plugins": [{ "package": "${PKG}", "options": { "providerConcurrency": { "a": 2 } } }] }`
    const after = applyOptionPatch(before, { "providerConcurrency.vllm.local": 3 })
    expect(parseOptions(after)["providerConcurrency"]).toEqual({ a: 2, "vllm.local": 3 })
  })

  it("providerConcurrency.<id с точкой> — плоско и при создании записи", () => {
    const after = applyOptionPatch(`{ "theme": "dark" }`, { "providerConcurrency.vllm.local": 3 })
    expect(parseOptions(after)["providerConcurrency"]).toEqual({ "vllm.local": 3 })
  })

  it("дубль записи — патч правит последнюю (действует последняя, как configSource)", () => {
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

  it("null удаляет ключ", () => {
    const after = applyOptionPatch(COMMENTED, { "gateway.port": null })
    expect(parseOptions(after).gateway).toEqual({})
    expect(after).toContain('"inline": "ask"')
  })

  it("null для отсутствующего ключа — текст без изменений", () => {
    const before = `{ "plugins": [{ "package": "${PKG}", "options": { "notify": true } }] }`
    expect(applyOptionPatch(before, { "gateway.port": null })).toBe(before)
  })

  it("массив (gateway.allowedOrigins) записывается целиком", () => {
    const after = applyOptionPatch(COMMENTED, { "gateway.allowedOrigins": ["https://example.com"] })
    expect(parseOptions(after).gateway).toMatchObject({ allowedOrigins: ["https://example.com"] })
    expect(parseOptions(after).gateway).toMatchObject({ port: 4320 })
  })

  it("строковая запись становится { package, options } на своём месте", () => {
    const before = `{\n  "plugins": [\n    "other",\n    "${PKG}",\n  ],\n}`
    const after = applyOptionPatch(before, { inline: "allow" })
    const root = parse(after, [], { allowTrailingComma: true }) as { plugins: unknown[] }
    expect(root.plugins[0]).toBe("other")
    expect(root.plugins[1]).toEqual({ package: PKG, options: { inline: "allow" } })
  })

  it("записи нет — дописывается в конец plugins", () => {
    const before = `{\n  "plugins": [\n    "first",\n  ],\n}`
    const after = applyOptionPatch(before, { inline: "allow" })
    const root = parse(after, [], { allowTrailingComma: true }) as { plugins: unknown[] }
    expect(root.plugins).toEqual(["first", { package: PKG, options: { inline: "allow" } }])
  })

  it("массива plugins нет — создаётся с нашей записью", () => {
    const before = `{\n  "theme": "dark",\n}`
    const after = applyOptionPatch(before, { inline: "allow" })
    expect(parse(after, [], { allowTrailingComma: true })).toEqual({
      theme: "dark",
      plugins: [{ package: PKG, options: { inline: "allow" } }],
    })
  })

  it("пустой файл — создаётся объект с массивом plugins", () => {
    const after = applyOptionPatch("", { inline: "allow" })
    expect(parse(after, [], { allowTrailingComma: true })).toEqual({
      plugins: [{ package: PKG, options: { inline: "allow" } }],
    })
  })

  it("файл только из комментариев — как пустой; комментарий плюс битый текст — по-прежнему отказ", () => {
    const after = applyOptionPatch("// only comments\n// more\n", { inline: "allow" })
    expect(parse(after, [], { allowTrailingComma: true })).toEqual({
      plugins: [{ package: PKG, options: { inline: "allow" } }],
    })
    const broken = "/* block */ { broken"
    expect(applyOptionPatch(broken, { inline: "allow" })).toBe(broken)
  })

  it("trailing comma допустим", () => {
    const before = `{\n  "plugins": [\n    { "package": "${PKG}", "options": { "notify": true }, },\n  ],\n}`
    const after = applyOptionPatch(before, { notify: false })
    expect(parseOptions(after).notify).toBe(false)
  })

  it("запись без options — options создаётся", () => {
    const before = `{ "plugins": [{ "package": "${PKG}" }] }`
    const after = applyOptionPatch(before, { inline: "deny" })
    expect(parseOptions(after)).toEqual({ inline: "deny" })
  })

  it("файл не объект — отказ, текст не меняется", () => {
    expect(applyOptionPatch("[]", { inline: "allow" })).toBe("[]")
    expect(applyOptionPatch('"x"', { inline: "allow" })).toBe('"x"')
  })

  it("битый JSONC — отказ, текст не меняется", () => {
    const broken = `{ "plugins": [ { "package": "${PKG}", "options":`
    expect(applyOptionPatch(broken, { inline: "allow" })).toBe(broken)
  })

  it("plugins не массив — отказ, текст не меняется", () => {
    const before = `{ "plugins": "x" }`
    expect(applyOptionPatch(before, { inline: "allow" })).toBe(before)
  })

  it("неизвестный ключ — отказ, текст не меняется", () => {
    expect(applyOptionPatch(COMMENTED, { nope: 1 })).toBe(COMMENTED)
    expect(applyOptionPatch(COMMENTED, { "limits.nope": 1 })).toBe(COMMENTED)
    expect(applyOptionPatch(COMMENTED, { providerConcurrency: {} as never })).toBe(COMMENTED)
  })

  it("неверный тип значения — отказ, текст не меняется", () => {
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

  it("невалидный bind — отказ; loopback/lan/tailscale/IPv4/IPv6 допустимы", () => {
    expect(applyOptionPatch(COMMENTED, { "gateway.bind": "localhost" })).toBe(COMMENTED)
    expect(applyOptionPatch(COMMENTED, { "gateway.bind": "lan.example.com" })).toBe(COMMENTED)
    for (const bind of ["loopback", "lan", "tailscale", "0.0.0.0", "192.168.1.10", "::1"]) {
      const after = applyOptionPatch(COMMENTED, { "gateway.bind": bind })
      expect(parseOptions(after).gateway).toMatchObject({ bind })
    }
  })

  it("gateway.port = 0 допустим (выбор порта ОС)", () => {
    const after = applyOptionPatch(COMMENTED, { "gateway.port": 0 })
    expect(parseOptions(after).gateway).toMatchObject({ port: 0 })
  })

  it("патч атомарен: один валидный ключ + один невалидный — текст не меняется", () => {
    expect(applyOptionPatch(COMMENTED, { inline: "allow", "gateway.port": 99_999 })).toBe(COMMENTED)
  })

  it("запись под скалярный родитель — отказ, весь патч не применяется", () => {
    const before = `{ "plugins": [{ "package": "${PKG}", "options": { "gateway": "oops" } }] }`
    expect(applyOptionPatch(before, { inline: "allow", "gateway.port": 8080 })).toBe(before)
  })
})

describe("removeOptionEntry", () => {
  it("удаляет объектную запись плагина, остальное дословно", () => {
    const after = removeOptionEntry(COMMENTED)
    const root = parse(after, [], { allowTrailingComma: true }) as { plugins: unknown[] }
    expect(root.plugins).toEqual(["other-plugin"])
    expect(after).toContain("// user settings")
    expect(after).toContain('"theme": "dark"')
  })

  it("удаляет строковую запись плагина", () => {
    const before = `{\n  "plugins": [\n    "other",\n    "${PKG}",\n  ],\n}`
    const after = removeOptionEntry(before)
    expect((parse(after, [], { allowTrailingComma: true }) as { plugins: unknown[] }).plugins).toEqual(["other"])
  })

  it("записи нет — текст без изменений", () => {
    const before = `{\n  "plugins": ["other"],\n}`
    expect(removeOptionEntry(before)).toBe(before)
    expect(removeOptionEntry("{}")).toBe("{}")
  })

  it("файл не объект или битый — текст без изменений", () => {
    expect(removeOptionEntry("[]")).toBe("[]")
    expect(removeOptionEntry("{ plugins: ")).toBe("{ plugins: ")
  })

  it("plugins не массив — текст без изменений", () => {
    expect(removeOptionEntry('{ "plugins": 5 }')).toBe('{ "plugins": 5 }')
  })

  it("компактный массив (без whitespace) — fallback даёт парсящийся текст без нашей записи", () => {
    const before = `{"theme":"dark","plugins":["other",{"package":"${PKG}","options":{"a":1}}],"keep":true}`
    const after = removeOptionEntry(before)
    const root = parse(after, [], { allowTrailingComma: true }) as { plugins: unknown[]; theme: string; keep: boolean }
    expect(root.plugins).toEqual(["other"])
    expect(root.theme).toBe("dark")
    expect(root.keep).toBe(true)
  })
})

describe("assertConfigTarget", () => {
  let temp: string
  const makeTemp = (): string => mkdtempSync(path.join(os.tmpdir(), "wf-settings-"))

  afterEach(() => {
    if (temp) rmSync(temp, { recursive: true })
  })

  it("разрешает opencode.json(c) в глобальном каталоге", () => {
    temp = makeTemp()
    withEnv({ XDG_CONFIG_HOME: temp, OPENCODE_CONFIG_DIR: undefined }, () => {
      const dir = path.join(temp, "opencode")
      mkdirSync(dir)
      assertConfigTarget(path.join(dir, "opencode.json"), { location: temp })
      assertConfigTarget(path.join(dir, "opencode.jsonc"), { location: temp })
      expect(() => assertConfigTarget(path.join(dir, "settings.json"), { location: temp })).toThrow(SettingsFileError)
    })
  })

  it("разрешает файл в $OPENCODE_CONFIG_DIR и отвергает соседний", () => {
    temp = makeTemp()
    withEnv({ XDG_CONFIG_HOME: temp, OPENCODE_CONFIG_DIR: path.join(temp, "custom") }, () => {
      assertConfigTarget(path.join(temp, "custom", "opencode.json"), { location: temp })
      expect(() => assertConfigTarget(path.join(temp, "elsewhere", "opencode.json"), { location: temp })).toThrow(
        SettingsFileError,
      )
    })
  })

  it("разрешает цепочку каталогов проекта: прямые файлы и .opencode у сеанса и предков", () => {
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

  it("симлинки разрешаются до сравнения", () => {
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

  it("путь вне разрешённых областей — SettingsFileError с кодом forbidden и именем файла", () => {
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

  it("нормализует относительные пути и `..` до сравнения", () => {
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

  it("патчит файл на месте: комментарий сохраняется, права не меняются", () => {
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

  it("запись через симлинк обновляет целевой файл, симлинк остаётся симлинком", () => {
    temp = makeTemp()
    const target = path.join(temp, "real.json")
    writeFileSync(target, `{\n  "plugins": [{ "package": "${PKG}", "options": {} }]\n}`)
    const link = path.join(temp, "link.json")
    symlinkSync(target, link)
    saveOptions(link, { patch: { notify: false } })
    expect(parseOptions(readFileSync(target, "utf8")).notify).toBe(false)
    expect(lstatSync(link).isSymbolicLink()).toBe(true)
  })

  it("создаёт недостающий каталог .opencode и новый файл", () => {
    temp = makeTemp()
    const file = path.join(temp, ".opencode", "opencode.jsonc")
    saveOptions(file, { patch: { "gateway.port": 0 } })
    const after = readFileSync(file, "utf8")
    expect(after.endsWith("\n")).toBe(true)
    expect(parseOptions(after).gateway).toEqual({ port: 0 })
  })

  it("removeEntry удаляет запись из файла", () => {
    temp = makeTemp()
    const file = path.join(temp, "opencode.json")
    writeFileSync(file, `{\n  "plugins": ["other", { "package": "${PKG}", "options": { "notify": true } }],\n}\n`)
    saveOptions(file, { removeEntry: true })
    const after = readFileSync(file, "utf8")
    expect((parse(after, [], { allowTrailingComma: true }) as { plugins: unknown[] }).plugins).toEqual(["other"])
  })

  it("path-запись (локальная установка) — патч правит её, а не дописывает запись по имени", () => {
    temp = makeTemp()
    const file = path.join(temp, "opencode.json")
    // `JSON.stringify` escapes the Windows separators of `os.tmpdir()` — raw backslashes are not valid JSONC.
    writeFileSync(file, `{\n  "plugins": [{ "package": ${JSON.stringify(temp)}, "options": { "notify": true } }]\n}\n`)
    saveOptions(file, { patch: { inline: "allow" } }, temp)
    const after = readFileSync(file, "utf8")
    const root = parse(after, [], { allowTrailingComma: true }) as { plugins: unknown[] }
    expect(root.plugins).toEqual([{ package: temp, options: { notify: true, inline: "allow" } }])
  })

  it("path-запись — removeEntry удаляет её", () => {
    temp = makeTemp()
    const file = path.join(temp, "opencode.json")
    writeFileSync(
      file,
      `{\n  "plugins": ["other", { "package": ${JSON.stringify(temp)}, "options": { "notify": true } }]\n}\n`,
    )
    const after = saveOptions(file, { removeEntry: true }, temp)
    expect((parse(after, [], { allowTrailingComma: true }) as { plugins: unknown[] }).plugins).toEqual(["other"])
  })

  it("невалидный патч — SettingsFileError(invalid_args), файл не изменён", () => {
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

  it("битый файл — SettingsFileError(invalid_state)", () => {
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

  it("файл-каталог на пути чтения (EISDIR) — SettingsFileError(invalid_state)", () => {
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
    "нечитаемый файл (EACCES) — SettingsFileError(invalid_state), файл не перезаписан",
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

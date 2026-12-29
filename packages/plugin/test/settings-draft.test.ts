/**
 * The settings page's draft model (settings-draft.ts): the active entry's options under flat dotted keys —
 * edits, per-key validation, the save patch, key transfer into a file without our entry, the restart flag.
 */
import { describe, expect, it } from "bun:test"

import { SettingsDraft, type OptionValue } from "../src/ui/settings-draft"

/** An object-form entry's options, as a real config file would hold them. */
const PKG_ENTRY = {
  inline: "allow",
  notify: false,
  maxConcurrentUnits: 2,
  limits: { maxUnits: 500 },
  gateway: { enabled: false, port: 5000, allowedOrigins: ["http://a.example"] },
  providerConcurrency: { "github-copilot": 4 },
}

/** The same options under the model's flat dotted keys. */
const SAVED_FLAT: Record<string, OptionValue> = {
  inline: "allow",
  notify: false,
  maxConcurrentUnits: 2,
  "limits.maxUnits": 500,
  "gateway.enabled": false,
  "gateway.port": 5000,
  "gateway.allowedOrigins": ["http://a.example"],
  "providerConcurrency.github-copilot": 4,
}

describe("saved и draft", () => {
  it("вложенные options разворачиваются в плоские ключи, draft — копия", () => {
    const draft = new SettingsDraft(PKG_ENTRY)
    expect(draft.saved).toEqual(SAVED_FLAT)
    expect(draft.draft).toEqual(SAVED_FLAT)
    expect(draft.dirty()).toBe(false)
    expect(draft.isValid()).toBe(true)
  })

  it("строковая запись (options нет) — пустые saved и draft", () => {
    const draft = new SettingsDraft({})
    expect(draft.saved).toEqual({})
    expect(draft.draft).toEqual({})
    expect(draft.patch()).toEqual({})
  })

  it("мусор в файле попадает в draft и делает модель невалидной до исправления", () => {
    const draft = new SettingsDraft({ maxConcurrentUnits: "many" })
    expect(draft.isValid()).toBe(false)
    draft.set("maxConcurrentUnits", 3)
    expect(draft.isValid()).toBe(true)
  })
})

describe("set / reset / discard", () => {
  it("set меняет draft, но не saved", () => {
    const draft = new SettingsDraft(PKG_ENTRY)
    draft.set("maxConcurrentUnits", 7)
    expect(draft.draft.maxConcurrentUnits).toBe(7)
    expect(draft.saved.maxConcurrentUnits).toBe(2)
  })

  it("reset ключа из файла удаляет его из draft, patch даёт null", () => {
    const draft = new SettingsDraft(PKG_ENTRY)
    draft.reset("gateway.port")
    expect(draft.draft["gateway.port"]).toBeUndefined()
    expect(draft.patch()["gateway.port"]).toBeNull()
    expect(draft.dirty()).toBe(true)
  })

  it("reset ключа, которого в файле нет, — без изменений", () => {
    const draft = new SettingsDraft(PKG_ENTRY)
    draft.reset("limits.maxItemsPerCall")
    expect(draft.patch()).toEqual({})
    expect(draft.dirty()).toBe(false)
  })

  it("reset добавленного черновиком ключа убирает его из патча", () => {
    const draft = new SettingsDraft({})
    draft.set("providerConcurrency.gpt", 2)
    expect(draft.dirty()).toBe(true)
    draft.reset("providerConcurrency.gpt")
    expect(draft.patch()).toEqual({})
    expect(draft.dirty()).toBe(false)
  })

  it("discard возвращает saved", () => {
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
  it("изменённые ключи со значениями, нетронутые не попадают", () => {
    const draft = new SettingsDraft(PKG_ENTRY)
    draft.set("notify", true)
    draft.set("limits.maxUnits", 50)
    expect(draft.patch()).toEqual({ notify: true, "limits.maxUnits": 50 })
  })

  it("массив сравнивается по содержимому: тот же список — не изменение", () => {
    const draft = new SettingsDraft(PKG_ENTRY)
    draft.set("gateway.allowedOrigins", ["http://a.example"])
    expect(draft.patch()).toEqual({})
    draft.set("gateway.allowedOrigins", ["http://a.example", "http://b.example"])
    expect(draft.patch()).toEqual({ "gateway.allowedOrigins": ["http://a.example", "http://b.example"] })
  })

  it("правки, добавление и удаление в одном патче", () => {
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
    ["gateway.port", 0],
    ["gateway.port", 65_535],
    ["gateway.auth", "none"],
    ["gateway.web", false],
    ["gateway.allowedOrigins", []],
    ["gateway.allowedOrigins", ["https://x.test:8443"]],
    ["providerConcurrency.github-copilot", 1],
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
  ]

  it("валидные значения всех правил проходят", () => {
    for (const [key, value] of valid) {
      const draft = new SettingsDraft({})
      draft.set(key, value)
      expect(draft.isValid()).toBe(true)
    }
  })

  it("невалидные значения и неизвестные ключи блокируют", () => {
    for (const [key, value] of invalid) {
      const draft = new SettingsDraft({})
      draft.set(key, value)
      expect(draft.isValid()).toBe(false)
    }
  })
})

describe("restartNeeded", () => {
  it("правка engine-опции — false, правка gateway.* — true", () => {
    const draft = new SettingsDraft(PKG_ENTRY)
    draft.set("maxConcurrentUnits", 3)
    expect(draft.restartNeeded()).toBe(false)
    draft.set("gateway.port", 5050)
    expect(draft.restartNeeded()).toBe(true)
    draft.discard()
    expect(draft.restartNeeded()).toBe(false)
  })

  it("удаление gateway-ключа тоже требует рестарта", () => {
    const draft = new SettingsDraft(PKG_ENTRY)
    draft.reset("gateway.enabled")
    expect(draft.restartNeeded()).toBe(true)
  })

  it("перенос без правок: gateway-ключи действующей записи — true при targetHasEntry: false", () => {
    const draft = new SettingsDraft(PKG_ENTRY)
    expect(draft.patch()).toEqual({})
    expect(draft.restartNeeded()).toBe(false)
    expect(draft.restartNeeded(false)).toBe(true)
  })
})

describe("patchFor", () => {
  it("файл уже с записью: patchFor(true) = patch()", () => {
    const draft = new SettingsDraft(PKG_ENTRY)
    draft.set("notify", true)
    expect(draft.patchFor(true)).toEqual(draft.patch())
    expect(draft.patchFor(true)).toEqual({ notify: true })
  })

  it("файла с записью нет: перенос — все ключи saved плюс правки, reset-ключи не попадают", () => {
    const draft = new SettingsDraft(PKG_ENTRY)
    draft.set("notify", true)
    draft.reset("gateway.port")
    expect(draft.patchFor(false)).toEqual({
      inline: "allow",
      notify: true,
      maxConcurrentUnits: 2,
      "limits.maxUnits": 500,
      "gateway.enabled": false,
      "gateway.allowedOrigins": ["http://a.example"],
      "providerConcurrency.github-copilot": 4,
    })
  })

  it("перенос при пустой записи — только правки", () => {
    const draft = new SettingsDraft({})
    draft.set("gateway.port", 6000)
    expect(draft.patchFor(false)).toEqual({ "gateway.port": 6000 })
  })

  it("dirty(false) считает перенос изменением, dirty() — только правки", () => {
    const draft = new SettingsDraft(PKG_ENTRY)
    expect(draft.dirty()).toBe(false)
    expect(draft.dirty(false)).toBe(true)
    expect(draft.dirty(true)).toBe(false)
  })
})

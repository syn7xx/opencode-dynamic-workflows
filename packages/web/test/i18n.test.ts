import { afterEach, describe, expect, test } from "bun:test"

import en from "../src/i18n/en"
import { catalogs, detectLocale, LOCALE_KEY, locale, plural, setLocale, t } from "../src/i18n/i18n"
import ru from "../src/i18n/ru"

// The locale signal is module state shared across test files in one `bun test` run: leave it at `en`,
// or later files (api.test.ts asserts English copy) see whatever language the last test picked.
afterEach(() => setLocale("en"))

/** `Pick<Storage, …>` stand-in, like the Gateway browser tests' storage. */
function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  }
}

describe("detectLocale", () => {
  test("language tags: ru-RU/ru → ru, en-US → en, unknown → en", () => {
    expect(detectLocale({ language: "ru-RU" })).toBe("ru")
    expect(detectLocale({ language: "ru" })).toBe("ru")
    expect(detectLocale({ language: "en-US" })).toBe("en")
    expect(detectLocale({ language: "en" })).toBe("en")
    expect(detectLocale({ language: "pt-BR" })).toBe("en")
    expect(detectLocale({ language: "de-DE" })).toBe("en")
    expect(detectLocale({})).toBe("en")
  })

  test("priority: ?lang= in the URL > localStorage > navigator.language", () => {
    expect(detectLocale({ search: "?lang=ru", storage: fakeStorage({ [LOCALE_KEY]: "en" }), language: "en-US" })).toBe(
      "ru",
    )
    expect(detectLocale({ search: "?lang=en", storage: fakeStorage({ [LOCALE_KEY]: "ru" }), language: "ru-RU" })).toBe(
      "en",
    )
    expect(detectLocale({ storage: fakeStorage({ [LOCALE_KEY]: "ru" }), language: "en-US" })).toBe("ru")
    expect(detectLocale({ storage: fakeStorage({ [LOCALE_KEY]: "en" }), language: "ru-RU" })).toBe("en")
    expect(detectLocale({ language: "ru-RU" })).toBe("ru")
    expect(detectLocale({ search: "?lang=ru-RU", language: "en-US" })).toBe("ru")
    // A value without a catalog falls through to the next source.
    expect(detectLocale({ search: "?lang=pt", language: "ru-RU" })).toBe("ru")
  })

  test("a hostile localStorage is skipped, not thrown from", () => {
    const blocked = {
      getItem: () => {
        throw new Error("private mode")
      },
      setItem: () => {},
      removeItem: () => {},
    }
    expect(detectLocale({ language: "ru-RU", storage: blocked })).toBe("ru")
    expect(detectLocale({ storage: blocked })).toBe("en")
  })
})

describe("t", () => {
  test("resolves the active locale, falls back en, then the key itself", () => {
    setLocale("en")
    expect(t("app.title")).toBe("Workflows")
    setLocale("ru")
    expect(t("app.title")).toBe("Воркфлоу")
    expect(t("no.such.key")).toBe("no.such.key")
  })

  test("a key missing from ru comes from en; template args are substituted", () => {
    setLocale("ru")
    const saved = catalogs.ru["error.expectedType"]
    delete catalogs.ru["error.expectedType"]
    try {
      expect(t("error.expectedType", { expected: "string", actual: "number" })).toBe("expected string, got number")
    } finally {
      catalogs.ru["error.expectedType"] = saved!
    }
    expect(t("error.expectedType", { expected: "string", actual: "number" })).toBe("ожидалось string, получено number")
    expect(t("error.expectedType", { expected: "string" })).toContain("{{actual}}")
  })
})

describe("plural", () => {
  test("ru categories one/few/many/other through Intl.PluralRules", () => {
    setLocale("ru")
    expect(plural("count.units", 1)).toBe("1 юнит")
    expect(plural("count.units", 2)).toBe("2 юнита")
    expect(plural("count.units", 5)).toBe("5 юнитов")
    expect(plural("count.units", 11)).toBe("11 юнитов")
    expect(plural("count.units", 21)).toBe("21 юнит")
    expect(plural("ix.bytes", 2)).toBe("2 байта")
  })

  test("en categories one/other", () => {
    setLocale("en")
    expect(plural("count.units", 1)).toBe("1 Unit")
    expect(plural("count.units", 2)).toBe("2 Units")
    expect(plural("count.units", 5)).toBe("5 Units")
    expect(plural("count.cleanupPending", 1)).toBe("1 Unit session marked for cleanup (the TUI deletes them).")
    expect(plural("count.cleanupPending", 3)).toBe("3 Unit sessions marked for cleanup (the TUI deletes them).")
    expect(plural("ix.bytes", 1)).toBe("1 byte")
    expect(plural("ix.bytes", 5)).toBe("5 bytes")
  })

  test("the bare key is the last fallback stage", () => {
    setLocale("ru")
    expect(plural("app.title", 5)).toBe("Воркфлоу")
    expect(plural("app.title", 1)).toBe("Воркфлоу")
    expect(plural("no.such.key", 3)).toBe("no.such.key")
  })
})

describe("status keys", () => {
  test("statuses are localized for badges and sentences (statusLabel's catalog side)", () => {
    setLocale("en")
    expect(t("status.running")).toBe("running")
    setLocale("ru")
    expect(t("status.succeeded")).toBe("выполнен")
    expect(t("status.interrupted")).toBe("прерван")
    expect(t("run.noResultStatus", { status: t("status.interrupted") })).toBe(" (запуск прерван).")
  })
})

describe("locale signal", () => {
  test("setLocale switches the signal and persists to storage", () => {
    const storage = fakeStorage()
    setLocale("en", storage)
    expect(locale()).toBe("en")
    expect(t("app.title")).toBe("Workflows")
    setLocale("ru", storage)
    expect(locale()).toBe("ru")
    expect(t("app.title")).toBe("Воркфлоу")
    expect(storage.getItem(LOCALE_KEY)).toBe("ru")
  })

  test("setLocale drops ?lang= from the URL, keeping the other parameters and the hash", () => {
    const globals = globalThis as unknown as Record<string, unknown>
    const replaced: string[] = []
    const open = (search: string) =>
      Object.assign(globals, {
        location: { search, pathname: "/runs", hash: "#activity" },
        history: { replaceState: (...args: unknown[]) => void replaced.push(args[2] as string) },
      })
    try {
      open("?lang=ru&filter=failed")
      setLocale("en", fakeStorage())
      expect(replaced).toEqual(["/runs?filter=failed#activity"])
      open("?lang=ru")
      setLocale("en", fakeStorage())
      expect(replaced[1]).toBe("/runs#activity")
      // Without `lang` the URL is left alone.
      open("")
      setLocale("ru", fakeStorage())
      expect(replaced).toHaveLength(2)
    } finally {
      delete globals.location
      delete globals.history
    }
  })
})

describe("key parity", () => {
  // English keeps a bare key where its counter does not inflect (`"count.waiting": "{{count}} waiting"`); Russian
  // covers that same key with plural categories (`count.waiting.one|few|many|other`). So an en key counts as covered
  // when ru has it, or has one of its plural forms.
  const CATEGORIES = ["one", "few", "many", "other"]
  const covered = (key: string): boolean => key in ru || CATEGORIES.some((category) => `${key}.${category}` in ru)

  test("every en key resolves in ru (directly or through its plural forms)", () => {
    expect(Object.keys(en).filter((key) => !covered(key))).toEqual([])
  })

  test("ru carries no key that en lacks, apart from plural categories", () => {
    // A misspelled key type-checks (both catalogs are flat Record<string, string>) and only misbehaves at runtime as
    // a silent English fallback. The legitimate extras are `key.one|few|many|other` for a key en also has — as a
    // bare key or as one of its own plural forms.
    const extras = Object.keys(ru).filter((key) => {
      if (key in en) return false
      const base = /^(.*)\.(one|few|many|other)$/.exec(key)?.[1]
      return !(base && (base in en || `${base}.other` in en || `${base}.one` in en))
    })
    expect(extras).toEqual([])
  })
})

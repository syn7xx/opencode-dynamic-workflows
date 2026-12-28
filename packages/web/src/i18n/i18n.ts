/**
 * Client-side i18n for the web UI (the Gateway serves the app as static files and sends no language hints, so the
 * locale is detected in the browser). Same convention as the gui-ps panel: flat catalogs, `{{name}}` placeholders,
 * plural forms as `key.<Intl.PluralRules category>` with the bare `key` as the last fallback, English as the
 * per-key fallback of every other locale.
 */
import { createSignal } from "solid-js"

import en from "./en"
import ru from "./ru"

export type Locale = "en" | "ru"
type Catalog = Record<string, string>

/** Every locale with a catalog; anything else falls back to `en` (and then to the key itself). */
export const catalogs: Record<Locale, Catalog> = { en, ru }

/** localStorage key for the user's chosen locale (set by `setLocale`, read by `detectLocale`). */
export const LOCALE_KEY = "opencode-dynamic-workflows.locale"

/** The locale sources, injectable so tests can pin each one. `search` is the URL query string (`?lang=…`). */
export interface LocaleSources {
  search?: string
  language?: string
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem"> | undefined
}

function liveSources(): LocaleSources {
  let storage: LocaleSources["storage"]
  try {
    storage = globalThis.localStorage
  } catch {
    // Private mode: accessing localStorage itself can throw; skip the source.
  }
  return {
    search: typeof location !== "undefined" ? location.search : undefined,
    language: typeof navigator !== "undefined" ? navigator.language : undefined,
    storage,
  }
}

/** `ru-RU`/`ru` → `ru`, `en-US` → `en`; a tag without a catalog yields `undefined` (fall through). */
function normalize(tag: string | null | undefined): Locale | undefined {
  const base = tag?.toLowerCase().split(/[-_]/)[0]
  return base === "ru" ? "ru" : base === "en" ? "en" : undefined
}

/** The interface locale: `?lang=` in the URL, then the stored choice, then the browser language, else `en`. */
export function detectLocale(sources?: LocaleSources): Locale {
  const live = sources ?? liveSources()
  let stored: string | null | undefined
  try {
    stored = live.storage?.getItem(LOCALE_KEY)
  } catch {
    // Private mode: skip the stored choice.
  }
  for (const tag of [new URLSearchParams(live.search ?? "").get("lang"), stored, live.language]) {
    const locale = normalize(tag)
    if (locale) return locale
  }
  return "en"
}

const [localeSignal, setLocaleSignal] = createSignal<Locale>(detectLocale())

/** The active locale, as a Solid signal so components re-render when the language switches on the fly. */
export const locale = localeSignal

/** `?lang=` is a one-time link override: once the user picks a language here, drop it so the stored choice survives a reload. */
function dropUrlLang(): void {
  try {
    if (typeof location === "undefined") return
    const params = new URLSearchParams(location.search)
    if (!params.has("lang")) return
    params.delete("lang")
    const search = params.toString()
    history.replaceState(null, "", location.pathname + (search ? `?${search}` : "") + location.hash)
  } catch {
    // History a sandboxed frame cannot rewrite: the link keeps its override until opened without `lang`.
  }
}

/** Switch the language on the fly and remember the choice (in-memory only when storage is unavailable). */
export function setLocale(next: Locale, storage: LocaleSources["storage"] = liveSources().storage): void {
  setLocaleSignal(next)
  try {
    storage?.setItem(LOCALE_KEY, next)
  } catch {
    // Private mode: keep the choice in memory for this tab.
  }
  dropUrlLang()
}

/** Current locale's catalog, then the English one. */
function lookup(key: string): string | undefined {
  return catalogs[locale()][key] ?? catalogs.en[key]
}

/** The message for `key` in the interface language, else English, else the key itself. `{{name}}` takes `args`. */
export function t(key: string, args?: Record<string, string | number>): string {
  return interpolate(lookup(key) ?? key, args)
}

/** `Intl.PluralRules` per locale, created on first use: plural() runs on hot paths (the library table poll). */
const pluralRules = new Map<Locale, Intl.PluralRules>()

/** The plural-aware form: `key.<category>` for `count`, then `key.other`, then the bare `key`. */
export function plural(key: string, count: number, args?: Record<string, string | number>): string {
  const current = locale()
  let rules = pluralRules.get(current)
  if (!rules) pluralRules.set(current, (rules = new Intl.PluralRules(current)))
  const category = rules.select(count)
  const raw = lookup(`${key}.${category}`) ?? lookup(`${key}.other`) ?? lookup(key) ?? key
  return interpolate(raw, { ...args, count })
}

function interpolate(text: string, args?: Record<string, string | number>): string {
  return text.replace(/\{\{(\w+)\}\}/g, (placeholder) => {
    const value = args?.[placeholder.slice(2, -2)]
    return value === undefined ? placeholder : String(value)
  })
}

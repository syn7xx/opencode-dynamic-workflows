/**
 * Copy for the Psychoscript GUI plugin. The host's `I18n` service reads flat `locales/<lang>.json` catalogs
 * (generated from the same `src/gui/i18n/*.ts` sources the old bundle used, by `script/build-gui-ps.ts`) and picks
 * the interface language, falling back to English. `t`/`plural` are thin wrappers so component code reads the same.
 */
import type { PluginContext } from "./types"

/** A message in the interface language, else English, else the key itself. `{{name}}` placeholders take `args`. */
export function t(ctx: PluginContext, key: string, args?: Record<string, string | number>): string {
  return ctx.GetService("I18n").T(key, args)
}

/** The plural-aware form: `key.<category>` for `count` (else `key.other`, else `key`). */
export function plural(ctx: PluginContext, key: string, count: number, args?: Record<string, string | number>): string {
  return ctx.GetService("I18n").T(key, { ...args, count })
}

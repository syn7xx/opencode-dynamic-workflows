import { expect, test } from "bun:test"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import path from "node:path"

/**
 * The Psychoscript GUI plugin folder (`gui/`) is what OpenCode Desktop loads through `package.json`'s
 * `./gui-experimental` export (pointed at `gui/plugin.toml`). This checks the built artifact the way the host
 * reads it, without a running desktop app: the manifest points at an existing `init.js`, that bundle is a
 * CommonJS module the host evaluates (no ESM `export`, the `plugin` host module kept external), and every locale
 * catalog is a flat JSON object with an English fallback.
 *
 * The folder is built by `script/build-gui-ps.ts`; when it is absent (a checkout that has not built), the test is
 * skipped so `bun test` needs no build step.
 */
const guiDir = path.resolve(import.meta.dir, "..", "..", "gui")
const manifestPath = path.join(guiDir, "plugin.toml")
const initPath = path.join(guiDir, "init.js")

test.skipIf(!existsSync(initPath))("the built GUI plugin folder is a valid plugin.toml + init.js", () => {
  // 1. The manifest names a window entry that exists and a contract the host understands.
  const manifest = readFileSync(manifestPath, "utf8")
  expect(manifest).toMatch(/^\s*id\s*=\s*"workflows"/m)
  expect(manifest).toMatch(/^\s*contract\s*=\s*"1\.\d+"/m)
  const entry = /^\s*entry\s*=\s*"([^"]+)"/m.exec(manifest)?.[1]
  expect(entry).toBe("init.js")
  expect(existsSync(path.join(guiDir, entry!))).toBe(true)

  // 2. The bundle is CommonJS the host evaluates: it assigns `module.exports` and keeps the host module external.
  const code = readFileSync(initPath, "utf8")
  expect(code).toMatch(/module\.exports\s*=/)
  expect(code).not.toMatch(/^\s*export\s/m)
  // The host provides `@opencode/plugin`; a bundled copy would not share the app's instance.
  expect(code).toMatch(/require\(["']@opencode\/plugin["']\)/)

  // 3. Every locale catalog is a flat string map, with English present as the fallback.
  const locales = path.join(guiDir, "locales")
  const en = JSON.parse(readFileSync(path.join(locales, "en.json"), "utf8")) as Record<string, string>
  expect(typeof en["panel.title"]).toBe("string")
  for (const file of ["command.open", "action.answer", "toast.started"]) expect(typeof en[file]).toBe("string")
  for (const name of readdirSync(locales)) {
    if (!name.endsWith(".json")) continue
    const messages = JSON.parse(readFileSync(path.join(locales, name), "utf8")) as Record<string, unknown>
    expect(typeof messages).toBe("object")
    for (const value of Object.values(messages)) expect(typeof value).toBe("string")
  }
})

/**
 * Build the Psychoscript GUI plugin folder (`src/gui-ps/` sources) into `gui/` beside `plugin.toml`:
 *
 *   gui/
 *   ├── plugin.toml        the manifest (copied/adjusted from `src/gui-ps/plugin.toml`)
 *   ├── init.js            the window half, bundled CommonJS (host strips nothing; it loads the folder directly)
 *   ├── locales/<lang>.json flat message catalogs generated from `src/gui/i18n/*.ts`
 *   └── icons/*.svg         (none yet — the app's icon catalog covers every icon this panel uses)
 *
 * The host reads a plugin folder directly: it strips types, lowers JSX and loads `.js`/`.ts` files, but it never
 * bundles `node_modules`. So the shared core (which pulls `zod` through `src/protocol`) is bundled here into one
 * CommonJS file with esbuild, keeping the host-provided `@opencode/*` modules external.
 *
 *     bun run packages/plugin/script/build-gui-ps.ts
 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"

const root = path.resolve(import.meta.dir, "..")
const outDir = path.join(root, "gui")
const pkgVersion = (await Bun.file(path.join(root, "package.json")).json()).version as string

rmSync(outDir, { recursive: true, force: true })
mkdirSync(path.join(outDir, "locales"), { recursive: true })

// 1. The window half: bundle to one CommonJS file the host evaluates.
const build = await Bun.build({
  entrypoints: [path.join(root, "src/gui-ps/init.ts")],
  outdir: outDir,
  naming: "init.js",
  target: "node",
  format: "cjs",
  minify: false,
  external: ["@opencode/plugin", "@opencode/ui", "@opencode/*"],
})
if (!build.success) {
  for (const log of build.logs) console.error(log)
  process.exit(1)
}
for (const output of build.outputs) {
  console.log(`built ${path.relative(root, output.path)} (${(output.size / 1024).toFixed(1)} KiB)`)
}

// 2. The manifest.
const toml = (await Bun.file(path.join(root, "src/gui-ps/plugin.toml")).text()).replaceAll("__VERSION__", pkgVersion)
writeFileSync(path.join(outDir, "plugin.toml"), toml)
console.log("wrote gui/plugin.toml")

// 3. The locale catalogs: import each `src/gui-ps/i18n/<lang>.ts` default export and write it as flat JSON.
const i18nDir = path.join(root, "src/gui-ps/i18n")
const langs = readdirSync(i18nDir)
  .filter((file) => file.endsWith(".ts") && file !== "catalog.ts")
  .map((file) => file.slice(0, -3))
for (const lang of langs) {
  const mod = (await import(path.join(i18nDir, `${lang}.ts`))) as { default: Record<string, string> }
  writeFileSync(path.join(outDir, "locales", `${lang}.json`), `${JSON.stringify(mod.default, null, 2)}\n`)
}
console.log(`wrote gui/locales/*.json (${langs.length} locales)`)

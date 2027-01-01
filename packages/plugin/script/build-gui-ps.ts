/**
 * Build the Psychoscript GUI plugin folder (`src/gui-ps/` sources) into `gui/` beside `plugin.toml`:
 *
 *   gui/
 *   ├── plugin.toml        the manifest (copied/adjusted from `src/gui-ps/plugin.toml`)
 *   ├── init.js            the window half, bundled CommonJS (host strips nothing; it loads the folder directly)
 *   ├── locales/<lang>.json flat message catalogs generated from `src/gui/i18n/*.ts`
 *   └── icons/*.svg         (none yet — the app's icon catalog covers every icon this panel uses)
 *
 * The host reads a plugin folder directly (it strips types, lowers JSX and loads `.js`/`.ts` files) but never bundles
 * `node_modules`. The shared core is bundled here into one CommonJS file with esbuild, keeping the host-provided
 * `@opencode/*` modules external.
 *
 * The GUI runs in a sandboxed VM that rejects `Symbol()` (only a few well-known symbols exist), so nothing in the
 * bundle may pull zod — zod calls `Symbol("…")` for its brands. The runtime helpers the GUI needs from the protocol
 * (`PROTOCOL_VERSION`, `addUsage`, `emptyUsage`) live in the zod-free `src/protocol/runtime.ts` for exactly this
 * reason; do not import from `src/protocol/index.ts` along the GUI's runtime path.
 *
 *     bun run packages/plugin/script/build-gui-ps.ts
 */
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"

const root = path.resolve(import.meta.dir, "..")

// Optional `--out <dir>` (default `gui/`), used by the freshness test in `test/gui/build.test.ts` to build into a
// throwaway folder. The recursive rmSync below wipes the output folder, so an explicit --out is refused unless it
// is a nonexistent or empty directory; the default `gui/` skips the guard — after a failed build `gui/` is
// incomplete and a guarded rebuild would refuse to fix it.
let outDir = path.join(root, "gui")
const outFlag = process.argv.indexOf("--out")
if (outFlag !== -1) {
  const value = process.argv[outFlag + 1]
  if (!value) {
    console.error("--out requires a directory argument")
    process.exit(1)
  }
  outDir = path.resolve(value)
  if (existsSync(outDir) && readdirSync(outDir).length > 0) {
    console.error(`--out ${outDir} is not an empty directory — refusing to build over it`)
    process.exit(1)
  }
}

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

// The host loads the entry as CommonJS and expects `module.exports` to BE the half: `module.exports =
// plugin.defineWindow(...)` (contract docs). A bundler emits `module.exports = { default: <half>, … }` for an ESM
// default export, so re-point it to the half. `.default` is kept for any host that unwraps it.
const initPath = path.join(outDir, "init.js")
const initCode = await Bun.file(initPath).text()
writeFileSync(
  initPath,
  `${initCode}
;(function (m) {
  var half = m && m.default ? m.default : m;
  try {
    if (half && typeof half === "object" && half.default !== half) half.default = half;
  } catch (_) {}
  module.exports = half;
})(module.exports);
`,
)
console.log("patched gui/init.js: module.exports is the window half")

// The GUI runs in a sandboxed VM that rejects `Symbol()` (only Symbol.asyncIterator/iterator/toPrimitive/toStringTag
// exist), and zod calls `Symbol("…")` for its brands. Fail the build if the bundle ever pulls zod or a bare Symbol()
// back onto the runtime path — the GUI must import the zod-free `src/protocol/runtime.ts`, never `index.ts`.
const initSource = await Bun.file(path.join(outDir, "init.js")).text()
if (/\bSymbol\s*\(/.test(initSource)) {
  console.error("gui/init.js calls Symbol(), which the GUI VM rejects — a bundled module (likely zod) was pulled in")
  process.exit(1)
}
console.log("checked gui/init.js: no Symbol() call")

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

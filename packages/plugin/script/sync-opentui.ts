/**
 * Keeps our direct `@opentui/core` / `@opentui/solid` devDependencies on the exact `@opentui/core` version that
 * the installed `@opencode/theme` pins.
 *
 * Why this matters: `@opencode/theme` depends on `@opentui/core` with an EXACT version (e.g. `"0.9.9"`), and our
 * TUI code imports `SyntaxStyle`/`NativeScene` from `@opentui/core` too. If the two differ, Bun resolves two copies
 * of `@opentui/core`; `SyntaxStyle` has a private field `lib`, so the two copies are nominally distinct types and
 * `tsc` fails in `src/tui/ui.tsx`. Dependabot cannot fix this on its own: `.github/dependabot.yml` ignores
 * `@opentui/*` (the host owns the version, not "latest"), so when it bumps `@opencode/theme` our pin goes stale.
 *
 * This script derives the pin from the dependency of the theme it actually installed, so a routine theme bump only
 * needs `bun run sync:opentui`. `--check` fails when our pin is out of date (wired into `bun run check` and a test).
 *
 * The pinned dev versions are exactly what the OpenCode host ships into the TUI bundle: `@opentui/core` and
 * `@opentui/solid` run inside the host, not from our own dependency tree. The `peerDependencies` ranges
 * (`>= 0.8.0`) are left as-is, so a consumer on a newer `@opentui` is still satisfied.
 */
import { existsSync, readFileSync } from "node:fs"
import { readFile, writeFile } from "node:fs/promises"
import path from "node:path"

const pluginDir = path.join(import.meta.dir, "..")
const packageFile = path.join(pluginDir, "package.json")
const check = process.argv.includes("--check")

const EXACT = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/

/** The installed directory of `specifier`, walking `node_modules` up from the plugin package. Avoids `exports`
 *  limits (which hide `./package.json`) and CJS/ESM condition differences. */
function packageDir(specifier: string): string {
  let dir = pluginDir
  for (;;) {
    const candidate = path.join(dir, "node_modules", specifier)
    if (existsSync(path.join(candidate, "package.json"))) return candidate
    if (dir === path.dirname(dir)) throw new Error(`could not find ${specifier} in node_modules up from ${pluginDir}`)
    dir = path.dirname(dir)
  }
}

/** The exact `@opentui/core` version the installed `@opencode/theme` pins; the single source of truth. */
function themeOpentuiVersion(): string {
  const themeDir = packageDir("@opencode/theme")
  const theme = JSON.parse(readFileSync(path.join(themeDir, "package.json"), "utf8")) as {
    dependencies?: Record<string, string>
  }
  const pinned = theme.dependencies?.["@opentui/core"]
  if (!pinned) throw new Error(`@opencode/theme at ${themeDir} has no @opentui/core dependency to follow`)
  if (!EXACT.test(pinned)) {
    throw new Error(
      `@opencode/theme pins @opentui/core to "${pinned}", which is not an exact version — cannot derive a pin for us`,
    )
  }
  return pinned
}

const target = themeOpentuiVersion()
const pkg = JSON.parse(await readFile(packageFile, "utf8")) as { devDependencies?: Record<string, string> }
const dev = pkg.devDependencies ?? {}
const current = { core: dev["@opentui/core"], solid: dev["@opentui/solid"] }

if (current.core === target && current.solid === target) {
  console.log(
    `checked packages/plugin/package.json — @opentui/core and @opentui/solid match @opencode/theme (${target})`,
  )
  process.exit(0)
}

if (check) {
  console.error(
    `packages/plugin/package.json pins @opentui/core=${current.core ?? "?"} and @opentui/solid=${current.solid ?? "?"}, ` +
      `but @opencode/theme pins @opentui/core=${target}. Two copies of @opentui/core break tsc in src/tui/ui.tsx ` +
      `(SyntaxStyle is nominally distinct). Fix with: bun run sync:opentui`,
  )
  process.exit(1)
}

dev["@opentui/core"] = target
dev["@opentui/solid"] = target
pkg.devDependencies = dev
await writeFile(packageFile, `${JSON.stringify(pkg, null, 2)}\n`)
console.log(
  `pinned @opentui/core and @opentui/solid to ${target} (from @opencode/theme) in packages/plugin/package.json`,
)

// Refresh the lockfile so the tree holds one @opentui/core again.
const install = Bun.spawnSync(["bun", "install"], {
  cwd: path.join(pluginDir, "..", ".."),
  stdout: "inherit",
  stderr: "inherit",
})
if (install.exitCode !== 0) {
  console.error("bun install failed after updating package.json; run it again once the cause is fixed")
  process.exit(install.exitCode ?? 1)
}

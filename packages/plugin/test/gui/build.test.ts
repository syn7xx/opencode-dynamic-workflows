import { expect, test } from "bun:test"
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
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

// Why a rebuild into a throwaway folder instead of mtimes or hashing a hand-maintained input list: the bundle's
// inputs reach beyond `src/gui-ps/` (the shared core `src/ui/**`, root `runs.ts`/`progress.ts`/`helper-marker.ts`,
// `src/protocol/`, `package.json`'s version), so a list would rot — one missed entry is a false green — while the
// rebuild takes ~15 ms and a content comparison does not react to `touch` or the clock.
test.skipIf(!existsSync(initPath))("the built GUI plugin folder matches a fresh build", async () => {
  const tmp = mkdtempSync(path.join(tmpdir(), "gui-fresh-"))
  try {
    // The build must run from the repo root — the same cwd as `bun run build:gui-ps` and the acceptance suite's
    // `bun run build`: path comments inside the bundle are relative to the cwd
    // (`// packages/plugin/src/gui-ps/init.ts`), so a build from the package directory differs byte-for-byte
    // (checked 01.01: cmp → exit 1, first divergence at line 60) — without the explicit cwd this test is always
    // red. Async spawn: spawnSync would block the event loop.
    const proc = Bun.spawn(["bun", "packages/plugin/script/build-gui-ps.ts", "--out", tmp], {
      cwd: path.resolve(import.meta.dir, "..", "..", "..", ".."),
      stdout: "pipe",
      stderr: "pipe",
    })
    await proc.exited
    if (proc.exitCode !== 0) {
      throw new Error(`fresh gui build failed:\n${await new Response(proc.stderr).text()}`)
    }

    const walk = (root: string): string[] =>
      readdirSync(root, { recursive: true })
        .map((entry) => String(entry))
        .filter((p) => statSync(path.join(root, p)).isFile())
    const fresh = walk(tmp)
    const freshSet = new Set(fresh)
    const stale: string[] = []
    const differs = (rel: string) => {
      const built = path.join(guiDir, rel)
      return !existsSync(built) || !readFileSync(path.join(tmp, rel)).equals(readFileSync(built))
    }
    for (const rel of fresh) if (differs(rel)) stale.push(rel)
    // Anything a fresh build would not produce is stale too — anywhere under gui/, not only locales/: the build
    // wipes the output folder before writing, so a leftover file means the folder does not match a fresh build.
    for (const rel of walk(guiDir)) if (!freshSet.has(rel)) stale.push(rel)
    if (stale.length > 0) {
      throw new Error(
        `gui/ is stale — run bun run build:gui-ps (OpenCode Desktop loads this folder): ${stale.join(", ")}`,
      )
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test.skipIf(!existsSync(initPath))("the built GUI plugin folder is a valid plugin.toml + init.js", () => {
  // 1. The manifest names a window entry that exists and a contract the host understands.
  const manifest = readFileSync(manifestPath, "utf8")
  expect(manifest).toMatch(/^\s*id\s*=\s*"workflows"/m)
  expect(manifest).toMatch(/^\s*contract\s*=\s*"1\.\d+"/m)
  const entry = /^\s*entry\s*=\s*"([^"]+)"/m.exec(manifest)?.[1]
  expect(entry).toBe("init.js")
  expect(existsSync(path.join(guiDir, entry!))).toBe(true)

  // 2. The bundle is CommonJS the host evaluates: `module.exports` IS the window half (the contract's
  //    `module.exports = plugin.defineWindow(...)`), and the host module stays external (a bundled copy would not
  //    share the app's instance).
  const code = readFileSync(initPath, "utf8")
  expect(code).toMatch(/module\.exports\s*=/)
  expect(code).not.toMatch(/^\s*export\s/m)
  expect(code).toMatch(/require\(["']@opencode\/plugin["']\)/)
  // A bundler emits `module.exports = { default: <half>, … }`; the build re-points it to the half itself.
  expect(code).toMatch(/module\.exports\s*=\s*half/)

  // 3. The panel keeps `launcher: false`: a launcher already lists the panel in the side region's "+" menu and the
  //    New tab view, and the plugin ALSO contributes a `session.panel` menu item to reopen it there — so a launcher
  //    shows the same "Workflows" row twice. Every built-in panel with a `session.panel` item (Review, Open file,
  //    Terminal, Session details) turns its launcher off for the same reason.
  expect(code).toMatch(/AddPanel\(\{[\s\S]{0,600}?launcher:\s*false/)

  // 4. The open command keeps its default keybind, and it is not one Desktop's own menus already own
  //    (`mod+shift+w` = Close Window, `mod+alt+shift+w` = Close All Windows).
  expect(code).toMatch(/bind:\s*"ctrl\+alt\+w"/)

  // 5. The two contributions the Psychoscript port dropped are back: the "+" menu item reports whether the panel is
  //    already open (`opened`), and the tab strip draws its own label instead of the host's default composition.
  //    Both existed in the legacy Electron renderer (`src/gui/renderer.tsx` before 6edb78b).
  expect(code).toMatch(/opened:\s*\(sessionId\)[\s\S]{0,160}?PanelState\(/)
  expect(code).toMatch(/AddPanel\(\{[\s\S]{0,900}?label:\s*\(\)\s*=>/)

  // 6. No editor may sync its text from state on render: the host editor owns the text, and a second copy rewrote
  //    the field on every redraw, erasing what the person typed (the port dropped the old renderer's `onInput`, so
  //    the state copy was never updated). `SetText` appears in `answerField.clear` with `""`, and exactly once more
  //    — the settings page seeding its fields with the saved value (argument is the local `text`), from
  //    load/discard/save handlers, never from a render. The answer field also carries a stable `key`: the panel
  //    redraws on the elapsed-time tick and on every run event, and without one the host cannot match the field
  //    across frames, taking focus and caret with it.
  expect(code).not.toMatch(/typingText/)
  {
    const calls = [...code.matchAll(/\.SetText\(([^)]*)\)/g)]
    for (const call of calls) expect(call[1] === '""' || call[1] === "text").toBe(true)
  }
  expect(code).toMatch(/key:\s*"answer",\s*\n\s*editor:/)

  // 7. The desktop Settings › Workflows page is registered (a page of its own, with search entries) and the
  //    command opens it by the same id.
  expect(code).toMatch(/AddSettingsPage\(\{[\s\S]{0,400}?id:\s*"settings"/)
  expect(code).toMatch(/OpenSettings\("settings"\)/)

  // 8. Every locale catalog is a flat string map, with English present as the fallback.
  const locales = path.join(guiDir, "locales")
  const en = JSON.parse(readFileSync(path.join(locales, "en.json"), "utf8")) as Record<string, string>
  expect(typeof en["panel.title"]).toBe("string")
  for (const file of ["command.open", "action.answer", "toast.started"]) expect(typeof en[file]).toBe("string")
  // The "session this Run was started from" button ships its label and its tooltip in every catalog.
  expect(typeof en["action.parentSession"]).toBe("string")
  expect(typeof en["action.parentSessionHelp"]).toBe("string")
  // The settings page's keys: en is the source, and every catalog must carry each of them — a missing key
  // falls back to English, which is a translation defect, not a crash.
  const settingsKeys = Object.keys(en).filter((key) => key.startsWith("settings."))
  expect(settingsKeys.length).toBeGreaterThan(0)
  for (const name of readdirSync(locales)) {
    if (!name.endsWith(".json")) continue
    const messages = JSON.parse(readFileSync(path.join(locales, name), "utf8")) as Record<string, unknown>
    expect(typeof messages).toBe("object")
    for (const value of Object.values(messages)) expect(typeof value).toBe("string")
    // Key parity: a catalog missing a key falls back to English, which is a translation defect, not a crash.
    expect(typeof messages["action.parentSession"]).toBe("string")
    expect(typeof messages["action.parentSessionHelp"]).toBe("string")
    for (const key of settingsKeys) expect(typeof messages[key]).toBe("string")
  }
})

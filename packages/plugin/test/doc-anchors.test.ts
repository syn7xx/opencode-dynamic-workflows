import { describe, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import path from "node:path"

// Provenance gate for line-number anchors: a markdown file that cites this repository's files as
// `path.ext:N` (`N`, `N-M`, `N-M,K`) must carry an `<!-- anchors-at: <commit> -->` stamp naming the
// commit the numbers were taken at. When a quoted file changed after that stamp, the numbers may
// have moved and the file fails with "re-grep anchors in …". Host-monorepo and `dist/**` citations
// are not this-repo anchors: their paths exist in neither HEAD, nor the stamp, nor any resolve base.

const REPO_ROOT = path.resolve(import.meta.dir, "..", "..", "..")

function git(...args: string[]): { ok: boolean; out: string } {
  const run = spawnSync("git", ["-C", REPO_ROOT, ...args], { encoding: "utf8" })
  return { ok: run.status === 0, out: (run.stdout ?? "").trim() }
}

const STAMP_RE = /<!--\s*anchors-at:\s*([0-9a-f]{7,40})\s*-->/
const ANCHOR_RE = /[A-Za-z0-9_][\w./-]*\.[A-Za-z0-9]+:\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*/g

function extractStamp(md: string): string | null {
  return STAMP_RE.exec(md)?.[1] ?? null
}

interface Anchor {
  path: string
  lines: string
}

function extractAnchors(md: string): Anchor[] {
  return [...md.matchAll(ANCHOR_RE)].flatMap((m) => {
    const raw = m[0]
    if (!raw) return []
    const at = raw.lastIndexOf(":")
    return [{ path: raw.slice(0, at), lines: raw.slice(at + 1) }]
  })
}

// Resolve bases (plan "Решения"): `src|test` — from packages/plugin/; anything else with a slash —
// from the repo root; a bare basename — the unique match by name under packages/plugin/.
let pluginFiles: string[] | undefined
function filesUnderPlugin(): string[] {
  if (pluginFiles === undefined) {
    pluginFiles = git("ls-files", "--", "packages/plugin").out.split("\n").filter(Boolean)
  }
  return pluginFiles
}

function candidates(anchor: Anchor): string[] {
  if (anchor.path.startsWith("src/") || anchor.path.startsWith("test/")) {
    return [`packages/plugin/${anchor.path}`]
  }
  if (anchor.path.includes("/")) return [anchor.path]
  const hits = filesUnderPlugin().filter((f) => f.slice(f.lastIndexOf("/") + 1) === anchor.path)
  return hits.length === 1 ? hits : []
}

const headCache = new Map<string, boolean>()
function existsAtHead(p: string): boolean {
  const known = headCache.get(p)
  if (known !== undefined) return known
  const ok = git("cat-file", "-e", `HEAD:${p}`).ok
  headCache.set(p, ok)
  return ok
}

function commitPresent(stamp: string): boolean {
  return git("cat-file", "-e", `${stamp}^{commit}`).ok
}

function existsAtStamp(stamp: string, p: string): boolean {
  return git("cat-file", "-e", `${stamp}:${p}`).ok
}

function thisRepoAnchors(md: string, stamp: string | null): Anchor[] {
  return extractAnchors(md).filter((a) =>
    candidates(a).some((p) => existsAtHead(p) || (stamp !== null && commitPresent(stamp) && existsAtStamp(stamp, p))),
  )
}

interface Facts {
  stamp: string | null
  anchors: Anchor[]
  changed: string[]
  gone: string[]
  stampOK: boolean
}

function verdictText(file: string, f: Facts): string | null {
  if (f.anchors.length > 0 && f.stamp === null) {
    const first = f.anchors[0]
    return `${file}: ${f.anchors.length} this-repo anchor(s), e.g. ${first?.path}:${first?.lines}, but no anchors-at marker — re-grep them at HEAD and add <!-- anchors-at: <commit> -->`
  }
  // Shallow checkouts (CI test job) may lack the stamp commit: the history verdicts are skipped there.
  if (f.stamp === null || !f.stampOK) return null
  // No this-repo anchors: there is nothing quoted to re-grep, whatever changed points say.
  if (f.anchors.length === 0) return null
  if (f.gone.length > 0) {
    return `${file}: ${f.gone[0]} existed at the anchors-at stamp ${f.stamp} but is gone at HEAD — renamed; re-grep the anchors in ${file}`
  }
  if (f.changed.length > 0) {
    return `re-grep anchors in ${file}: ${f.changed.join(", ")} — changed after the anchors-at stamp ${f.stamp}; re-grep the line numbers there and re-stamp`
  }
  return null
}

let warnedShallow = false
function collect(file: string, md: string): Facts {
  const stamp = extractStamp(md)
  const anchors = thisRepoAnchors(md, stamp)
  const facts: Facts = { stamp, anchors, changed: [], gone: [], stampOK: false }
  if (stamp === null) return facts
  if (!commitPresent(stamp)) {
    if (!warnedShallow) {
      warnedShallow = true
      console.warn(
        `doc-anchors: the ${stamp} stamp commit is not in this checkout (shallow clone) — the re-grep/rename verdicts are skipped here, they still run on full checkouts`,
      )
    }
    return facts
  }
  facts.stampOK = true
  const quoted = [...new Set(anchors.flatMap(candidates))]
  // Without a pathspec `git diff` would report the whole tree, framing unrelated files for a re-grep.
  if (quoted.length === 0) return facts
  facts.gone = quoted.filter((p) => existsAtStamp(stamp, p) && !existsAtHead(p))
  facts.changed = git("diff", "--name-only", `${stamp}..HEAD`, "--", ...quoted)
    .out.split("\n")
    .filter(Boolean)
  return facts
}

describe("extractStamp", () => {
  test("reads the commit out of the HTML-comment marker", () => {
    expect(extractStamp("intro\n<!-- anchors-at: ded4e4f -->\n| table |")).toBe("ded4e4f")
    expect(extractStamp("<!--anchors-at:1d1e9a9abcdef-->")).toBe("1d1e9a9abcdef")
    expect(extractStamp("no marker here")).toBeNull()
  })
})

describe("extractAnchors", () => {
  test("pulls path:line anchors out of prose", () => {
    const md = "this repo splits it: `src/host.ts:113-119`, `test/live/harness.ts:290-291`"
    expect(extractAnchors(md)).toEqual([
      { path: "src/host.ts", lines: "113-119" },
      { path: "test/live/harness.ts", lines: "290-291" },
    ])
  })
  test("reads multi-range line lists and non-.ts extensions", () => {
    expect(extractAnchors("`test/live/cleanup.live.ts:23-28,76`")[0]?.lines).toBe("23-28,76")
    expect(extractAnchors("`packages/plugin/bunfig.toml:1-3`")[0]?.path).toBe("packages/plugin/bunfig.toml")
    expect(extractAnchors("`packages/core/src/plugin/skill/opencode/api.md:6`")[0]?.path).toBe(
      "packages/core/src/plugin/skill/opencode/api.md",
    )
  })
  test("does not treat bare line fragments, versions or unlined mentions as anchors", () => {
    expect(extractAnchors("`server.ts:265-295` with `:93-95`, serve 2.7.0, SKILL.md step 2")).toEqual([
      { path: "server.ts", lines: "265-295" },
    ])
  })
})

describe("candidates", () => {
  test("src/ and test/ resolve against packages/plugin/", () => {
    expect(candidates({ path: "src/host.ts", lines: "113-119" })).toEqual(["packages/plugin/src/host.ts"])
    expect(candidates({ path: "test/live/harness.ts", lines: "20" })).toEqual(["packages/plugin/test/live/harness.ts"])
  })
  test("root-relative paths resolve from the repository root", () => {
    expect(candidates({ path: "packages/plugin/bunfig.toml", lines: "1-3" })).toEqual(["packages/plugin/bunfig.toml"])
  })
  test("a bare basename resolves through a unique name match under packages/plugin/", () => {
    expect(candidates({ path: "core.live.ts", lines: "48" })).toEqual(["packages/plugin/test/live/core.live.ts"])
    // Three format.ts under packages/plugin — ambiguous, so not an anchor.
    expect(candidates({ path: "format.ts", lines: "10" })).toEqual([])
  })
})

describe("thisRepoAnchors", () => {
  test("host-monorepo and dist paths exist in neither HEAD nor any base — not this-repo anchors", () => {
    const md = "`packages/core/src/plugin.ts:327-332`, `dist/promise/generated/types.d.ts:4995-5002`"
    expect(thisRepoAnchors(md, null)).toEqual([])
  })
  test("127.0.0.1:4320 in docs is not a file anchor (no such basename under packages/plugin/)", () => {
    expect(thisRepoAnchors("`http://127.0.0.1:4320/v1/…`", null)).toEqual([])
  })
  test("plugin-relative anchors survive the filter", () => {
    expect(thisRepoAnchors("`test/live/harness.ts:20`", null)).toEqual([{ path: "test/live/harness.ts", lines: "20" }])
  })
})

describe("verdictText", () => {
  const file = ".agents/skills/headless-live-testing/references/host-facts.md"
  const anchors = [{ path: "src/host.ts", lines: "113-119" }]

  test("anchors without a marker ask to add anchors-at", () => {
    const v = verdictText(file, { stamp: null, stampOK: false, anchors, changed: [], gone: [] })
    expect(v).toContain(file)
    expect(v).toContain("no anchors-at marker")
    expect(v).toContain("add <!-- anchors-at:")
  })
  test("a quoted file changed after the stamp asks for a re-grep", () => {
    const v = verdictText(file, {
      stamp: "1d1e9a9",
      stampOK: true,
      anchors,
      changed: ["packages/plugin/src/host.ts", "packages/plugin/src/runner.ts"],
      gone: [],
    })
    expect(v).toContain(`re-grep anchors in ${file}: packages/plugin/src/host.ts, packages/plugin/src/runner.ts`)
  })
  test("a quoted path that vanished since the stamp asks about the rename", () => {
    const v = verdictText(file, {
      stamp: "1d1e9a9",
      stampOK: true,
      anchors,
      changed: ["packages/plugin/src/runner.ts"],
      gone: ["packages/plugin/src/host/old.ts"],
    })
    expect(v).toContain("packages/plugin/src/host/old.ts existed at the anchors-at stamp 1d1e9a9")
    expect(v).toContain("renamed")
  })
  test("a stamp whose commit is absent locally (shallow clone) skips the history verdicts", () => {
    expect(verdictText(file, { stamp: "1d1e9a9", stampOK: false, anchors, changed: [], gone: [] })).toBeNull()
  })
  test("a stamp on a file without this-repo anchors never reports history verdicts", () => {
    expect(
      verdictText("docs/development.md", {
        stamp: "1d1e9a9",
        stampOK: true,
        anchors: [],
        changed: ["packages/plugin/src/host.ts"],
        gone: [],
      }),
    ).toBeNull()
  })
  test("a file without this-repo anchors needs no marker", () => {
    expect(
      verdictText("docs/development.md", { stamp: null, stampOK: false, anchors: [], changed: [], gone: [] }),
    ).toBeNull()
  })
})

test("every tracked markdown under .agents/skills and docs passes the anchors-at verdict", () => {
  const files = git("ls-files", "--", ".agents/skills", "docs")
    .out.split("\n")
    .filter((f) => f.endsWith(".md"))
  expect(files.length).toBeGreaterThan(0)
  const failures: string[] = []
  for (const file of files) {
    const verdict = verdictText(file, collect(file, readFileSync(path.join(REPO_ROOT, file), "utf8")))
    if (verdict !== null) failures.push(verdict)
  }
  expect(failures).toEqual([])
})

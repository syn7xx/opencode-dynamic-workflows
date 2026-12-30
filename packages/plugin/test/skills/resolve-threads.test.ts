/**
 * Offline tests for the review skills' `scripts/resolve-threads.sh` (the review-thread resolver used by both
 * review skills). The script is run as a black box through a mock `gh` on PATH: reads serve a fixture TSV,
 * resolve mutations flip the fixture's flag in a state file and are logged, so the script's own re-query
 * verification sees the change — no network, no real gh.
 *
 * The twin copy in the second skill must stay byte-identical with the first; that is asserted directly.
 */
import { describe, expect, test } from "bun:test"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

// import.meta.dir under bun test does not always carry the file's own subdirectory, so the repo root is
// found by walking up to the directory that owns .agents/skills instead of counting parent hops.
let root = import.meta.dir
while (root !== path.parse(root).root && !existsSync(path.join(root, ".agents", "skills"))) {
  root = path.dirname(root)
}
if (!existsSync(path.join(root, ".agents", "skills"))) throw new Error("repo root with .agents/skills not found")
const SCRIPT = path.join(root, ".agents/skills/code-review-pr/scripts/resolve-threads.sh")
const TWIN = path.join(root, ".agents/skills/address-review-comments/scripts/resolve-threads.sh")

const REPO = "acme/widget"
const PR = "66"

/** threadId \t resolved \t firstCommentDatabaseId */
const INITIAL_STATES = "t1\ttrue\t111\nt2\ttrue\t222\nt3\tfalse\t333"

function makeMockGh(): { binDir: string; log: string; states: string; cleanup: () => void } {
  const dir = mkdtempSync(path.join(tmpdir(), "resolve-threads-test-"))
  const binDir = path.join(dir, "bin")
  const log = path.join(dir, "mutations.log")
  const states = path.join(dir, "states.tsv")
  mkdirSync(binDir, { recursive: true })
  writeFileSync(states, INITIAL_STATES)
  writeFileSync(log, "")
  writeFileSync(
    path.join(binDir, "gh"),
    `#!/usr/bin/env bash
# mock gh: reads serve the states file; a resolve mutation flips its flag, logs the threadId and answers ok.
query=""
prev=""
for a in "$@"; do
  if [ "$prev" = "-f" ]; then query="\${a#query=}"; fi
  prev="$a"
done
case "$query" in
  *resolveReviewThread*)
    tid=$(printf '%s' "$query" | sed -n 's/.*threadId: "\\([^"]*\\)".*/\\1/p')
    if [ "\${MOCK_FAIL:-0}" = "1" ]; then
      echo "gh: simulated mutation failure" >&2
      exit 1
    fi
    printf '%s\\n' "$tid" >> "$MOCK_LOG"
    awk -F '\\t' -v t="$tid" -v OFS='\\t' '{ if ($1 == t) $2 = "true"; print }' "$MOCK_STATES" > "$MOCK_STATES.next"
    mv "$MOCK_STATES.next" "$MOCK_STATES"
    echo '{"data":{"resolveReviewThread":{"thread":{"isResolved":true}}}}'
    ;;
  *) cat "$MOCK_STATES" ;;
esac
`,
  )
  chmodSync(path.join(binDir, "gh"), 0o755)
  return {
    binDir,
    log,
    states,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  }
}

interface Run {
  exitCode: number
  stdout: string
  stderr: string
  mutations: string[]
}

function runScript(args: string[], opts: { fail?: boolean } = {}): Run {
  const mock = makeMockGh()
  try {
    // Bun resolves the program before applying the custom env PATH, so bash needs its absolute path.
    const proc = Bun.spawnSync(["/bin/bash", SCRIPT, REPO, PR, ...args], {
      cwd: path.dirname(SCRIPT),
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ...process.env,
        PATH: `${mock.binDir}${path.delimiter}${process.env.PATH ?? ""}`,
        MOCK_LOG: mock.log,
        MOCK_STATES: mock.states,
        ...(opts.fail ? { MOCK_FAIL: "1" } : {}),
      },
    })
    return {
      exitCode: proc.exitCode ?? -1,
      stdout: new TextDecoder().decode(proc.stdout),
      stderr: new TextDecoder().decode(proc.stderr),
      mutations: readFileSync(mock.log, "utf8")
        .split("\n")
        .filter((line) => line !== ""),
    }
  } finally {
    mock.cleanup()
  }
}

test("the twin copies of resolve-threads.sh stay byte-identical", () => {
  expect(readFileSync(SCRIPT, "utf8")).toBe(readFileSync(TWIN, "utf8"))
})

describe("resolve-threads.sh", () => {
  const w = process.platform === "win32" ? test.skip : test

  w("--list prints every thread's state and mutates nothing", () => {
    const run = runScript(["--list"])
    expect(run.exitCode).toBe(0)
    expect(run.mutations).toEqual([])
    expect(run.stdout.trim().split("\n")).toEqual(["resolved\t111", "resolved\t222", "open\t333"])
  })

  w("an open thread is resolved: mutation logged, re-query confirms, exit 0", () => {
    const run = runScript(["333"])
    expect(run.exitCode).toBe(0)
    expect(run.mutations).toEqual(["t3"])
    expect(run.stdout).toContain("333: resolved")
    expect(run.stdout).not.toContain("OPEN")
  })

  w("an already-resolved thread is skipped without a mutation", () => {
    const run = runScript(["111"])
    expect(run.exitCode).toBe(0)
    expect(run.mutations).toEqual([])
    expect(run.stdout).toContain("111: already resolved")
  })

  w("a failing mutation is reported on both failure branches and exits 1", () => {
    const run = runScript(["333"], { fail: true })
    expect(run.exitCode).toBe(1)
    expect(run.mutations).toEqual([])
    expect(run.stderr).toContain("resolve mutation failed")
    expect(run.stderr).toContain("still open after resolving")
    expect(run.stdout).not.toContain("333: resolved")
  })

  w("a comment id with no thread fails and lists the known ids", () => {
    const run = runScript(["999"])
    expect(run.exitCode).toBe(1)
    expect(run.mutations).toEqual([])
    expect(run.stderr).toContain("no thread starts with this comment id")
    expect(run.stderr).toContain("111")
  })

  w("no ids and no --list is an error", () => {
    const run = runScript([])
    expect(run.exitCode).toBe(2)
    expect(run.stderr).toContain("no comment ids given")
  })
})

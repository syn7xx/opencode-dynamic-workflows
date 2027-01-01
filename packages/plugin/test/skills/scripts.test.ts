/**
 * Offline tests for the review skills' `scripts/resolve-threads.ts` and `scripts/post-review.ts`. The
 * scripts run as black boxes (`bun <script>`) against a mock GitHub API served by `Bun.serve`, selected
 * with `GITHUB_API_URL`/`GITHUB_GRAPHQL_URL` — no network, no gh CLI, no token. The mock keeps thread
 * state, so the resolver's own re-query verification sees its mutations; a `failMutations` mode covers
 * the failure branches. bun is on PATH wherever the repo runs (CI installs it on every OS), so these
 * tests run on Linux, macOS and Windows alike.
 *
 * The twin copy of the resolver in the second skill must stay byte-identical; that is asserted directly.
 */
import { describe, expect, test } from "bun:test"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

// import.meta.dir under bun test does not always carry the file's own subdirectory, so the repo root is
// found by walking up to the directory that owns .agents/skills instead of counting parent hops.
let root = import.meta.dir
while (root !== path.parse(root).root && !existsSync(path.join(root, ".agents", "skills"))) {
  root = path.dirname(root)
}
if (!existsSync(path.join(root, ".agents", "skills"))) throw new Error("repo root with .agents/skills not found")
const RESOLVER = path.join(root, ".agents/skills/code-review-pr/scripts/resolve-threads.ts")
const RESOLVER_TWIN = path.join(root, ".agents/skills/address-review-comments/scripts/resolve-threads.ts")
const POSTER = path.join(root, ".agents/skills/code-review-pr/scripts/post-review.ts")

const REPO = "acme/widget"
const PR = 66
const HEAD_SHA = "a94eb27b16c5be38a2f2159668a60689c8d802fc"

interface Mock {
  url: string
  mutations: string[]
  reviews: { id: number; comments: { path: string; line: number | null }[] }[]
  stop: () => void
}

function makeMock(opts: { failMutations?: boolean } = {}): Mock {
  // threadId → resolved; the first comment id is the thread's public handle.
  const threads = new Map<string, boolean>([
    ["t1", true],
    ["t2", true],
    ["t3", false],
  ])
  const firstComment = new Map<string, number>([
    ["t1", 111],
    ["t2", 222],
    ["t3", 333],
  ])
  const mutations: string[] = []
  const reviews: Mock["reviews"] = []
  let nextReviewId = 1

  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url)
      const segments = url.pathname.split("/").filter(Boolean)
      if (url.pathname === "/graphql") {
        const body = (await req.json()) as { query: string; variables: Record<string, string | number> }
        // GitHub answers 200 with an errors array when variables are used but not declared — mirror that,
        // so a script that drops its variable declarations goes red here instead of shipping.
        const declared = body.query.includes("resolveReviewThread")
          ? body.query.includes("mutation($thread:")
          : body.query.includes("query($owner:")
        if (!declared) {
          return Response.json({ errors: [{ code: "variableNotDefined", message: "variable used but not declared" }] })
        }
        if (body.query.includes("resolveReviewThread")) {
          if (opts.failMutations) return new Response("simulated mutation failure", { status: 500 })
          const tid = String(body.variables.thread)
          mutations.push(tid)
          threads.set(tid, true)
          return Response.json({ data: { resolveReviewThread: { thread: { isResolved: true } } } })
        }
        const nodes = [...threads.entries()].map(([id, isResolved]) => ({
          id,
          isResolved,
          comments: { nodes: [{ databaseId: firstComment.get(id) }] },
        }))
        return Response.json({ data: { repository: { pullRequest: { reviewThreads: { nodes } } } } })
      }
      if (
        segments[0] === "repos" &&
        segments[1] === "acme" &&
        segments[2] === "widget" &&
        segments[3] === "pulls" &&
        segments[4] === String(PR)
      ) {
        if (req.method === "GET" && segments.length === 5) {
          return Response.json({ number: PR, head: { sha: HEAD_SHA } })
        }
        if (req.method === "POST" && segments[5] === "reviews") {
          const body = (await req.json()) as { comments?: { path: string; line: number }[] }
          const id = nextReviewId++
          const comments = (body.comments ?? []).map((c) => ({ path: c.path, line: c.line }))
          reviews.push({ id, comments })
          return Response.json({ id, html_url: `http://mock/reviews/${id}` })
        }
        if (req.method === "GET" && segments[5] === "comments") {
          const all = reviews.flatMap((r) => r.comments.map((c) => ({ ...c, pull_request_review_id: r.id })))
          return Response.json(all)
        }
      }
      return new Response("not found", { status: 404 })
    },
  })
  return { url: server.url.origin, mutations, reviews, stop: () => server.stop(true) }
}

interface Run {
  exitCode: number
  stdout: string
  stderr: string
}

// spawnSync would block this process's event loop, and Bun.serve lives in it — the mock could not answer.
async function runScript(script: string, args: string[], mock: Mock): Promise<Run> {
  const proc = Bun.spawn(["bun", script, ...args], {
    cwd: path.dirname(script),
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...process.env,
      GITHUB_API_URL: mock.url,
      GITHUB_GRAPHQL_URL: `${mock.url}/graphql`,
      // a write needs a token; an explicit empty value overrides a token set on the host machine
      GH_TOKEN: "test-token",
      GITHUB_TOKEN: "test-token",
    },
  })
  const [exitCode, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ])
  return { exitCode: exitCode ?? -1, stdout, stderr }
}

function withPayload(body: unknown): { file: string; cleanup: () => void } {
  const dir = mkdtempSync(path.join(tmpdir(), "post-review-test-"))
  const file = path.join(dir, "payload.json")
  writeFileSync(file, JSON.stringify(body))
  return { file, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

test("the twin copies of resolve-threads.ts stay byte-identical", async () => {
  expect(readFileSync(RESOLVER, "utf8")).toBe(readFileSync(RESOLVER_TWIN, "utf8"))
})

test("the mock mirrors GitHub's variableNotDefined for anonymous GraphQL documents", async () => {
  const mock = makeMock()
  try {
    const res = await fetch(`${mock.url}/graphql`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: "query { repository { pullRequest { id } } }" }),
    })
    expect(res.status).toBe(200)
    const json = (await res.json()) as { errors: { code: string }[] }
    expect(json.errors[0]?.code).toBe("variableNotDefined")
  } finally {
    mock.stop()
  }
})

describe("resolve-threads.ts", () => {
  test("--list prints every thread's state and mutates nothing", async () => {
    const mock = makeMock()
    try {
      const run = await runScript(RESOLVER, [REPO, String(PR), "--list"], mock)
      expect(run.exitCode).toBe(0)
      expect(mock.mutations).toEqual([])
      expect(run.stdout.trim().split("\n")).toEqual(["resolved\t111", "resolved\t222", "open\t333"])
    } finally {
      mock.stop()
    }
  })

  test("an open thread is resolved: mutation logged, re-query confirms, exit 0", async () => {
    const mock = makeMock()
    try {
      const run = await runScript(RESOLVER, [REPO, String(PR), "333"], mock)
      expect(run.exitCode).toBe(0)
      expect(mock.mutations).toEqual(["t3"])
      expect(run.stdout).toContain("333: resolved")
      expect(run.stdout).not.toContain("OPEN")
    } finally {
      mock.stop()
    }
  })

  test("an already-resolved thread is skipped without a mutation", async () => {
    const mock = makeMock()
    try {
      const run = await runScript(RESOLVER, [REPO, String(PR), "111"], mock)
      expect(run.exitCode).toBe(0)
      expect(mock.mutations).toEqual([])
      expect(run.stdout).toContain("111: already resolved")
    } finally {
      mock.stop()
    }
  })

  test("a failing mutation is reported on both failure branches and exits 1", async () => {
    const mock = makeMock({ failMutations: true })
    try {
      const run = await runScript(RESOLVER, [REPO, String(PR), "333"], mock)
      expect(run.exitCode).toBe(1)
      expect(mock.mutations).toEqual([])
      expect(run.stderr).toContain("resolve failed")
      expect(run.stderr).toContain("still open after resolving")
      expect(run.stdout).not.toContain("333: resolved")
    } finally {
      mock.stop()
    }
  })

  test("a comment id with no thread fails and lists the known ids", async () => {
    const mock = makeMock()
    try {
      const run = await runScript(RESOLVER, [REPO, String(PR), "999"], mock)
      expect(run.exitCode).toBe(1)
      expect(mock.mutations).toEqual([])
      expect(run.stderr).toContain("no thread starts with this comment id")
      expect(run.stderr).toContain("111")
    } finally {
      mock.stop()
    }
  })

  test("no ids and no --list is an error", async () => {
    const mock = makeMock()
    try {
      const run = await runScript(RESOLVER, [REPO, String(PR)], mock)
      expect(run.exitCode).toBe(2)
      expect(run.stderr).toContain("no comment ids given")
    } finally {
      mock.stop()
    }
  })
})

describe("post-review.ts", () => {
  function payload(overrides: Record<string, unknown> = {}): string {
    const body = {
      commit_id: HEAD_SHA,
      event: "COMMENT",
      body: "summary",
      comments: [{ path: "README.md", line: 5, body: "one comment" }],
      ...overrides,
    }
    const { file } = withPayload(body)
    return file // cleanup left to the caller; tmpdir is swept by the OS
  }

  test("--check validates the payload against the head and posts nothing", async () => {
    const mock = makeMock()
    try {
      const file = payload()
      const run = await runScript(POSTER, [REPO, String(PR), file, "--check"], mock)
      expect(run.exitCode).toBe(0)
      expect(run.stdout).toContain("nothing posted")
      expect(mock.reviews).toEqual([])
    } finally {
      mock.stop()
    }
  })

  test("a stale commit_id is rejected before anything is posted", async () => {
    const mock = makeMock()
    try {
      const file = payload({ commit_id: "0".repeat(40) })
      const run = await runScript(POSTER, [REPO, String(PR), file, "--check"], mock)
      expect(run.exitCode).toBe(1)
      expect(run.stderr).toContain("refresh the payload")
      expect(mock.reviews).toEqual([])
    } finally {
      mock.stop()
    }
  })

  test("a comment without a numeric line is rejected", async () => {
    const mock = makeMock()
    try {
      const file = payload({ comments: [{ path: "README.md", body: "x" }] })
      const run = await runScript(POSTER, [REPO, String(PR), file, "--check"], mock)
      expect(run.exitCode).toBe(1)
      expect(run.stderr).toContain("missing path, body or a numeric line")
    } finally {
      mock.stop()
    }
  })

  test("a real post without a token is refused, not silently posted", async () => {
    const mock = makeMock()
    try {
      const file = payload()
      const env = { ...process.env, GITHUB_API_URL: mock.url, GH_TOKEN: "", GITHUB_TOKEN: "" }
      const proc = Bun.spawn(["bun", POSTER, REPO, String(PR), file], {
        cwd: path.dirname(POSTER),
        stdout: "pipe",
        stderr: "pipe",
        env,
      })
      const exitCode = await proc.exited
      const stderr = await new Response(proc.stderr).text()
      expect(exitCode).toBe(1)
      expect(stderr).toContain("set GH_TOKEN or GITHUB_TOKEN")
      expect(mock.reviews).toEqual([])
    } finally {
      mock.stop()
    }
  })

  test("a real post lands the review and verifies every anchor", async () => {
    const mock = makeMock()
    try {
      const file = payload()
      const run = await runScript(POSTER, [REPO, String(PR), file], mock)
      expect(run.exitCode).toBe(0)
      expect(mock.reviews).toHaveLength(1)
      expect(run.stdout).toContain(`review ${mock.reviews[0]!.id}`)
      expect(run.stdout).toContain("all 1 comments anchored")
    } finally {
      mock.stop()
    }
  })
})

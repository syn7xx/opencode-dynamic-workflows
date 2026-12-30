#!/usr/bin/env bun
// Resolve GitHub PR review threads whose first comment id is given, then show every thread's final state.
// usage: bun resolve-threads.ts <owner/repo> <pr-number> <comment-id>...
//        bun resolve-threads.ts <owner/repo> <pr-number> --list
// No gh CLI needed: talks to the GitHub API over fetch (token from GH_TOKEN/GITHUB_TOKEN; optional for
// public read-only use). Thread resolution has NO REST API — it is a GraphQL mutation; when GraphQL is
// unreachable the script says so and leaves the threads open (resolve in the UI or via an MCP tool).
// Twin copy lives in the other review skill's scripts/ — keep both in step.
// shortcut: only the first 50 review threads are seen — a review round never has more.

const [repo, prRaw, ...rest] = process.argv.slice(2)
if (!repo || !prRaw) {
  console.error("usage: bun resolve-threads.ts <owner/repo> <pr-number> <comment-id>... | --list")
  process.exit(2)
}
const pr = Number(prRaw)
if (!Number.isInteger(pr) || pr <= 0) {
  console.error(`bad PR number: ${prRaw}`)
  process.exit(2)
}
const list = rest.includes("--list")
const ids = rest.filter((a) => a !== "--list")
if (!list && ids.length === 0) {
  console.error("no comment ids given (or pass --list)")
  process.exit(2)
}
const [owner, name] = repo.split("/")
if (!owner || !name) {
  console.error(`bad repo: ${repo} (expected owner/repo)`)
  process.exit(2)
}

const api = (process.env.GITHUB_API_URL ?? "https://api.github.com").replace(/\/$/, "")
const graphqlUrl = process.env.GITHUB_GRAPHQL_URL ?? `${api}/graphql`
const token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN
const headers: Record<string, string> = { accept: "application/vnd.github+json" }
if (token) headers.authorization = `Bearer ${token}`

interface ThreadNode {
  id: string
  isResolved: boolean
  comments: { nodes: { databaseId: number }[] }
}

async function threadsState(): Promise<ThreadNode[]> {
  const query =
    "query($owner: String!, $name: String!, $pr: Int!) { repository(owner: $owner, name: $name) { " +
    "pullRequest(number: $pr) { reviewThreads(first: 50) { nodes { id isResolved comments(first: 1) { nodes { databaseId } } } } } } }"
  const res = await fetch(graphqlUrl, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ query, variables: { owner, name, pr } }),
  })
  if (!res.ok) throw new Error(`GraphQL ${res.status}: ${(await res.text()).slice(0, 200)}`)
  const json = await res.json()
  // GitHub answers 200 with an errors array for API-level failures (e.g. a variable not being declared).
  if (json.errors) throw new Error(json.errors[0].message)
  return json.data.repository.pullRequest.reviewThreads.nodes as ThreadNode[]
}

async function resolveThread(threadId: string): Promise<void> {
  const query = "mutation($thread: ID!) { resolveReviewThread(input: {threadId: $thread}) { thread { isResolved } } }"
  const res = await fetch(graphqlUrl, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ query, variables: { thread: threadId } }),
  })
  if (!res.ok) throw new Error(`GraphQL ${res.status}: ${(await res.text()).slice(0, 200)}`)
  const json = await res.json()
  if (json.errors) throw new Error(json.errors[0].message)
}

function showStates(nodes: ThreadNode[]): void {
  for (const node of nodes) {
    const id = node.comments.nodes[0]?.databaseId
    console.log(`${node.isResolved ? "resolved" : "open"}\t${id}`)
  }
}

try {
  const states = await threadsState()
  if (list) {
    showStates(states)
    process.exit(0)
  }

  let rc = 0
  for (const cid of ids.map(Number)) {
    const node = states.find((t) => t.comments.nodes[0]?.databaseId === cid)
    if (!node) {
      console.error(`${cid}: no thread starts with this comment id; known ids:`)
      for (const t of states) console.error(`  ${t.comments.nodes[0]?.databaseId}`)
      rc = 1
      continue
    }
    if (node.isResolved) {
      console.log(`${cid}: already resolved`)
      continue
    }
    try {
      await resolveThread(node.id)
      console.log(`${cid}: resolved`)
    } catch (error) {
      console.error(`${cid}: resolve failed (${(error as Error).message})`)
      rc = 1
    }
  }

  const fresh = await threadsState()
  console.log("--- final states:")
  showStates(fresh)
  for (const cid of ids.map(Number)) {
    const node = fresh.find((t) => t.comments.nodes[0]?.databaseId === cid)
    if (!node?.isResolved) {
      console.error(`${cid}: still open after resolving`)
      rc = 1
    }
  }
  if (rc !== 0) {
    console.error("unresolved threads remain — resolution needs GraphQL access (no REST endpoint):")
    console.error("resolve in the GitHub UI or via an MCP tool; this script leaves them open.")
  }
  process.exit(rc)
} catch (error) {
  console.error(`GitHub API error: ${(error as Error).message}`)
  process.exit(1)
}

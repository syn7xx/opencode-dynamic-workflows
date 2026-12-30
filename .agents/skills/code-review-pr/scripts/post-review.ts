#!/usr/bin/env bun
// Post a review payload (see references/publishing.md) with the checks the reference mandates:
// the head is re-checked, the payload is sanity-checked, the anchors are verified after the post.
// usage: bun post-review.ts <owner/repo> <pr-number> <payload.json>          # post for real (needs a token)
//        bun post-review.ts <owner/repo> <pr-number> <payload.json> --check  # validate + head check, post nothing
// No gh CLI needed: talks to the GitHub REST API over fetch. The token comes from GH_TOKEN/GITHUB_TOKEN —
// optional for --check on a public repo, required for a real post (a review is a write).
// The payload file is left on disk; delete it yourself after a successful post.

const args = process.argv.slice(2).filter((a) => a !== "--check")
const check = process.argv.includes("--check")
const [repo, prRaw, payloadPath] = args
if (!repo || !prRaw || !payloadPath) {
  console.error("usage: bun post-review.ts <owner/repo> <pr-number> <payload.json> [--check]")
  process.exit(2)
}
const pr = Number(prRaw)
if (!Number.isInteger(pr) || pr <= 0) {
  console.error(`bad PR number: ${prRaw}`)
  process.exit(2)
}
const [owner, name] = repo.split("/")
if (!owner || !name) {
  console.error(`bad repo: ${repo} (expected owner/repo)`)
  process.exit(2)
}

const api = (process.env.GITHUB_API_URL ?? "https://api.github.com").replace(/\/$/, "")
const token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN
const headers: Record<string, string> = { accept: "application/vnd.github+json" }
if (token) headers.authorization = `Bearer ${token}`

let payload: {
  commit_id?: string
  event?: string
  body?: string
  comments?: { path?: string; line?: number; body?: string }[]
}
try {
  payload = JSON.parse(await Bun.file(payloadPath).text())
} catch (error) {
  console.error(`cannot read payload: ${(error as Error).message}`)
  process.exit(2)
}

const head = await (async () => {
  const res = await fetch(`${api}/repos/${owner}/${name}/pulls/${pr}`, { headers })
  if (!res.ok) throw new Error(`GET pulls/${pr} ${res.status}: ${(await res.text()).slice(0, 200)}`)
  return ((await res.json()) as { head: { sha: string } }).head.sha
})()

const want = payload.commit_id ?? ""
if (!want) {
  console.error("payload has no commit_id")
  process.exit(1)
}
if (want !== head) {
  console.error(`payload is anchored to ${want} but the head is ${head} — refresh the payload`)
  process.exit(1)
}
const event = payload.event ?? "COMMENT"
if (!["COMMENT", "REQUEST_CHANGES", "APPROVE"].includes(event)) {
  console.error(`bad event: ${event}`)
  process.exit(1)
}
const comments = payload.comments ?? []
const count = comments.length
if (count < 1) {
  console.error("payload has no comments")
  process.exit(1)
}
if (!comments.every((c) => (c.path ?? "").length > 0 && (c.body ?? "").length > 0 && typeof c.line === "number")) {
  console.error("a comment is missing path, body or a numeric line")
  process.exit(1)
}
if (!(payload.body ?? "").length) console.error("note: the summary body is empty")

if (check) {
  console.log(`ok: ${count} comment(s) for ${head}, event ${event} — nothing posted`)
  process.exit(0)
}
if (!token) {
  console.error("posting a review is a write: set GH_TOKEN or GITHUB_TOKEN (no gh CLI needed, just a token)")
  process.exit(1)
}

const postRes = await fetch(`${api}/repos/${owner}/${name}/pulls/${pr}/reviews`, {
  method: "POST",
  headers: { ...headers, "content-type": "application/json" },
  body: JSON.stringify(payload),
})
if (!postRes.ok) {
  console.error(`POST reviews ${postRes.status}: ${(await postRes.text()).slice(0, 200)}`)
  process.exit(1)
}
const review = (await postRes.json()) as { id: number; html_url: string }
console.log(`review ${review.id} ${review.html_url}`)

// Verify the anchors: list the review's comments and count the ones GitHub kept a live line for.
const anchored: string[] = []
let page = 1
for (;;) {
  const res = await fetch(`${api}/repos/${owner}/${name}/pulls/${pr}/comments?per_page=100&page=${page}`, { headers })
  if (!res.ok) throw new Error(`GET comments ${res.status}`)
  const pageComments = (await res.json()) as { path: string; line: number | null; pull_request_review_id: number }[]
  for (const c of pageComments) {
    if (c.pull_request_review_id !== review.id) continue
    anchored.push(`${c.line ?? -1}\t${c.path}`)
  }
  if (pageComments.length < 100) break
  page += 1
}
console.log(`--- anchors on the head (must show a line for every one of the ${count} comments):`)
console.log(anchored.toSorted().join("\n"))
const kept = anchored.filter((a) => !a.startsWith("-1")).length
if (kept !== count) {
  console.error(`anchored ${kept} of ${count} — some comments lost their line`)
  process.exit(1)
}
console.log(`all ${count} comments anchored. Delete the payload file when done.`)

# Publishing the review

Read this when the comments are drafted and the user has seen the list. Posting is outward-facing and permanent:
a review is part of the PR's audit trail under the user's name, so nothing goes out before their go-ahead (or an
explicit "post without checking").

## One review with inline comments

`scripts/post-review.ts` — run as `bun scripts/post-review.ts <owner/repo> <n> <payload.json>` — does the three
steps below in one run: re-checks the head, sanity-checks the payload, posts, verifies the anchors; `--check`
validates without posting. It talks to the REST API directly (fetch, token from `GH_TOKEN`/`GITHUB_TOKEN` —
optional for `--check` on a public repo, required for a real post), so it needs no gh CLI and works on Linux,
macOS and Windows. The rest of this section is what it does, and the manual path.

The examples here use `gh`; any client that can call the GitHub REST API will do. A plain "submit a review"
(`gh pr review`) posts a body only. Line comments go through the REST API, as one review carrying all of them — never
as separate issue comments, and never one review per finding.

Write the payload to a file, so no review text passes through shell interpolation:

```json
{
  "commit_id": "<headRefOid>",
  "event": "COMMENT",
  "body": "<the summary>",
  "comments": [{ "path": "packages/plugin/src/tui/example.tsx", "line": 461, "side": "RIGHT", "body": "<one comment>" }]
}
```

- `line` is a line of the file **on the head commit** and must be inside the diff (added or context); for a new file
  any line works. Take it from the head (`git show <sha>:<path>`), never from the working tree.
- **Choosing the event.** `COMMENT` while findings exist. When a round ends with nothing surviving — every finding
  answered or resolved, CI green on the head — deliver the wrap-up as an `APPROVE`: on this repository the author
  cannot approve their own PR (`protect-main` needs one approval), so a bare comment leaves the merge blocked with
  no one to unblock it. An approval is a gate decision — confirm with the user first, then submit it with the
  wrap-up as the review body. `REQUEST_CHANGES` only when the user asks for that decision.

Re-check the head right before posting — a review anchored to a stale commit lands as outdated:

```sh
[ "$(gh pr view <n> --json headRefOid --jq .headRefOid)" = "<sha>" ] &&
  gh api repos/<owner>/<repo>/pulls/<n>/reviews --method POST --input <payload.json> --jq .html_url
```

Then verify the anchors: `gh api repos/<owner>/<repo>/pulls/<n>/comments --jq '.[] | [.path, .line] | @tsv'` must
show a `line` for every comment. Delete the payload file afterwards.

## The summary body

Three short parts, in this order:

1. **What was reviewed and how** — the head SHA, the sources checked, what was run locally and what was left to CI.
2. **What is good** — the design decisions worth keeping and the parts that verified cleanly.
3. **The findings by weight** — one line each, pointing at the files; then what was not verified.

## When the author pushes fixes

Fetch the new head and read the delta (`git diff <old-sha>..<new-sha>` on the PR branch). For each earlier comment:
resolved → reply in its thread with one line; not resolved → reply with what is still wrong, on the new line;
withdrawn → say so. Replies go per thread
(`gh api repos/<owner>/<repo>/pulls/<n>/comments/<id>/replies -f body=<text>`), never as one summary comment that
makes the author hunt for their threads; a short wrap-up, if any, comes last.

"Resolved" in a reply does not resolve the thread — GitHub keeps it open until someone resolves it explicitly, and
there is no REST or `gh pr` command for that. After confirming a fix, resolve the thread through GraphQL: get the
thread ids (match each thread's first comment `databaseId` against your original comment ids), then resolve the ones
you verified:

```sh
gh api graphql -f query='query { repository(owner: "<owner>", name: "<repo>") { pullRequest(number: <n>) {
  reviewThreads(first: 50) { nodes { id isResolved
    comments(first: 1) { nodes { databaseId } } } } } } }' --jq '...'
gh api graphql -f query='mutation { resolveReviewThread(input: {threadId: "<id>"}) { thread { isResolved } } }'
```

Resolve only what you actually verified — your own new findings and anything the author has not answered stay open.
Verify the states afterwards (the same query) instead of trusting the mutation output.
`scripts/resolve-threads.ts` — run as `bun scripts/resolve-threads.ts <owner/repo> <n> <comment-id>...` — does the
lookup, the mutation and the state re-check in one run (exit code reflects the final states); `--list` prints every
thread's state without touching anything. GraphQL-only: GitHub has no REST endpoint for resolution, so without
GraphQL access the script leaves threads open and says so — resolve in the UI or via an MCP tool.

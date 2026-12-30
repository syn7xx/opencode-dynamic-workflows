# Threads: replies and resolution

Read this before posting any reply or resolving any thread. The mechanics here match what the `code-review-pr`
skill's `references/publishing.md` does on the reviewer's side — this file is the author's half of the same
protocol. `scripts/resolve-threads.sh <owner/repo> <n> <comment-id>...` runs the lookup, the mutation and the state
re-check below in one command (exit code reflects the final states); `--list` prints every thread's state without
touching anything. The calls below are what it does, and the manual path.

## Reply in each thread

One reply per comment thread, through the replies endpoint:

```sh
gh api repos/<owner>/<repo>/pulls/<n>/comments/<comment-id>/replies -f body="<reply>"
```

- Reply in **every** thread — the ones you fixed, the ones you rebuted, the ones you answered. Never collapse the
  round into one summary comment: it makes the reviewer hunt for their own threads, and the unanswered threads stay
  flagged forever. A short wrap-up (what was pushed, what was argued, what was left open) comes last, as a regular
  review or PR comment.
- For long bodies, write the payload to a JSON file and post it with `--input`, so no reply text passes through
  shell interpolation:

  ```json
  { "body": "<one reply>" }
  ```

  ```sh
  gh api repos/<owner>/<repo>/pulls/<n>/comments/<comment-id>/replies --method POST --input <reply.json>
  ```

- Keep replies short: verdict, evidence, commit if any. The thread already holds the finding.

## Resolving threads

- "Resolved" written in a reply does **not** resolve the thread. GitHub keeps it open until someone resolves it
  explicitly, and there is no REST or `gh pr` command for that — GraphQL only.
- Resolve a thread only when its fix is **pushed and verified by you** (the check ran green, the probe passed, the
  cited lines were re-read on the new head). Threads you only answered or disputed stay open: that is the signal
  that the reviewer's move is next, and silently closing them reads as dodging the finding.
- Get the thread ids and map each thread to its finding — the first comment's `databaseId` matches the review
  comment id you replied to:

  ```sh
  gh api graphql -f query='query { repository(owner: "<owner>", name: "<repo>") { pullRequest(number: <n>) {
    reviewThreads(first: 50) { nodes { id isResolved
      comments(first: 1) { nodes { databaseId } } } } } } }' --jq '...'
  ```

- Resolve the threads whose fixes you verified:

  ```sh
  gh api graphql -f query='mutation { resolveReviewThread(input: {threadId: "<id>"}) { thread { isResolved } } }'
  ```

- Verify the states afterwards with the same `reviewThreads` query instead of trusting the mutation output.

## After the round

- Re-fetch the threads once more before you call the round done: a reply may have landed while you worked, and an
  unanswered reply is an open item.
- If the reviewer escalated a dispute you still believe is wrong, re-derive the evidence once more from the primary
  sources (the `code-review-pr` verification ladder) before restating it — a repeated rebuttal without new evidence
  is noise, a rebuttal with a probe or a source citation ends the argument.

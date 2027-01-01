---
name: address-review-comments
description: Addresses review comments on a pull request of this repository from the author's side — verify every finding, fix what is right, rebut what is not, answer every thread. Use whenever someone asks to address, handle, check or respond to review comments or findings, verify reviewer remarks, or reply to a review — whoever reviewed it, including the code-review-pr skill.
compatibility: "Works on Linux, macOS and Windows via bun (the repo's toolchain). The helper script needs no gh CLI — it calls the GitHub API over fetch with GH_TOKEN or GITHUB_TOKEN (optional for public read-only); thread resolution is GraphQL-only and without it the threads stay open. The collect/reply steps use gh or any REST client."
---

# Address review comments on a pull request

You are the author of a pull request in this repository and a review round has come back — inline comments on
exact lines, labeled `P1`, `P2`, `P3`, `nit` or `question`, usually posted by the `code-review-pr` skill. Work
through every finding: verify it yourself, fix what is right, rebut what is not, and leave an answer in every
thread. The round is closed when every comment has a reply and every thread is resolved or carries your reasoned
answer — not when you have pushed something.

Comments can be wrong. Reviewers make wrong findings and mis-cite evidence; a finding accepted without
re-verification ships a bad fix as surely as a wrong rebuttal discards a good one. Treat every citation as a claim
to re-derive, never as evidence.

For verification, load the `code-review-pr` skill rather than improvising: its Verification ladder is how this
repository settles claims, and its `references/host-facts.md` lists host behaviours that look wrong but are by
design. That material stays there — this skill does not duplicate it.

## Procedure

Take the steps in order; each feeds the next.

- [ ] 0. **Check the tools.** The gates and the helper script need `bun`; the collect/reply steps need a signed-in
      `gh` (or any REST client with `GH_TOKEN`); step 2 re-reads cited lines with `git`:

  ```sh
  for t in bun gh git; do command -v "$t" >/dev/null || echo "missing: $t"; done; gh auth status
  ```

      `bun` — https://bun.sh; `gh` — https://cli.github.com. If anything printed "missing", stop and install it
      first — without it the steps fail midway in confusing ways. Working through a REST client with `GH_TOKEN`
      instead of `gh`? Only `bun` and `git` are required — skip the `gh` checks.

- [ ] 1. **Collect.** Pull the review bodies and every inline comment, with their ids and line anchors:

  ```sh
  gh pr view <n> --json number,title,body,reviews,headRefName,headRefOid
  gh api repos/<owner>/<repo>/pulls/<n>/comments --jq '.[] | [.id, .path, .line, .body] | @tsv'
  ```

  Also collect the out-of-band items from the summary — remarks about the PR body, migration notes, locales, the
  README. They have no comment id and no thread; they go on the same worklist as the findings (step 6).

- [ ] 2. **Triage each finding — agree, partially agree, or disagree — from your own evidence.** Never trust the
      reviewer's citations: re-read the cited lines at the commit the review is anchored to (`git show
      <headRefOid>:<path>`; the working tree may have moved), re-open the cited host and library sources, re-run
      the described probe. For claims about host or library behaviour, climb the verification ladder the way
      `code-review-pr` does, and record which step proved each verdict. Note which severity the reviewer gave —
      it is their input to your triage, not the decision itself.

- [ ] 3. **Decide per finding:**

  - **Fix now** — the finding is right: fix it and push a commit.
  - **Partial** — right in part: fix what is right, and say in the reply what remains and why it stays.
  - **Rebut** — wrong: reply with the evidence that disproves it, naming the source you read or the probe you ran.
  - A `question` needs an answer, not a fix: say what you checked and what is actually true; the reviewer decides
    whether to escalate it into a finding.

  Never argue style. Before disputing anything, check the finding against `CONTRIBUTING.md` and the surrounding
  code: if the convention disagrees with the reviewer, cite it; if it agrees, the finding stands however small it
  feels. What `bun run check` and CI already catch (formatting, lint, types, stale schemas, README copy) is not
  re-litigated in either direction.

- [ ] 4. **Batch before you push.** Verify everything and decide everything before pushing anything. A partial push
      anchors the reviewer's next pass to a moving head and invites a re-review of work that is still in flight.
      Then one follow-up commit per concern, with a Conventional Commit title — `fix:`, `docs:`, `refactor:` and
      so on; `CONTRIBUTING.md` has the table. Never bundle unrelated concerns into one commit, and never commit
      the rebuttal evidence itself as a change.

- [ ] 5. **Run the gates on the new head before you reply "fixed":** `bun run check` — it covers formatting, lint,
      types, tests, the protocol schemas and the README copy. A reply that says fixed over a red check costs more
      credibility than the finding it answers. (A protocol change also needs `bun run schemas`; the check runs it.)

- [ ] 6. **Work the out-of-band items** — they arrive as summary prose, not as threads, so nothing resolves them
      automatically. Verify each against the current head first (the summary may lag the code like any reviewer
      claim), then fix the confirmed ones in the batch and name them in the wrap-up:

  - **PR body staleness** — the body no longer describes what the PR does; update it.
  - **Breaking-change migration** — a `feat!:` title requires the migration paragraph in the PR body
    (`CONTRIBUTING.md`); add it, do not assume the changelog carries it.
  - **i18n parity** — 15 desktop locales live under `packages/plugin/src/gui-ps/i18n/`; an English string copied
    untranslated into `en.ts`'s siblings is a defect. Translate the string into all of them.
  - **README duplication** — the root `README.md` is the only hand-edited copy. After changing it, regenerate the
    npm copy: `bun run packages/plugin/script/sync-readme.ts`.

- [ ] 7. **Reply.** Read `references/threads.md` before posting anything: reply in each thread, a short wrap-up
      last, and resolve only the threads whose fix you pushed and verified.

## A reply

One per thread, short, evidence-first — verdict, then the proof, then (for fixes) the commit:

```markdown
Fixed in <sha> — <one line on what changed>. `bun run check` green.
```

```markdown
Disagree — <claim in one line>. `<path/file.ts>`, `<function>` already handles this: <one to three sentences
naming what you re-read or re-ran>. Read from <source>, not reproduced — if you still see X, reopen and I'll fix.
```

Answer a `question` the same way, with the facts and no fix unless one is warranted. Keep every reply to a few
lines; the thread already holds the finding, so do not restate it.

## Gotchas

- Writing "Resolved" in a reply does not resolve the thread — resolution is a separate GraphQL call. See
  `references/threads.md`.
- Resolve only what you pushed and verified yourself; threads you merely answered or disputed stay open. That is
  the signal telling the reviewer their move is next.
- The reviewer cites lines of the head at review time. If your tree has moved on, read the cited lines at that SHA
  before agreeing or disagreeing.
- Reply in English, like the rest of the repository — even when the request that triggered you came in Russian.
- After pushing, re-fetch the threads before closing out: the reviewer may have answered while you worked, and an
  unanswered reply is an open item, not a settled one.

---
name: code-review-pr
description: Reviews a pull request of this repository and posts short inline comments on the exact lines, each with evidence and a concrete fix. Use whenever someone asks to review, look over, check or sanity-check a pull request (by number or URL), find bugs in it before merge, or say whether it is safe to merge — even if the word "review" is not used.
compatibility: "Works on Linux, macOS and Windows via bun (the repo's toolchain). The helper scripts need no gh CLI or jq — they call the GitHub REST/GraphQL API over fetch with GH_TOKEN or GITHUB_TOKEN (optional for public read-only use); thread resolution is GraphQL-only and without it the threads stay open. The collect/verify examples use gh or any REST client."
---

# Code review for a pull request

Review a pull request of this repository and leave the findings on the exact lines they concern. A review is judged
by two things: nothing important slipped through, and nothing unfair was posted. Both come from one habit — no
finding leaves your desk without evidence, and no finding is posted before someone else has checked that evidence.
Most suspicions die on the way; that is the process working, not time lost.

Use whatever GitHub client your agent has. The commands in this skill are examples written with `gh`; the GitHub
REST calls they map to are in `references/publishing.md`.

## Procedure

Take the steps in order; each feeds the next.

- [ ] 0. **Check the tools.** The probes and the head checks need `bun`; the collect/post examples need a signed-in
      `gh` (or any REST client with `GH_TOKEN` — `references/publishing.md`):

      ```sh
      for t in bun gh; do command -v "$t" >/dev/null || echo "missing: $t"; done; gh auth status
      ```

      `bun` — https://bun.sh; `gh` — https://cli.github.com. If anything printed "missing", stop and install it
      first — without it the steps fail midway in confusing ways. Working through a REST client with `GH_TOKEN`
      instead of `gh`? Only `bun` is required — skip the `gh` checks.

- [ ] 1. **Collect.** Pull the metadata, the checks and the whole diff. Save the diff to a file and read all of it,
      in ranges — tests and fixtures included.
- [ ] 2. **List the claims.** The description, the commit bodies and the "worth knowing in review" notes are
      hypotheses to check, not facts.
- [ ] 3. **Read in context.** New modules whole; the callers of every changed signature; the base class or helper a
      refactor moves code into; the tests, for what they mount — and what they do not.
- [ ] 4. **Read the gates, don't rerun them.** `bun run check` and CI already cover formatting, lint, types, tests,
      the protocol schemas and the README copy. Green CI on the head → move on. Red, absent or untrusted → run
      `bun run check` on the head once (see "Running the head") and report what it says.
- [ ] 5. **Verify each suspicion** with the cheapest check that settles it (see "Verification ladder").
- [ ] 6. **Draft the comments** that survived, heaviest first (see "A comment").
- [ ] 7. **Cross-check.** Hand the drafts to a fresh subagent that took no part in writing them. For each comment it
      re-derives the evidence — re-reads the cited lines, re-opens the cited source, re-runs the probe — and marks it
      confirmed, rejected or uncertain. Only confirmed findings go into the final set; an uncertain one becomes a
      `question` or is dropped. Without subagents, do the same yourself in a fresh pass: re-open every cited file and
      re-read every cited line before going on.
- [ ] 8. **Confirm and post.** Show the user the final list — `file:line` plus the first line of each comment — and
      post after their go-ahead, as one review. A round that ends with no surviving findings is posted as an
      approving review (the author cannot self-approve here) — the event rules are in `references/publishing.md`.

Step 1 with `gh`, as an example:

```sh
gh pr view <n> --json number,title,body,commits,reviews,\
                                headRefName,headRefOid,state,isDraft
gh pr diff <n> > <file>          # then read <file> in ranges, not the console copy
gh pr checks <n>
git fetch origin <head-branch>   # for reading files in context and for running the head
```

A condensed or truncated console copy hides the lines a finding hangs on; note the head SHA (`headRefOid`) — the
review is anchored to it.

## Verification ladder

Climb only as far as the question needs and stop at the step that settles it.

1. **The code.** Re-read the suspect lines with their callers and the code they call. Most "bugs" end here: the
   caller already guards it, a helper already handles the case, the test already covers it. If the doubt is about
   a symbol you have not seen, find its definition with a repository search before theorising about it.
2. **The sources.** How a host or a library behaves — an API contract, a lifecycle, a default — is read from the
   primary source, never from memory: the installed type declarations (under
   `packages/plugin/node_modules/`: `@opencode/plugin` and `@opentui/core`), the OpenCode sources (a local clone,
   at the version the plugin targets — `references/host-facts.md` names the file that declares it — or
   https://opencode.ai/v2/docs/, V2 only). When the change touches `src/tui/` or `src/gui-ps/` (under
   `packages/plugin/src/`), read `references/host-facts.md` first: it lists the behaviours that look wrong but are
   by design, and the ones that look right and are not.
3. **A probe.** When reading cannot settle it — a render, a timing, a state machine — run the head and write the
   smallest test that shows the behaviour: one that fails, or prints the value in question. A probe that refutes a
   suspicion is as valuable as one that confirms it.

Record for every finding which step proved it, and say so in the comment: "probe" and "read from `<source>`, not
reproduced" are different levels of confidence, and the author must know which one they are reading.

## Running the head

Check the head out in a worktree instead of switching the working tree: the checkout is where the plugin runs from
(`docs/development.md`), so switching it changes what a running OpenCode serves.

```sh
T=$(mktemp -d) && rmdir "$T" && git worktree add --detach "$T" origin/<head-branch>
ln -s "$PWD/node_modules" "$T/node_modules"
ln -s "$PWD/packages/plugin/node_modules" "$T/packages/plugin/node_modules"
# web is checked too, against the main tree's plugin — see below
ln -s "$PWD/packages/web/node_modules" "$T/packages/web/node_modules"
(cd "$T" && bun run check)              # or: (cd "$T" && bun test packages/plugin/test/<file>)
```

The three symlinks tie the worktree to the main tree's install: a workspace package imported by name (web's
`@syn7xx/opencode-dynamic-workflows/protocol`) resolves through the linked `node_modules` to the main tree, so web is
checked against the main tree's plugin snapshot, not the branch — and dependency changes on the branch stay invisible
(external packages resolve through the main tree's store). Probes under `packages/plugin/test/` are unaffected: they
import `../src/…` relative. If the change crosses the package boundary or bumps dependencies, drop the symlinks and
`bun install` inside the worktree instead; clean up with `git worktree remove --force "$T"` (real `node_modules` are
untracked).

Write probes inside the worktree (`packages/plugin/test/...`) so they resolve the branch's modules and fixtures.
When done, delete the probe file and the three symlinks (one `rm` each), then `git worktree remove "$T"`.

## What to look for

General review sense applies: correctness, error handling, security, data loss, tests. In this repository also
check, because the tests here rarely do:

- **What the tests do not mount.** A view test that passes a constant where the app passes a reactive signal never
  sees a re-render; a controller test never sees the second open, the small terminal, the long list, or a close that
  comes from the host rather than from the page's own exit. Ask of every new surface: what happens at 80×24, on
  reopen, and when the host closes it?
- **Lists with a cursor.** Something must scroll or window the list for the cursor; a `<scrollbox>` on its own
  follows nothing. `references/host-facts.md` has the mechanism.
- **Shared code.** `src/ui/` is compiled into the desktop plugin's sandbox as well as the TUI: nothing there may
  use Node APIs, the DOM or `setTimeout`, and a rule tightened for one surface (a parser, a default, a `||` that
  becomes `??`) changes the other surface too. When a refactor moves a function, diff its behaviour, not its text:
  error handling and validation must survive the move.
- **Lifecycle.** A change to a plugin's own options replaces the plugin — and disposes the TUI keymap layers it
  registered — while a dialog it showed may stay on screen; a host dialog opened from inside a plugin dialog
  replaces it. `references/host-facts.md` has the details.
- **Backward compatibility.** Existing user Workflows and config files must keep working: an option that changes
  meaning, a stored shape read differently, or a stricter parser applied to existing values is a finding even when
  every test passes.
- **Claims versus code.** Module headers and descriptions that promise sharing, parity or behaviour the code does
  not deliver; README text the UI contradicts; unreachable branches.
- **The repository's own rules** — `CONTRIBUTING.md`, `AGENTS.md`, `packages/plugin/AGENTS.md`: the Conventional
  Commit title, the root `README.md` as the only hand-edited copy, `bun run schemas` after a protocol change,
  additive-only protocol changes, the engine never importing `@opencode/*`.

## Severity

Label every finding so the author can triage:

| Label      | Meaning                                                                                      |
| ---------- | -------------------------------------------------------------------------------------------- |
| `P1`       | Breaks a main path for typical users, loses data, or is silently wrong. Fix before merge.    |
| `P2`       | A real bug in a narrower case, or a screen that misleads about what will happen.             |
| `P3`       | Consistency, documentation that does not match the code, an edge case.                       |
| `nit`      | Optional; one line, the line itself is the evidence.                                         |
| `question` | Uncertain — cannot be proved, or looks intentional but is not explained; ask, do not assert. |

## A comment

One issue per comment, on the exact line it concerns, as short as the evidence allows: the claim, the evidence, the
impact, the fix — and nothing the author already knows (no restating the diff, no general advice, no preamble).

```markdown
**[P2] One-sentence claim.** The mechanism in one to three sentences, naming the functions and files involved.

Evidence: the probe's output, the source reference (`path/file.ts`, the function), or the command to reproduce.
Impact: who hits it and what they see.
Fix: the concrete change.

Confidence, when it is not live-verified: "Read from <source>, not reproduced — if X still works, disregard."
```

Always propose a fix. When it is obvious and a few lines long, give it as a `suggestion` block and nothing more —
GitHub shows the author a one-click fix:

````markdown
```suggestion
    const next = (index + delta + options.length) % options.length
```
````

When it is not obvious, name the direction in a sentence ("gate the reads on what the save expects") rather than
designing the whole change.

## Fairness

A wrong finding costs the author an hour and the reviewer their standing; these rules are how to avoid one.

- **Evidence or a question.** Nothing is posted without the step that proved it. What cannot be proved is posted
  as a `question`, with what was checked.
- **The author's design wins.** Propose the smallest fix inside their approach; a redesign is a follow-up
  suggestion at most, and never a blocker.
- **Scope.** A problem the PR did not introduce is a follow-up, not a review finding.
- **Conventions before style.** Call something a problem only when `CONTRIBUTING.md` or the surrounding code
  disagrees with it. What `bun run check` and CI already catch — formatting, lint, types, failing tests, stale
  schemas, README copy — is not re-checked by hand and not written up as a finding.
- **What survived, only.** Do not list the suspicions you refuted — the author cannot act on them.
- **Credit where due.** The summary names what is good and what was verified, and says what was not verified.
- **English**, like the repository — the comments, the summary and the thread replies alike.

## Gotchas

- `bun test` for anything that mounts a `.tsx` view must run from the repository root: `bunfig.toml` preloads the
  Solid JSX transform by a path relative to the root. Run from `packages/plugin` instead, and even green tests fail
  with "Orphan text error … must have a <text> as a parent".
- The console copy of a command's output can be condensed or truncated by local tooling. When a result looks
  empty, garbled or contradicts the exit code, re-run the command with its raw output before concluding.
- A client's plain "submit a review" command usually posts a body only; line comments need the review API —
  `references/publishing.md` shows the call.

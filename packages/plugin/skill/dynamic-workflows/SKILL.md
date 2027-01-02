---
name: dynamic-workflows
description: How to write a Workflow for the `workflow` / `workflow_inline` tools — the defineWorkflow API, typed Units, pipeline vs parallel, questions, resume, quality patterns and worked examples. Load before writing a Workflow script.
---

# Writing a Workflow

A Workflow is a TypeScript module that fans work out to subagents and combines their results with ordinary code.
Each `agent()` call is one **Unit**: a fresh OpenCode session that runs one subagent on one prompt. The script is
where you encode the structure of the work — what fans out, what verifies, what synthesizes — so the control flow
is deterministic and the models do only the parts that need a model.

Reach for one when the work is **broad** (cover many files, areas or sources in parallel), needs **confidence**
(independent attempts, adversarial checks before you commit), or is **bigger than one context** (audits,
migrations, sweeps). Often the best move is hybrid: scout inline first (list the files, read the diff, find the
work-list), then write a Workflow that pipelines over it.

Common single-phase shapes, which you can chain across turns (read each result before designing the next):

- **Understand** — parallel readers over subsystems → one structured map
- **Design** — N independent approaches → judges → synthesis from the winner
- **Review** — dimensions → find → adversarially verify each finding
- **Research** — multi-angle sweep → deep-read → synthesize
- **Migrate** — discover sites → change each → verify

## The module

```ts
import { defineWorkflow, z } from "@syn7xx/opencode-dynamic-workflows/workflow"

export default defineWorkflow({
  meta: {
    name: "review-changes", // the key once saved (a folder adds a prefix: team:review-changes)
    description: "Review changed files, verify each finding",
    whenToUse: "Before committing a change", // optional; shown when Workflows are listed
    phases: [{ title: "review" }, { title: "verify" }], // optional; one per phase title you use
    args: z.object({ files: z.array(z.string()).min(1) }), // optional; validated before any Unit starts
  },
  async run({ agent, pipeline, parallel, collect, phase, log, args }) {
    // …
    return {/* whatever the caller should get back */}
  },
})
```

- It is real TypeScript (types, generics, `import type` all fine), run by Bun. Import only the authoring module
  and Node/Bun built-ins; an inline script cannot import relative files (a saved one can).
- `meta` is ordinary code — constants and computed values are fine.
- Declare `meta.phases` when you know them: progress then shows the whole plan, with the unreached phases queued.
  Titles are matched exactly against `phase()` calls and `agent({ phase })`.
- `args` arrive in `run` already parsed by `meta.args`. An object whose fields all have defaults also runs with no
  args. Pass arrays and objects as JSON values in the tool call, not as JSON strings.
- Whatever `run` returns is the Workflow's result (the tool shows it to you). Return compact, structured data.

## The context

| Member                                   | Behaviour                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `agent(prompt, opts?)`                   | One Unit. Resolves to the final text, or — with `schema` — to the validated value. A failed Unit resolves to **`null`** and is added to `errors`; it never throws. With `{ receipts: true }` it resolves to `{ value, unitId, toolCalls }` instead (see below). With `{ keepSession: true }` it resolves to a handle with `sessionID` and `ask()` — a conversation (see below). |
| `pipeline(items, ...stages)`             | Each item runs through all stages on its own, with **no barrier** between items. Stages get `(previous, item, index)`. A stage that throws turns that item into `null` and skips its later stages.                                                                                                                                                                              |
| `parallel(thunks)`                       | Runs `() => Promise` thunks concurrently and waits for all — a **barrier**. A thunk that throws becomes `null`; the call never rejects.                                                                                                                                                                                                                                         |
| `collect(xs)`                            | Drops the `null`s, with the narrowed type.                                                                                                                                                                                                                                                                                                                                      |
| `errors`                                 | Every dropped Unit so far: `{ unit, prompt, subagent, error }`.                                                                                                                                                                                                                                                                                                                 |
| `phase(title)`, `log(message)`           | Progress. `log` lines are what the person reads while it runs.                                                                                                                                                                                                                                                                                                                  |
| `ask(questions, { fallback, graceMs? })` | Asks the person (see below). An option marked `recommended: true` is shown first with a label, and can be auto-answered after the user's `askGraceMinutes`.                                                                                                                                                                                                                     |
| `budget`                                 | `{ total, spent(), remaining() }` in output tokens for this Run.                                                                                                                                                                                                                                                                                                                |
| `signal`                                 | The Run's `AbortSignal`.                                                                                                                                                                                                                                                                                                                                                        |
| `model`                                  | The launching session's model (`"provider/model#variant"`), or `null` for a headless/synthetic caller. What `agent(…, { model: "inherit" })` and a bare `effort` inherit.                                                                                                                                                                                                       |
| `$`, `file`, `fetch`                     | Shell, files and HTTP, confined to the project (see below).                                                                                                                                                                                                                                                                                                                     |
| `workflow(name, args?)`                  | Run a **saved** Workflow as one step of this Run and get its result (see below).                                                                                                                                                                                                                                                                                                |
| `worktrees()`                            | The worktrees kept by `worktree: true` Units that changed files.                                                                                                                                                                                                                                                                                                                |

### `agent()` options

| Option                         | Use                                                                                                                                                                                                                                                                        |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schema`                       | A zod schema (`z`), or a plain JSON Schema object → a typed, validated result. Use an **object** at the root.                                                                                                                                                              |
| `label`                        | The Unit's name in progress and in its session title. Always set it inside `pipeline`/`parallel` (`label: file`).                                                                                                                                                          |
| `phase`                        | Put this Unit in a phase explicitly. Use it inside `pipeline`/`parallel`: the global `phase()` changes under concurrent stages.                                                                                                                                            |
| `subagent` (alias `agentType`) | Which subagent runs the Unit. Default `general`; `explore` is a fast read-only one — use it for readers and verifiers.                                                                                                                                                     |
| `model`                        | `"provider/model"` or `"provider/model#variant"`, or `"inherit"` for the launching session's model. Omit to use the subagent's model. Set it only when a stage clearly needs a different model.                                                                            |
| `effort`                       | The reasoning variant (e.g. `"low"`, `"high"`). With `model` it sets that model's variant; **without** `model` the Unit inherits the caller's model (`ctx.model`) at that effort. Only a caller with no model at all (headless/synthetic) ignores it, with a Run log line. |
| `retries`                      | Repair turns for a typed Unit (default 2).                                                                                                                                                                                                                                 |
| `timeoutMs`                    | A deadline for this Unit. There is none by default.                                                                                                                                                                                                                        |
| `permissions`                  | Rules for this Unit's session, e.g. `[{ action: "edit", resource: "*", effect: "deny" }]`.                                                                                                                                                                                 |
| `isolation`                    | `"worktree"`: run the Unit in a fresh git worktree — for Units that **edit files in parallel** (see below).                                                                                                                                                                |
| `isolation`                    | Narrow THIS Unit's access below the Workflow (`{ skills?, subagents?, mcp? }`). Intersected, never replaces: a Unit can tighten, never widen. Use when one Unit legitimately needs fewer skills/subagents/MCP servers than the rest.                                       |
| `location`                     | Run the Unit in a directory you prepared yourself.                                                                                                                                                                                                                         |
| `session`                      | Send this turn into an existing session (`handle.sessionID`) — a follow-up, not a new Unit session. Refuses `subagent`, `model`, `effort`, `location`, `isolation`, `permissions`.                                                                                         |

`{ receipts: true }` and `{ keepSession: true }` are separate flags, not `AgentOpts` members (see "Asserting what a
Unit did" and "Continuing a Unit").

### Continuing a Unit — a review → fix loop

Every `agent()` call starts a fresh session, so a second reviewer knows nothing the first one learned. When a stage
should come **back to the same conversation** — re-checking its own findings, applying fixes it proposed, iterating
until clean — keep the session:

```ts
let review = await agent("Review the diff. List every issue you find.", {
  label: "reviewer",
  schema: Findings,
  keepSession: true,
})

for (let round = 0; round < 3 && (review.value?.issues.length ?? 0) > 0; round++) {
  await agent(`Fix exactly these:\n${JSON.stringify(review.value.issues)}`, { label: `fix-${round}` })
  review = await review.ask("Re-check your previous findings against the fixes you just made.", {
    schema: Findings,
  })
}
await review.close()
```

The second turn runs in the **same session**, so it sees its own earlier transcript and tool results (the files it
already read) and reuses the prompt cache. What that buys: it does not re-read the repo, and it converges instead of
re-deciding from scratch.

Rules worth knowing:

- **It is still a new Unit.** Each turn gets its own `unitId`, ordinal and prompt, is journaled and replayed like any
  other Unit, and appears in the UI as its own row — the surfaces key a Unit by `unitId`, never by session, so the
  earlier turn stays `succeeded` while the next one runs. Two Units sharing a `sessionID` are two turns of one
  conversation. So limits, budget, errors and resume all work unchanged.
- **The session decides once.** `subagent`/`agentType`, `model`, `effort`, `location`, `isolation` and `permissions`
  are fixed at create time; the host's `prompt` takes a session id and text. Passing one on a turn is an **error**
  (a failed Unit with a legible message, not a silent ignore) — start a new Unit instead.
- **Per-turn options do work:** `schema`, `retries`, `timeoutMs`, `label`, `phase`. A text turn followed by a typed
  turn on the same session is fine, and normal for this loop.
- **One turn at a time.** Never `Promise.all` over `ask()` (or two `agent(…, { session })` calls on one id): the
  second is refused. Conversations are sequential by nature.
- **Usage is per turn.** A continuation's Unit reports what that turn spent, not the session's lifetime total, so
  budgets stay meaningful.
- **Report only what this turn did.** `toolCalls` on a continuation's receipt are the calls of that turn, not the whole
  conversation's — so an assertion reads the evidence of the step it is checking.
- **A conversation still needs a budget.** A loop that never converges is a real failure mode; bound the rounds
  (`for (let i = 0; i < 3 …)`) rather than trusting the loop to end.
- **Usage and evidence are per turn.** A continuation's Unit reports what that turn spent and the tool calls that turn
  made, not the session's lifetime totals, so budgets and receipts stay meaningful across a long conversation.
- `close()` is optional: an idle kept session runs nothing, and the Run's cleanup owns its retention. `close()` marks
  the conversation ended (a later turn on it fails) and interrupts the session.
- **The transcript shows this turn.** A continued Unit's transcript view is sliced at its own prompt (the engine opens
  each turn with it), so a review loop reads as three separate turns instead of one long log; "show whole conversation"
  reveals the rest. Related: a turn whose own extent cannot be measured — the session transcript is unreadable when the
  turn starts — **fails** rather than reporting the previous turn's text as its answer.

`agent(prompt, { session })` is the same thing without a handle — useful when you thread the id through your own state.

### Typed Units

With `schema`, the Unit gets a `workflow_result` tool whose input is your schema. Every call is validated, so the
model fixes a bad call in the same turn. If it answers in prose instead, the engine accepts JSON in the reply
when it validates, then sends up to `retries` repair turns in the **same session**, then tries one extraction
call; if all fail the Unit is `null`. So:

- Prefer typed Units between stages. Later stages then receive discrete fields (claims with their sources,
  verdicts with evidence) instead of prose they must re-parse — prose between stages is where pipelines lose
  their citations.
- Keep schemas small and concrete; use `.describe()` on fields whose meaning is not obvious.
- Put the instruction for the _work_ in the prompt; the engine adds the instruction to submit the result.

### Asserting what a Unit did

A Unit's answer is its own account of its work; a receipt is the engine's record of it. `agent(…, { receipts: true })`
resolves to `{ value, unitId, toolCalls }`: `value` is exactly what `agent()` returns without `receipts`, and
`toolCalls` is the tool calls the Unit's session made — `{ name, input, output, successful }`, clipped to 4 000
characters each — so a script can assert on evidence instead of prose. Engine tools (`workflow_result`,
`workflow_question`) are in the list too:

```ts
const receipt = await agent("Create src/notes.txt containing exactly: migrated", {
  label: "migrate",
  receipts: true,
})
const calls = await receipt.toolCalls
if (!calls.some((call) => call.name === "write" && call.successful))
  throw new Error(`the file was never written: ${receipt.value}`)
```

`toolCalls` starts the transcript read at the property access — not at resolve time; what you await is a promise — and
memoizes it, so a receipt you never read costs nothing; it is `[]` for a Unit that ran no tools, or that never had a
session to read. A Unit that failed still reports what it did — `value` is `null`, the calls are the evidence. And
because a receipt is never `null`, `collect()` around a fan-out of receipts keeps failed Units — filter on `value`. For
a Unit that ran in this Run, a session that cannot be read throws rather than looking empty, so the check above never
passes on a read failure. For a Unit **replayed on resume** — a replayed failure and a resume of a resume included —
the receipt reads the session the original Run recorded, so a resumed Run can vouch for the earlier Run's work. `[]`
there means the Unit ran no tools **or** the evidence is _unknown_: the session may be gone (deleted, another machine,
a reset database), unreadable, or absent because the Unit failed before creating one; it falls back to `[]` instead of
failing, and the Run log records the unknown. Two things follow: a resumed Run may now fail an assertion that quietly
passed on `[]` — that is the point — and `[]` on a replayed Unit is still not proof of innocence, so a safety check
that must never be skipped belongs on a Run that actually ran the Unit.

`successful` means the call **finished** (`status: "completed"`, no error), not that it succeeded: a `shell` call that
exits non-zero is still a finished call. `output` is the host's raw result with nothing added, so you may or may not be
able to read a failure from it — when it matters, assert on the command's **effect** (a file the Unit wrote, a `ctx.$`
check). `name` is the tool's own id (the check above matches `write`, the tool the repo's live test exercises) — assert
on the id you expect the Unit to use. `input` is the call input rendered as JSON, possibly partial while streaming, and
clipped — so not always parseable. Write `receipts: true` inline (or on an `as const` object): a plain `boolean`
variable does not select the receipt overload and is a type error. A returned receipt is journaled as
`{ value, unitId }` — `toolCalls` is not enumerable, so serializing it never reads the transcript, and `{ ...receipt }`
drops it silently (`{ ...receipt, toolCalls: await receipt.toolCalls }` if you need a plain object).

### Writing Unit prompts

A Unit starts with **none of your context**: not the conversation, not what you scouted. Put everything it needs in
the prompt — the task, the exact files or items, the question to answer, what "done" looks like. Its final answer
is data for your script, not a message to a person. Tell reviewers and researchers to report only (not to fix,
not to ask).

### Questions to the person

```ts
const [[depth]] = await ask(
  {
    header: "Depth",
    prompt: "How deep?",
    options: [
      { label: "Quick", description: "3 areas" },
      { label: "Thorough", description: "8 areas" },
    ],
  },
  { fallback: [["Quick"]] },
)
```

`fallback` is required: it answers at once when nobody is watching, so a Run never hangs. Add `graceMs` to hand
the question to the fallback after a wait; without it the question waits for an answer. `multiple: true` allows
several labels, `custom: true` allows free text. Ask only what arguments could not have told you in advance —
typically a choice that depends on what an earlier phase found.

An option may set `recommended: true`: it is shown first on every surface and labelled as recommended. When the
user has configured `askGraceMinutes` (a plugin setting, minutes), a single-choice question with exactly one
recommended option is answered with that option's label after the grace period; two or more recommended options
disable that auto-answer and the declared `fallback` (or `graceMs`) is used instead. Only mark options that are
safe to apply without a person in the loop.

A Unit's model can also ask the person. Inside a Unit the native `question` tool is replaced by the engine's
`workflow_question` tool, which routes the call to the Run's broker so it reaches whatever surface is watching
(the TUI, the web app, or any RPC client) instead of a native form; headless, the Unit is told nobody is
available and proceeds. The grace deadline (`meta.interaction.graceMs`, else the plugin's `askGraceMinutes`)
applies to these questions too: when it expires, the Unit is told nobody is available and proceeds.

### Capabilities

```ts
const diff = await $`git diff ${base} -- ${file}` // tagged template: values are shell-quoted
const status = await $("git status --short", { timeoutMs: 30_000 })
if (diff.exitCode !== 0) throw new Error(diff.stderr)
const text = await file.read("README.md") // project files only
await file.write(".opencode/reports/out.md", report)
```

Use them to gather facts cheaply before spending Units, and to write outputs. Paths may not leave the project.
Shell commands stop when the Run stops (default timeout 120 s).

### Composing saved Workflows

```ts
const review = await workflow("review-diff", { base: "main" }) // a saved Workflow, by key
```

The child shares this Run's concurrency cap, budget, errors and stop signal; its Units and phases appear as
`review-diff › …`. Its args are validated against its own `meta.args` (a bad call throws — catch it if you want to
continue). One level only. Use it to build a larger process out of Workflows that already work on their own.

### Units that edit files in parallel

Parallel Units editing the same checkout overwrite each other. Give each its own worktree:

```ts
const results = await pipeline(modules, (m) =>
  agent(`Migrate ${m} to the new API. Commit your change with a clear message.`, { label: m, worktree: true }),
)
for (const tree of worktrees()) log(`review and merge: ${tree.branch} (${tree.directory})`)
```

A worktree is removed when its Unit changed nothing; otherwise it is kept and listed by `worktrees()` so the
script (or the person) can merge it — e.g. a final Unit, or `$\`git merge ${branch}\``. Worktrees cost setup time
and disk: use them only for Units that write. The plugin must be active in the worktree, so it has to be
configured in a committed `opencode.json` (or globally); otherwise those Units fail with a clear message.

## Isolating what a Unit may use

A Unit sees whatever skills, subagents, and MCP servers the surrounding OpenCode config exposes. When a Workflow must
run predictably — regardless of what else is installed locally — declare `meta.isolation`: a **deny-by-default
allow-list** on three independent axes. A name not listed cannot be used by any Unit of the Run.

```ts
import { defineWorkflow } from "@syn7xx/opencode-dynamic-workflows/workflow"

export default defineWorkflow({
  meta: {
    name: "audit",
    description: "Read-only audit that cannot touch the delivery toolchain",
    isolation: { skills: ["code-markup"], subagents: ["explore"], mcp: ["playwright"] },
  },
  async run({ agent }) {
    await agent("audit the repo", { subagent: "explore" })
  },
})
```

- Each axis is independent: **omit** a field to leave that axis unrestricted; `[]` allows nothing on it.
- A Unit naming a subagent outside `isolation.subagents` fails **before a session is created**, with a clear message —
  a misconfiguration surfaces immediately, not as a denied tool mid-turn.
- MCP is enforced twice: the disallowed servers' tools are **hidden** from the Unit's toolset (the model never sees
  them) and, as a second layer, denied by name if the model invents one.

**Narrow-only, three levels.** Every level is intersected (`meta ∩ unit ∩ caller`), so nothing can widen
anything else:

| Level    | Where                                                        | When to use                                                                  |
| -------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| Imported | `import manifest from "./workflows.json"` → `meta.isolation` | the policy lives in a JSON file you import; the plugin reads no files itself |
| Workflow | `meta.isolation`                                             | the default for the whole Run — declare it here                              |
| Unit     | `agent(prompt, { isolation })`                               | one Unit legitimately needs fewer skills/subagents/MCP than the rest         |
| Caller   | `workflow({ isolation })`                                    | an ad-hoc bound for a Workflow that declares nothing                         |

A policy kept in a JSON file (e.g. `workflows/workflows.json`) is imported, not read by the plugin:

```ts
// workflows/audit.ts — the policy is inlined from the imported JSON by the bundler
import manifest from "./workflows.json"
// meta: { …, isolation: manifest.workflows.audit.isolation }
```

Tighten a single Unit when it needs a smaller surface than the Workflow:

```ts
await agent("review only", { subagent: "explore", isolation: { mcp: [] } })
```

`withIsolation(ctx, policy)` returns a view whose `agent` carries the narrower policy — sugar over the Unit `isolation` for a region
where many Units share a tighter policy:

```ts
import { withIsolation } from "@syn7xx/opencode-dynamic-workflows/workflow"

async run(ctx) {
  const viewing = withIsolation(ctx, { mcp: ["playwright"] })
  await viewing.agent("look, don't touch")
}
```

It is **not a security boundary**: `parallel`/`pipeline` thunks close over whatever `ctx` is in scope, so a thunk
that calls the original `ctx.agent` bypasses the view. Use the Unit `isolation` option when a Unit must be provably narrowed.

Guidance: put the Run-wide bound in `meta.isolation` (one place, easy to review); reach for the Unit `isolation` only when a
Unit genuinely differs. Do not use permissions for isolation — a `permissions` rule can `allow` but cannot narrow
what `meta.isolation` already permits.

## pipeline by default

Default to `pipeline`. Use a barrier only when a stage needs cross-item context from _all_ results of the previous
stage:

- dedup or merge across the full set before expensive work,
- stop early when the total is zero,
- a prompt that compares against "the other findings".

A barrier is not justified by "I need to map/filter first" (do it inside a stage) or "the stages are
conceptually separate" (that is what `pipeline` models). The smell:

```ts
const a = await parallel(xs.map((x) => () => agent(find(x))))
const b = a.filter(Boolean).flatMap(split) // no cross-item dependency…
const c = await parallel(b.map((y) => () => agent(verify(y)))) // …so this barrier only wastes time
```

Rewrite it as `pipeline(xs, (x) => agent(find(x)), (found) => parallel(split(found).map(…)))`: each item verifies
as soon as its own finding is ready. Wall-clock becomes the slowest single chain, not the sum of the slowest per
stage.

The canonical review:

```ts
const results = await pipeline(
  DIMENSIONS,
  (d) => agent(d.prompt, { label: `review:${d.key}`, phase: "review", subagent: "explore", schema: Findings }),
  (review, d) =>
    review &&
    parallel(
      review.findings.map(
        (f) => () =>
          agent(`Adversarially verify against the code. Default to holds=false if unsure.\n${JSON.stringify(f)}`, {
            label: `verify:${f.file}`,
            phase: "verify",
            subagent: "explore",
            schema: Verdict,
          }).then((v) => ({ ...f, dimension: d.key, verdict: v })),
      ),
    ),
)
const confirmed = collect(results)
  .flat()
  .filter((f) => f.verdict?.holds)
```

A barrier that _is_ correct — dedup across every finding before verification:

```ts
const all = collect(await parallel(FINDERS.map((f) => () => agent(f.prompt, { phase: "find", schema: Bugs }))))
const unique = dedupeByFileAndLine(all.flatMap((r) => r.bugs)) // genuinely needs all of them
const verdicts = await parallel(unique.map((b) => () => agent(verifyPrompt(b), { phase: "verify", schema: Verdict })))
```

## Loops and budgets

```ts
let draft: string = first // type the loop variable as string, not string | null
for (let round = 0; round < 4; round++) {
  const critique = await agent(`Critique:\n${draft}`, { schema: Critique })
  if (!critique || critique.score >= 8) break
  const revised = await agent(`Revise to fix:\n${critique.issues.join("\n")}\n\n${draft}`)
  if (!revised) break
  draft = revised
}
```

`meta.budget: 200_000` is advisory: read `budget.remaining()` to scale depth. `meta.budget: { tokens: 200_000,
hard: true }` stops the Run once it is spent. Guard budget loops on `budget.total` — with no budget,
`remaining()` is `Infinity`:

```ts
while (budget.total !== null && budget.remaining() > 50_000) {
  /* another round */
}
```

Limits stop runaway scripts with a clear error: 1000 Units per Run, 4096 items per `parallel`/`pipeline` call,
250 model requests per Unit (`meta.limits` to change). At most 5 Units of a Run run at once (the plugin option
`maxConcurrentUnits`; `meta.concurrency` can lower it), and at most 5 Runs execute at once; extra ones queue.

## Quality patterns

Pick by task and compose freely:

- **Adversarial verify** — N independent skeptics per finding, each told to refute; keep it only if a majority
  cannot. Stops plausible-but-wrong findings.
- **Perspective-diverse verify** — give each verifier a distinct lens (correctness, security, does it reproduce)
  instead of N identical refuters.
- **Model diversity** — the same task on two different models (`model:`), then a judge. Independent errors are
  less correlated across models than across samples of one model.
- **Judge panel** — N attempts from different angles, parallel judges score them, synthesize from the winner and
  graft the best ideas from the others.
- **Loop until dry** — for unknown-size discovery, keep finding until K consecutive rounds add nothing new. Dedup
  against everything _seen_, not only what was confirmed, or rejected findings return every round.
- **Multi-modal sweep** — searchers that look in different ways (by file, by content, by history); each is blind
  to what the others find.
- **Completeness critic** — a last Unit asks "what is missing: an angle not run, a claim unverified, a source
  unread?" Its answer is the next round of work.
- **No silent caps** — if you bound coverage (top N, sampling, no retry), `log()` what was dropped.

Scale to what was asked: "find any bugs" → a few finders and single verification; "audit thoroughly" → a larger
finder pool, 3–5 verifiers per finding, a synthesis stage.

## Running what you wrote

- `workflow_inline({ source, args })` runs a script you just wrote; the person approves inline code before it runs.
- `workflow_inline({ source, save: "team/review" })` saves it as a durable Workflow (`.opencode/workflows/team/review.ts`)
  instead; the person approves the save the same way. Its key is `team:<meta.name>`; `workflow({ name: key, args })` then runs it without approval, and the key
  (with `/` for `:`) becomes a command. `workflow({ list: true })` shows the saved ones.
- Omitting `background` follows the plugin's `startMode` option — background by default: the call returns at once
  with a run id; when the Run ends, a notification with its summary and a result preview arrives in your session
  (unless the notify option is off) — continue other work meanwhile instead of polling. An explicit
  `background: true/false` overrides the option. (`workflow({ status })` / `workflow({ result })` are there when
  you need them earlier.)
- Durable Workflows can import their own relative files and are the right home for anything run twice.

## Resume

`workflow({ resume: runId })` re-runs the Workflow from its journal: Units are matched **by start order and
prompt**. Every Unit whose prompt is unchanged returns its recorded result at once, answers to `ask` are replayed,
and from the first changed prompt onward everything runs live. Keep prompts deterministic — a timestamp or random
value in a prompt makes resume re-run it. Units that failed are re-run.

## Worked example — every Unit typed, two models, verify before reporting

```ts
import { defineWorkflow, z } from "@syn7xx/opencode-dynamic-workflows/workflow"

const Plan = z.object({
  areas: z.array(z.object({ name: z.string(), files: z.array(z.string()).min(1), question: z.string() })).max(4),
})
const Findings = z.object({
  findings: z.array(z.object({ file: z.string(), line: z.number().int().nullable(), claim: z.string() })).max(5),
})
const Verified = z.object({
  verdicts: z.array(z.object({ claim: z.string(), holds: z.boolean(), evidence: z.string() })),
})
const Report = z.object({
  summary: z.string(),
  risks: z.array(z.object({ title: z.string(), file: z.string(), fix: z.string() })).max(5),
})

export default defineWorkflow({
  meta: {
    name: "code-audit",
    description: "Plan areas, investigate each, verify every finding against the code, report",
    phases: [{ title: "plan" }, { title: "investigate → verify" }, { title: "report" }],
    args: z.object({ root: z.string().default("src") }).default({ root: "src" }),
    permissions: [{ action: "edit", resource: "*", effect: "deny" }], // auditors read, never write
  },
  async run({ agent, pipeline, collect, phase, log, $, args }) {
    phase("plan")
    const files = (await $`git ls-files ${args.root}`).stdout
    const plan = await agent(
      `Plan a correctness audit of these files. Pick up to 4 areas, each with its files and one sharp question.\n${files}`,
      { label: "planner", schema: Plan },
    )
    if (!plan) throw new Error("planning failed")

    phase("investigate → verify")
    const verified = collect(
      await pipeline(
        plan.areas,
        (area) =>
          agent(
            `Read ${area.files.join(", ")} and answer: ${area.question}. Report concrete findings with file and line only.`,
            { label: `investigate:${area.name}`, subagent: "explore", schema: Findings },
          ),
        // A different `model:` here makes the verifier independent of the investigator (model diversity).
        (found, area) =>
          found &&
          agent(
            `Check each finding against the actual code; it holds only if the code really does that.\n${JSON.stringify(found.findings)}`,
            { label: `verify:${area.name}`, subagent: "explore", schema: Verified },
          ),
      ),
    )
    const upheld = verified.flatMap((v) => v.verdicts.filter((x) => x.holds))
    log(`${upheld.length} finding(s) upheld`)

    phase("report")
    return agent(`Write the audit report from these verified findings:\n${JSON.stringify(upheld)}`, {
      label: "report",
      schema: Report,
    })
  },
})
```

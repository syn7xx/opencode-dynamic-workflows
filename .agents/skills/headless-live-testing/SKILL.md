---
name: headless-live-testing
description: Writes and runs this plugin's live tests against a real headless `opencode serve` and triages failures by symptom. Use when a live test fails or must be written or changed, a run prints `RPC is unavailable` or `provider.no-route`, a `session.wait` hangs, an `opencode serve` is left behind, or an engine, host-adapter, service or Gateway change needs verifying on a real OpenCode before a pull request.
compatibility: "Needs `bun` and the OpenCode CLI (2.1.0+) on `PATH`; the live suites need a signed-in model provider, `WF_LIVE_FAKE=1` runs the smoke suite without any account. Linux and macOS."
---

# Headless live testing

Live tests drive this plugin on a real headless `opencode serve` — the only place where the engine, the host
adapter (`src/host/`), the service layer and the Gateway (HTTP + SSE) meet a real host. The discipline this skill
enforces: **separate the environment from the code before reading any code.** Most live failures are properties of
the environment or the host, not of the branch — a lazily loaded plugin, a `#variant` inside a model id, a stalled
provider, a test written against a default the run did not use.

Not covered here: the TUI bundle (`dist/tui.js`) and the desktop panel (`gui/init.js`) — they are verified in a
running application after `build:tui` / `build:gui-ps`, never headless.

## Procedure

Take the steps in order; each narrows the search.

- [ ] 0. **Prepare the worktree and the tools.** Working in a worktree — copy the plan into it (plans live outside
      git) and run `bun install` at the worktree root first: subagents have no network. Then verify the tools — a
      missing one makes the suites fail in confusing ways:

      ```sh
      for t in bun opencode git; do command -v "$t" >/dev/null || echo "missing: $t"; done; opencode --version
      ```

      `bun` — https://bun.sh; `opencode` — `npm install -g @opencode/cli` (2.1.0+ required, verified on 2.7.x);
      `git` — the system package. If anything printed "missing", stop and install it first.

- [ ] 1. **Run the smoke suite first**, from the repository root: `bun run verify:live:smoke`. Green — the
      environment is up, go on. Red — the environment or the account is the problem; fix it before touching the
      branch or a test. `WF_LIVE_FAKE=1` runs it without any provider account.
- [ ] 2. **Read the failure timing.** A failure within milliseconds means the thing never started — environment
      (the plugin had not loaded, a wrong cwd or config, an unresolvable model id). Seconds of real work before the
      failure, or a hang — the code or the provider. This one bit of data halves the search space.
- [ ] 3. **Decompose by layer** before opening any upstream source:

  | Layer                              | Question                                            | Where it is answered                                                            |
  | ---------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------- |
  | The host's own SDK/HTTP, no plugin | Does the raw host API behave as the test assumes?   | A probe against a bare serve, the installed type declarations, the host sources |
  | The engine in the host             | Does the plugin do the right thing on a real serve? | The live suites (`bun run verify:live`) — headless                              |
  | GUI (TUI / desktop)                | Does the surface render and react?                  | Only in a running app after `build:tui` / `build:gui-ps` — never headless       |

  Start at the layer the symptom lives in. Reading upstream sources before this decomposition is how an hour
  disappears.

- [ ] 4. **Write or fix the test** on the harness (next section).
- [ ] 5. **Diagnose by symptom** — find the row in `references/triage.md`, do what it says, confirm the cause. One
      run should land on the cause; if it does not, re-read the timing from step 2 before the next run.
- [ ] 6. **Clean up.** `server.stop()` in `afterAll`; with `WF_LIVE_KEEP=1` the run root stays for inspection —
      remove it when done. Nothing of yours may outlive the run (see "Isolation" for what you may kill).

## Writing a live test

The harness is `packages/plugin/test/live/harness.ts`. The model comes from `WF_LIVE_MODEL`; never hardcode a
provider or a model inside a test.

- `startLive()` in `beforeAll`, then `warmUp(server)` — the first statements of the hook. Serve 2.7.0 loads config
  plugins lazily, on the first session activity: until the warm-up turn completes, every workflow RPC answers
  `RPC is unavailable`. `warmUp` is bounded throughout and fails with the cause, not the suite timeout.
- **Pin every option an assertion depends on** in `startLive({ pluginOptions: { … } })` — never assert against a
  default. A flipped default turns a test green for the wrong reason or red without a cause; the classic is waiting
  for a summary while `startMode` quietly defaults to `background` and the run answers "Started … in the
  background".
- Waiting for a Run: `untilRun(server, runId, succeeded, ms)` — it fails fast, throwing with the run's own error
  and the units' `run.errors` the moment the run ends wrong, instead of burning the whole budget. Waiting for
  anything else (a file, a listing, a log line): `until(check, ms)`.
- Driver moves: `drive(server, text)` — one bounded session turn, returning the transcript.
- When a test fails, dump the evidence before touching code: the unit's transcript via
  `server.client.session.context({ sessionID })` and `server.logs()`.
- A new `*.live.ts` file joins the `verify:live` list in the root `package.json` — a file the gate does not list
  does not run.

Skeleton (a real one is `packages/plugin/test/live/core.live.ts`):

```ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test"

import { startLive, succeeded, untilRun, warmUp, type LiveServer } from "./harness"

let server: LiveServer
beforeAll(async () => {
  server = await startLive({ pluginOptions: { startMode: "sync" } }) // pin what the assertions depend on
  await warmUp(server)
})
afterAll(async () => {
  await server?.stop()
})

describe("live: <subject>", () => {
  test("<behaviour>", async () => {
    // arrange the fixture, start the Run, take its `runId`
    const run = await untilRun(server, runId, succeeded, 180_000)
    // assert on `run` — status, units, errors
  })
})
```

## Isolation

What the harness guarantees, and the lines around it.

- Every `startLive()` raises a **private serve**: a throwaway root under `$TMPDIR/opencode/wf-live-<random>`
  holding the project, the database and the cache/state dirs, plus its own config home where the machine's global
  `opencode.json` is copied **without** the `plugins` block — a machine-installed copy of this plugin never loads
  beside the one under test. The serve runs with `--print-logs` and Basic auth `opencode:<password>`; the client
  and the password come from the harness.
- `WF_LIVE_KEEP=1` leaves the run root in place after `stop()` for inspection (`project/opencode.json`,
  `opencode.db`) — clean it up yourself when done.
- Allowed: everything inside your own `wf-live-*` root.
- Not allowed:
  - touching any other file under `$TMPDIR/opencode` — other runs and other tools keep their scratch there;
  - killing `opencode serve` processes by name or pattern: the owner's `serve --service` daemon and neighbouring
    worktrees' live serves look exactly like an orphan. The harness kills only the child it spawned — it registers
    the signal handlers itself. If you suspect a leftover of yours, prove it is yours before killing: `ppid` = 1,
    the cwd inside `wf-live-`, `--print-logs` on its command line.

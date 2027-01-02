# Recipes: the commands

Copy-and-run commands for the live suites — all from the repository root unless a step says otherwise, and none
with machine-dependent values (where a personal value would go, an env var or a harness option stands in). What
each command is for: SKILL.md; why a run fails: `triage.md`; the host behaviour behind it: `host-facts.md`.

<!-- anchors-at: ded4e4f -->

## Running the suites

`WF_LIVE_MODEL=<provider/model>` picks the model every agent runs on — the default baked into the harness
(`test/live/harness.ts:20`) is machine-specific, so pass the env var explicitly.

```sh
# the whole suite (smoke, core, interactions, features, acceptance, cleanup)
WF_LIVE_MODEL=<provider/model> bun run verify:live

# smoke alone — the first thing to run (SKILL.md step 1); with the fake provider, no account at all:
bun run verify:live:smoke
WF_LIVE_FAKE=1 bun run verify:live:smoke

# one file
bun test ./packages/plugin/test/live/<file>.live.ts --timeout 300000

# one test
bun test ./packages/plugin/test/live/<file>.live.ts --timeout 300000 -t "<name>"
```

Run from the root: bun reads `bunfig.toml` from the cwd and does not climb — from anywhere else the JSX preload is
missed and `.tsx` tests die with "Orphan text error" (`triage.md`).

## Diagnosing

- **Keep the run root**: prefix any command with `WF_LIVE_KEEP=1` — `stop()` then leaves the root in place
  (`test/live/harness.ts:203`). The newest kept root under the shared scratch dir is the one you just ran:

  ```sh
  ls -dt "${TMPDIR:-/tmp}/opencode"/wf-live-* | head
  ```

  Inside it: `project/opencode.json` — what config the fixture actually gave the host (the plugin block with the
  pinned options, the agents' model); `opencode.db` — the Runs. Remove the root when done (SKILL.md step 6).

- **One-off probe script**: when a suite fails too early to say anything, drive the harness by hand. A throwaway
  `probe.ts` **at the repository root**, run as `bun probe.ts`; delete it when done. The namespace import
  (`import * as h`) is the convention here — a named import by an absolute path resolves too (checked 02.01):

  ```ts
  import * as h from "./packages/plugin/test/live/harness.ts"

  const server = await h.startLive()
  await h.warmUp(server)
  const { sessionID, messages } = await h.drive(server, "Start the workflow and report the result")
  console.log(JSON.stringify({ sessionID, messages }, null, 2)) // the driver transcript
  console.log(server.logs()) // everything serve printed
  await server.stop()
  ```

  Run it with `WF_LIVE_KEEP=1` if you also need the root afterwards.

- **Dump a Unit's transcript**: take the Unit's `sessionID` from the Run (`server.workflow.getRun({ runId })` →
  `run.units[*].sessionID`, null for a Unit that never started) and fetch
  `server.client.session.context({ sessionID })` — the same dump a failing test should print before any code is
  touched (SKILL.md, "Writing a live test").

## Cleaning up a leftover serve

```sh
ps -axo pid,ppid,command | rg 'opencode serve'
lsof -a -p <pid> -d cwd -Fn # the process's cwd
kill <pid> # only after all three checks below pass
```

Kill only when **all three** prove it is yours: `ppid` = 1 (an orphan — the run's parent died, the serve was
reparented), the cwd inside `wf-live-`, and `--print-logs` on the command line. Never kill by pattern: the
owner's `serve --service` daemon and neighbouring worktrees' live serves look exactly like an orphan
(SKILL.md, "Isolation").

## Working in a worktree

SKILL.md step (0): copy the plan into the worktree (plans live outside git) and run `bun install` at the worktree
root — subagents have no network. That is the whole setup: the live suites need no bundle builds, because the
server half under test (engine, `src/host/`, `src/service/`, Gateway) loads from `src`; the bundles (`build:tui`,
`build:gui-ps`) matter only for the GUI layer, verified in a running app — never headless.

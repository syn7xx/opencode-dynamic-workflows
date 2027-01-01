# opencode-dynamic-workflows — plugin package (OpenCode V2)

One package: the server plugin, the TUI plugin (`dist/tui.js`, precompiled), the desktop GUI plugin
(`gui/plugin.toml` + bundled `init.js`, the Psychoscript half), the authoring API, the protocol, the RPC contract,
the Gateway and the built web app (`dist/web`). Target: OpenCode **2.1.0+** for the server and TUI halves; the desktop
GUI is a Psychoscript plugin loaded by OpenCode Desktop **2.6.0+** through `package.json`'s `./gui-experimental`
export (pointed at `gui/plugin.toml`). Use V2 sources only (https://opencode.ai/v2/docs/, the installed
`@opencode/*` types) — never V1 docs.

## Layout

- `src/workflow/` — authoring API (`defineWorkflow`, `z`, context types). Published as `./workflow`; the loader
  points that import at the plugin's own copy.
- `src/protocol/` — protocol v1 zod schemas: the single source for types, RPC validation and
  `docs/protocol/schemas/*.json` (`bun run script/protocol-schemas.ts`; a test fails when stale).
- Engine (host-independent, tested with `test/fake-host.ts`): `host.ts` (the narrow OpenCode slice),
  `runner.ts` (one Unit: create → prompt → wait → context → repair), `units.ts` (Unit index),
  `context.ts` (`ctx`), `orchestrator.ts` (a Run), `broker.ts` (interactions), `runs.ts` (store + events),
  `journal.ts`, `loader.ts`, `registry.ts`, `scheduler.ts`, `capabilities.ts`, `schema-bridge.ts`,
  `engine-global.ts` (process-wide state on `globalThis`).
- `src/service/` — `service.ts` (the one application boundary), `rpc.ts` (plugin RPC contract), `config.ts`.
- `src/host/` — the V2 adapter: `plugin.ts` (tools, hooks, events, RPC, commands), `description.ts`,
  `format.ts`.
- `src/gateway/` — HTTP + SSE Gateway (process singleton) and token auth.
- `src/ui/` — the surfaces' shared, host-agnostic core: `state.ts`, `sync.ts`, `api.ts`, `nav.ts`, `format.ts`,
  `answer.ts`, `cleanup.ts`. Nothing here imports `@opentui/*` or the DOM; the TUI (`src/tui/`) and the desktop GUI
  (`src/gui-ps/`) both build on it.
- `src/tui/` — the TUI plugin (built by `script/build-tui.ts`).
- `src/gui-ps/` — the desktop GUI plugin (Psychoscript `plugin.toml` + declarative `ui.*` nodes, built by
  `script/build-gui-ps.ts` into `gui/`): `init.ts` (window setup: panel, strip, composer pill, menu item, commands),
  `views.ts` + `strip.ts` (rendering), `panel-state.ts` (nav/cursor/answer state), `model.ts` (controller), `sync.ts`
  (task-free `WorkflowSync` port), `host.ts` (RPC/event adapters over `Server`), `flows.ts`, `format.ts`, `i18n.ts`,
  `plugin.toml` (manifest). The GUI types come from `@opencode/plugin/gui-experimental` (a `@opencode/plugin` 2.6.6
  dev dependency).
- Root `server.ts`, `rpc.ts`, `tui.js` — directory-plugin entry shims (OpenCode resolves `<dir>/server`, `<dir>/tui`,
  `<dir>/rpc` by path for directory plugins; packages via exports; the GUI folder via `./gui-experimental` → `gui/plugin.toml`).

## Commands (repo root)

- `bun run typecheck`, `bun test` — no OpenCode needed.
- `bun run verify:live` — real OpenCode on a private `opencode serve` with its own database (harness in
  `test/live/harness.ts`; model via `WF_LIVE_MODEL`; the smoke suite runs first, `bun run verify:live:smoke`).

## Conventions

- The engine never imports `@opencode/*` — enforced by oxlint (`no-restricted-imports` in the root
  `.oxlintrc.json`; add new engine files to its scope). Extend `host.ts` instead of reaching past it.
- Units are unlinked sessions; their identity is create-time `metadata.workflow` (the plugin does not rely on
  updating metadata later). Mutable Unit state lives in the Unit index, the store and the journal.
- Tools use `options: { codemode: false }`.
- A journal error is never a Run error; a Run's terminal state is journaled before `run.ended` is published.
- Protocol changes within v1 are additive only.

## Gotchas

- A full `bun run build` overwrites `dist/tui.js`, `gui/` and `dist/web` from the **current** branch; build
  selectively (`build:tui`, `build:gui-ps`, `bun run --cwd packages/web build`) — the bundles are untracked
  and survive `git switch`, so a rebuild on the wrong branch clobbers the previous one's output. `verify:live`
  runs a full build too (the acceptance suite) and clobbers the same way.
- `rg` over `dist/` and `gui/` returns nothing without `-a`: minified bundles count as binary.
- Run `bun run verify:live` before opening a PR that touches engine, `src/host/` or Gateway contracts — the
  `headless-live-testing` skill (`.agents/skills/headless-live-testing/`) has the procedure and the failure triage.

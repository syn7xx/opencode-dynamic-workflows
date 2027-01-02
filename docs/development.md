# Development guide

Everything you need to change the plugin, run it from a checkout and test it.

## Prerequisites

| Tool                                   | Why                                                                                                                                 |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| [Bun](https://bun.sh) 1.3+             | Installs dependencies, runs tests, builds and scripts.                                                                              |
| [OpenCode](https://opencode.ai) 2.1.0+ | Runs the plugin; needed only for the live tests. The desktop GUI plugin (Psychoscript `plugin.toml`) needs OpenCode Desktop 2.6.0+. |
| A model provider signed in to OpenCode | Live tests and real Runs. Unit tests and the UI need none.                                                                          |

## Layout

| Path                                | What                                                                                               |
| ----------------------------------- | -------------------------------------------------------------------------------------------------- |
| `packages/plugin`                   | The published package: engine, protocol, service, Gateway, TUI and GUI plugins, skill.             |
| `packages/plugin/src/*.ts`          | The engine. Host-independent; talks to OpenCode only through `src/host.ts`.                        |
| `packages/plugin/src/host/`         | The OpenCode V2 adapter: tools, hooks, events, RPC, commands, the skill.                           |
| `packages/plugin/src/service/`      | The service boundary every surface calls, and the plugin-RPC contract.                             |
| `packages/plugin/src/gateway/`      | HTTP + SSE Gateway and token auth.                                                                 |
| `packages/plugin/src/ui/`           | The shared, host-agnostic core both UIs build on (state, sync, rpc, nav, format, answer, cleanup). |
| `packages/plugin/src/tui/`          | The TUI plugin, precompiled to `dist/tui.js`.                                                      |
| `packages/plugin/src/gui-ps/`       | The desktop GUI plugin (Psychoscript `plugin.toml` + `ui.*`), built to `gui/`.                     |
| `packages/plugin/skill/`            | The `dynamic-workflows` authoring skill the plugin registers.                                      |
| `packages/web`                      | The web app (Solid + Vite), built into `packages/plugin/dist/web`.                                 |
| `packages/plugin/test/fake-host.ts` | An in-memory OpenCode: most engine behaviour is tested against it.                                 |
| `packages/plugin/test/live/`        | Live tests against a real OpenCode server.                                                         |

## Setup

```sh
git clone https://github.com/syn7xx/opencode-dynamic-workflows
cd opencode-dynamic-workflows
bun install
bun run build   # dist/tui.js, gui/ (plugin.toml + init.js) and dist/web
```

## Running the plugin from your checkout

Point a test project at the package directory (OpenCode resolves a directory plugin's `server`, `tui`, `rpc` and
`gui-experimental` entries by path):

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [{ "package": "/absolute/path/to/opencode-dynamic-workflows/packages/plugin" }]
}
```

- **Server changes** (engine, host, service, Gateway) need an OpenCode restart: Bun caches modules for the life of the
  process, so a location reload does not pick them up.
- **TUI changes** need `bun run build:tui` and a restart.
- **GUI changes** (desktop) need `bun run build:gui-ps` and a restart. The desktop half is a Psychoscript GUI
  plugin (`gui/plugin.toml` + bundled `init.js`) that OpenCode Desktop 2.6.0+ loads from the `./gui-experimental`
  export; it loads beside the TUI, not instead of it.
- **Web app changes**: `bun run --cwd packages/web dev` serves it with hot reload and forwards `/v1` to
  `WF_GATEWAY` (default `http://127.0.0.1:4320`).
- **Worktree Units** (`worktree: true`) only work when the plugin is configured in a committed
  `opencode.json` (or globally): worktrees check out the committed tree.
- **Do not load the checkout where the published package is installed.** A checkout (plugin id = its path) and the
  npm package (id `@syn7xx/opencode-dynamic-workflows`) are two plugins to OpenCode: both load, both register
  the same tools and RPC methods, and either may answer, with its own options (a global `inline: "allow"` would
  bypass a project's approval). Test the checkout on a server with its own config directory, as the live tests do:
  `XDG_CONFIG_HOME=/tmp/wf-dev-config opencode serve …` with that directory's `opencode/opencode.json` holding your
  providers and no plugins. To change the published package's options for one project, name the same package in
  the project config: its options override the global ones.

## Checks

```sh
bun run check      # oxfmt --check, oxlint, tsc, bun test
bun run format     # format with oxfmt
bun run lint:fix   # apply oxlint's automatic fixes
bun run schemas    # regenerate docs/protocol/schemas after a protocol change
bun run skills:check # validate .agents/skills/* with the skills-ref PyPI package (needs uvx)
GH_TOKEN="$(gh auth token)" bun run check:md <files> # render markdown via the GitHub API, flag swallowed fences
```

`bun run skills:check` validates every `.agents/skills/*` directory with the `skills-ref` reference
validator (installed on demand from PyPI via `uvx`). It is a local convenience, not a gate: it is not part of
`bun run check` or CI.

### Markdown doc gates

- `bun run check:md <files…>` renders each file through the GitHub Markdown API (`mode: gfm`) and fails when a
  fenced block is swallowed into a literal code block — what an indented fence inside a task-list item produces.
  It needs a token (authenticated renders cost 5000/h against 60/h anonymous), so it stays out of `bun run check`:
  locally `GH_TOKEN="$(gh auth token)"`; in CI the `docs-render` job checks a pull request's changed markdown (all
  tracked files on push to `main`) with `github.token`. An empty file list is a no-op.
- Line-number anchors into this repo (in `.agents/skills/**/*.md` and `docs/**/*.md`) carry a machine-readable
  stamp, `<!-- anchors-at: <commit> -->`: the commit the line numbers were verified against. The offline
  `doc-anchors` test runs inside `bun test`, so inside the gate, and fails when anchors lack the stamp, when a
  cited file changed after it (re-grep the anchors and re-stamp), or when a cited path disappeared (renamed).
  Editing a cited file now requires re-grepping its anchors and re-stamping — machine-checked, not a review
  convention.

Git hooks, per clone and optional: `git config core.hooksPath .githooks` makes every commit run
`oxfmt --check` on the staged sources and every push run the full `bun run check`. Bypass a single hook
with `--no-verify`.

`bun run check` also fails when the `gui/` bundle is stale: a test rebuilds it into a temp directory and compares,
so run `bun run build:gui-ps` when it says `gui/ is stale`. Unit tests also pass from `packages/plugin/` — its
`bunfig.toml` preloads the JSX transform the `.tsx` tests need.

CI runs the suite on Linux and Windows for every pull request, and checks pull request titles (and the subject of a
single-commit PR) against Conventional Commits — see CONTRIBUTING.md. macOS is a separate workflow
(`.github/workflows/ci-macos.yml`) and is not a required check: its runner pool queues for anywhere from seconds to
hours, so it is requested on purpose. Add the `ci:macos` label to a pull request to run it; it re-runs on each new
commit while the label is on, and on demand from the Actions tab. Ask for it when the change touches the host
adapter (`src/host/`), path handling, the TUI (`src/tui/`), the desktop plugin (`src/gui-ps/`) or anything
platform-specific. Development happens on macOS, so the usual case is already covered locally.

A few rules are off in `.oxlintrc.json` on purpose: sequential `await` in loops (Unit turns and repair loops are
sequential by design), closures in factories, and the Solid `ref` pattern in `.tsx` files. The engine scope
(`packages/plugin/src/*.ts`, `src/workflow/`, `src/protocol/`) bans `@opencode/*` imports.

## Live tests

```sh
bun run verify:live
```

When a suite fails, run the smoke suite first (`bun run verify:live:smoke`): it separates the environment
(host version, provider, model) from the branch's code.

Each suite starts a private `opencode serve` with its own database and a throwaway project under
`$TMPDIR/opencode`, loads the plugin from your checkout, and never touches your configuration. `WF_LIVE_MODEL` picks
the model (default `claude-work/claude-opus-5-5`; any `provider/model` you have works). The acceptance suite packs
the package, installs it through a `git+file` spec in a clean project and runs it end to end.

Writing, running and triaging these suites is covered by the `headless-live-testing` skill
(`.agents/skills/headless-live-testing/`). The skills that call external tools (`code-review-pr`,
`address-review-comments`, `headless-live-testing`) verify their tools at step 0 and name the install command — run
that check before following the skill.

## Releases

Releases are automated with [release-please](https://github.com/googleapis/release-please):

1. Conventional commits land on `main` through pull requests.
2. release-please keeps a release pull request open with the next version and the changelog
   (`packages/plugin/CHANGELOG.md`).
3. Merging it tags the release; the Release workflow runs `bun run check` and `bun run build`, then publishes
   `@syn7xx/opencode-dynamic-workflows` to npm through trusted publishing (OIDC) with provenance.

A release that failed part-way can be finished by running the Release workflow manually with its tag.

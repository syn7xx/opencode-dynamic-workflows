# Changelog

## [0.14.0](https://github.com/syn7xx/opencode-dynamic-workflows/compare/v0.13.0...v0.14.0) (2027-01-02)


### Features

* **web:** redesign the browser app as a rail plus a working card ([#74](https://github.com/syn7xx/opencode-dynamic-workflows/issues/74)) ([3cc7031](https://github.com/syn7xx/opencode-dynamic-workflows/commit/3cc703156b5ec62027de583997a9104d7eda0f01))


### Bug fixes

* **engine:** count subagent sessions in a Unit's token usage ([#77](https://github.com/syn7xx/opencode-dynamic-workflows/issues/77)) ([ded4e4f](https://github.com/syn7xx/opencode-dynamic-workflows/commit/ded4e4ff101e78d7d155ccafd4a68d539ab911ca))

## [0.13.0](https://github.com/syn7xx/opencode-dynamic-workflows/compare/v0.12.0...v0.13.0) (2026-12-31)


### ⚠ BREAKING CHANGES

* **plugin:** with the startMode option absent, workflow/workflow_inline calls return the runId at once instead of blocking until the Run ends; set startMode to "sync" (or pass background: false) to keep the old blocking behaviour.

### Features

* **plugin:** add startMode option for how workflow runs start ([#69](https://github.com/syn7xx/opencode-dynamic-workflows/issues/69)) ([8f74ec0](https://github.com/syn7xx/opencode-dynamic-workflows/commit/8f74ec0d07de4220a1efe986287ef0c07c9a5746))
* **plugin:** delete helper sessions in cleanup ([#70](https://github.com/syn7xx/opencode-dynamic-workflows/issues/70)) ([f633996](https://github.com/syn7xx/opencode-dynamic-workflows/commit/f633996ae43bb9d0f15ac5eb4aab22e42dd6cb53))


### Bug fixes

* **plugin:** fit web form answers to the server contract and close questions resolved elsewhere ([#72](https://github.com/syn7xx/opencode-dynamic-workflows/issues/72)) ([21d3023](https://github.com/syn7xx/opencode-dynamic-workflows/commit/21d302340d683b0064124dafafd24464e0fc7a41))

## [0.12.0](https://github.com/syn7xx/opencode-dynamic-workflows/compare/v0.11.0...v0.12.0) (2026-12-30)


### ⚠ BREAKING CHANGES

* **tui:** the settings page no longer binds `r`.

### Features

* **tui:** open the Workflows settings as a dialog ([#66](https://github.com/syn7xx/opencode-dynamic-workflows/issues/66)) ([62c83d5](https://github.com/syn7xx/opencode-dynamic-workflows/commit/62c83d58ce2cd0346f4ba9e7529ad1cebfbb94dd))

## [0.11.0](https://github.com/syn7xx/opencode-dynamic-workflows/compare/v0.10.0...v0.11.0) (2026-12-30)


### Features

* **gui:** add a settings page for the Workflows plugin ([#64](https://github.com/syn7xx/opencode-dynamic-workflows/issues/64)) ([2733623](https://github.com/syn7xx/opencode-dynamic-workflows/commit/2733623de6bd183ec66b638c6270c04b839c2043))

## [0.10.0](https://github.com/syn7xx/opencode-dynamic-workflows/compare/v0.9.2...v0.10.0) (2026-12-28)


### Features

* **unit:** create Unit sessions as children of the launching session ([#59](https://github.com/syn7xx/opencode-dynamic-workflows/issues/59)) ([6096c38](https://github.com/syn7xx/opencode-dynamic-workflows/commit/6096c380cf76e1f943fd5432e317c6207618ddda))
* **web:** add Russian localization of the web UI ([#61](https://github.com/syn7xx/opencode-dynamic-workflows/issues/61)) ([8c68d98](https://github.com/syn7xx/opencode-dynamic-workflows/commit/8c68d98c3173ad6dc978c31f6e4357e350ae3954))


### Bug fixes

* **tui:** hide the cleanup affordances once there is nothing to clean ([#60](https://github.com/syn7xx/opencode-dynamic-workflows/issues/60)) ([5bb320d](https://github.com/syn7xx/opencode-dynamic-workflows/commit/5bb320d01d3f56fcf48d53807ef7b79f9c824c36))

## [0.9.2](https://github.com/syn7xx/opencode-dynamic-workflows/compare/v0.9.1...v0.9.2) (2026-12-21)


### Bug fixes

* **gui:** give the answer field a stable key, as the Configurator's panel does ([6eaf226](https://github.com/syn7xx/opencode-dynamic-workflows/commit/6eaf226924a273acab8cdefeacb1a6bed18a315e))
* **gui:** let the editor own the answer text, so typing is not erased on redraw ([f7de644](https://github.com/syn7xx/opencode-dynamic-workflows/commit/f7de6446a1fa7f8cdb172698bd72ac4468a4660e))
* **gui:** let the editor own the answer text, so typing is not erased on redraw ([639e0bc](https://github.com/syn7xx/opencode-dynamic-workflows/commit/639e0bc0e387123817b5c5667f42144e29b27c89))

## [0.9.1](https://github.com/syn7xx/opencode-dynamic-workflows/compare/v0.9.0...v0.9.1) (2026-12-21)


### Bug fixes

* **gui:** duplicate panel entry, panel keybind, and the lost menu/label/parent-session affordances ([c4af9c5](https://github.com/syn7xx/opencode-dynamic-workflows/commit/c4af9c56e4b91b4a364ea4d8d6f75482b9a12287))
* **gui:** make the Run's parent-session button say where it goes, and hide it when it goes nowhere ([09c324f](https://github.com/syn7xx/opencode-dynamic-workflows/commit/09c324ff91e5289940af451233bda437a3929d06))
* **gui:** restore the menu item's open state and the tab strip's label ([b7ec8c4](https://github.com/syn7xx/opencode-dynamic-workflows/commit/b7ec8c43ba43a65687f4fdd8d0664af907877e55))
* **gui:** stop the side panel listing Workflows twice and give it a keybind ([cebc75e](https://github.com/syn7xx/opencode-dynamic-workflows/commit/cebc75e794ddbaf252e24d781e18615cd4a58935))

## [0.9.0](https://github.com/syn7xx/opencode-dynamic-workflows/compare/v0.8.2...v0.9.0) (2026-12-21)


### Features

* **gui:** migrate the desktop panel to a Psychoscript plugin.toml ([3d82a58](https://github.com/syn7xx/opencode-dynamic-workflows/commit/3d82a5828ac9b5167faa76e09ac162c1a1ad97e7))
* **gui:** migrate the desktop panel to a Psychoscript plugin.toml ([6edb78b](https://github.com/syn7xx/opencode-dynamic-workflows/commit/6edb78b4f7d83b41a801a5c05f3d53d2ae19c040))


### Bug fixes

* **gui:** make the Psychoscript panel actually load and clip long text ([c658afa](https://github.com/syn7xx/opencode-dynamic-workflows/commit/c658afa2a715ff49708f897426fa63f1c27a32de))

## [0.8.2](https://github.com/syn7xx/opencode-dynamic-workflows/compare/v0.8.1...v0.8.2) (2026-12-14)


### Bug fixes

* **deps:** pin [@opentui](https://github.com/opentui) to 0.9.13 to match @opencode/theme 2.5.0 ([b1c5452](https://github.com/syn7xx/opencode-dynamic-workflows/commit/b1c54521eb43e08a2d0f90ef18314eec6dcd7fa3))

## [0.8.1](https://github.com/syn7xx/opencode-dynamic-workflows/compare/v0.8.0...v0.8.1) (2026-12-07)


### Bug fixes

* **deps:** pin [@opentui](https://github.com/opentui) to 0.9.4 to match @opencode/theme 2.4.1 ([96b6a1a](https://github.com/syn7xx/opencode-dynamic-workflows/commit/96b6a1a0feca1275deed368b1e5fbaf1157c566d))
* **deps:** pin [@opentui](https://github.com/opentui) to 0.9.9 to match @opencode/theme 2.4.3 ([d3f3748](https://github.com/syn7xx/opencode-dynamic-workflows/commit/d3f37487b186bafd40d589d7a73ba55893c4cd73))

## [0.8.0](https://github.com/syn7xx/opencode-dynamic-workflows/compare/v0.7.0...v0.8.0) (2026-11-20)


### ⚠ BREAKING CHANGES

* **isolation:** the Unit option `restrict` is renamed to `isolation`, and `agent(prompt, { isolation: "worktree" })` becomes `agent(prompt, { worktree: true })`. Existing Workflows using either form must be updated; `meta.isolation` is new and opt-in.

### Features

* **isolation:** restrict a Run's Units to allowed skills, subagents and MCP servers ([9612a29](https://github.com/syn7xx/opencode-dynamic-workflows/commit/9612a29833375af53a12bd7d6bb41ecaf7671ddd))

## [0.7.0](https://github.com/syn7xx/opencode-dynamic-workflows/compare/v0.6.3...v0.7.0) (2026-11-17)


### Features

* **unit:** continue a Unit in its existing session ([7564e21](https://github.com/syn7xx/opencode-dynamic-workflows/commit/7564e2176a258dccb24546a55cf6b04c7d9b93d0))
* **unit:** continue a Unit in its existing session ([cbe1f6b](https://github.com/syn7xx/opencode-dynamic-workflows/commit/cbe1f6b28d9f508c01d2b8e7b1e215659df86f8e)), closes [#33](https://github.com/syn7xx/opencode-dynamic-workflows/issues/33)


### Bug fixes

* **deps:** align [@opentui](https://github.com/opentui) peer range with @opencode/plugin 2.2.7 ([9dd425a](https://github.com/syn7xx/opencode-dynamic-workflows/commit/9dd425a58fc3b73ccf6ceaf914b16c4895387523))
* **deps:** pin [@opentui](https://github.com/opentui) to 0.8.1 to match @opencode/plugin 2.2.7 ([c55eb2f](https://github.com/syn7xx/opencode-dynamic-workflows/commit/c55eb2f0188aafc2db9452e516a3aafd50e7d395))

## [0.6.3](https://github.com/syn7xx/opencode-dynamic-workflows/compare/v0.6.2...v0.6.3) (2026-11-02)


### Bug fixes

* **gui:** restore phase chip tone colours in the Run view ([5464839](https://github.com/syn7xx/opencode-dynamic-workflows/commit/5464839e35dc1de965c0742f6e84ff0b282956bf))

## [0.6.2](https://github.com/syn7xx/opencode-dynamic-workflows/compare/v0.6.1...v0.6.2) (2026-11-02)


### Bug fixes

* **rpc:** route run-scoped calls to the location that owns the Run ([2b8c70d](https://github.com/syn7xx/opencode-dynamic-workflows/commit/2b8c70dafd05a2848407cff4aabf9a41c38069d6))

## [0.6.1](https://github.com/syn7xx/opencode-dynamic-workflows/compare/v0.6.0...v0.6.1) (2026-11-02)


### Bug fixes

* **gui:** make the Run view's phase row filter Units ([f3a0c21](https://github.com/syn7xx/opencode-dynamic-workflows/commit/f3a0c21344d542562dac1fbc56fabf211c37bff8))
* **gui:** translate the 'of' in the Units and question progress ([891e2e3](https://github.com/syn7xx/opencode-dynamic-workflows/commit/891e2e3db6bcf125981c51664d3de6aa92e6f2a4))

## [0.6.0](https://github.com/syn7xx/opencode-dynamic-workflows/compare/v0.5.0...v0.6.0) (2026-11-02)


### Features

* **gui:** add a Russian catalog, English stays the fallback ([f219038](https://github.com/syn7xx/opencode-dynamic-workflows/commit/f2190383224d5e17669860ecd1c964e01139c349))
* **gui:** add eleven more UI catalogs (de, es, fr, it, nl, br, tr, ja, ko, uk, pl) ([d7ecff3](https://github.com/syn7xx/opencode-dynamic-workflows/commit/d7ecff3e8f2ff6f7efceff423f455720c2df761e))
* **gui:** add Simplified and Traditional Chinese catalogs ([4407597](https://github.com/syn7xx/opencode-dynamic-workflows/commit/4407597b5012d3ba38104796d80e20f43a1419f1))
* **gui:** add the desktop GUI plugin (side panel, strip, badge) ([5bda84f](https://github.com/syn7xx/opencode-dynamic-workflows/commit/5bda84fb7a60ee9786678f7952853743448e23a8))
* **gui:** add the desktop GUI plugin for Workflows ([7d3f3ec](https://github.com/syn7xx/opencode-dynamic-workflows/commit/7d3f3ec384bc37dc226ba25b2c8758dc9e9f5567))
* **gui:** jump from the waiting badge to the Run it stands for ([daa32dc](https://github.com/syn7xx/opencode-dynamic-workflows/commit/daa32dcc63f8bfe83c230676cf8ad0d710f8c9c6))
* **gui:** show a tooltip on the "Open in browser" icon ([9a80fc9](https://github.com/syn7xx/opencode-dynamic-workflows/commit/9a80fc96ea52f9dc57d996e7fb6d0ee0823663d5))
* **gui:** show token usage in the Unit list ([e0d55f9](https://github.com/syn7xx/opencode-dynamic-workflows/commit/e0d55f97709f9ec68634ff6b5f9dfaeb3c41fd1d))
* make Workflows breadcrumbs clickable to navigate back ([b1ffb17](https://github.com/syn7xx/opencode-dynamic-workflows/commit/b1ffb17d906a54e0f2a9c0f84fdb6faa55e67671))

## [0.5.0](https://github.com/syn7xx/opencode-dynamic-workflows/compare/v0.4.1...v0.5.0) (2026-10-30)


### Features

* **workflow:** inherit the caller's model and make effort work alone ([521f068](https://github.com/syn7xx/opencode-dynamic-workflows/commit/521f0684bac1a3b47bb0d4d5c1982dda4be1c18a))
* **workflow:** inherit the caller's model and make effort work alone ([6849199](https://github.com/syn7xx/opencode-dynamic-workflows/commit/68491998f4d1776eaf0697a17a93aaa7af3bcc23))

## [0.4.1](https://github.com/syn7xx/opencode-dynamic-workflows/compare/v0.4.0...v0.4.1) (2026-10-29)


### Bug fixes

* **web:** multiplex Gateway events onto one stream ([f06af9a](https://github.com/syn7xx/opencode-dynamic-workflows/commit/f06af9abcf0489817e07614300662d73903e4c30))
* **web:** stop the Gateway connection from hanging, and multiplex events ([d685634](https://github.com/syn7xx/opencode-dynamic-workflows/commit/d68563420dd756066a827a104940ebed3781c329))

## [0.4.0](https://github.com/syn7xx/opencode-dynamic-workflows/compare/v0.3.0...v0.4.0) (2026-10-29)


### Features

* **workflow:** read a replayed Unit's tool calls from its original session ([d910a2c](https://github.com/syn7xx/opencode-dynamic-workflows/commit/d910a2c7f6a985ab66b36af795b6f04d57f9a357))
* **workflow:** read a replayed Unit's tool calls from its original session ([4565a1c](https://github.com/syn7xx/opencode-dynamic-workflows/commit/4565a1c66c18af03526a0319d0c45e6a01bf92d2)), closes [#15](https://github.com/syn7xx/opencode-dynamic-workflows/issues/15)


### Bug fixes

* **journal:** read a process's start time under a non-English locale ([5b688c1](https://github.com/syn7xx/opencode-dynamic-workflows/commit/5b688c1e5ad2db48899248a8c6bfbec647d7e48f))

## [0.3.0](https://github.com/syn7xx/opencode-dynamic-workflows/compare/v0.2.2...v0.3.0) (2026-10-28)


### Features

* **workflow:** expose a Unit's tool calls as agent() receipts ([8c6085d](https://github.com/syn7xx/opencode-dynamic-workflows/commit/8c6085d6c3ad0a2a2f527237c06e5d84d193c8f9))
* **workflow:** expose a Unit's tool calls as agent() receipts ([f141d00](https://github.com/syn7xx/opencode-dynamic-workflows/commit/f141d00715fc0b654588dec57f66c0777b12bbdc))


### Bug fixes

* **registry:** discover only files that export a Workflow entrypoint ([860b1e3](https://github.com/syn7xx/opencode-dynamic-workflows/commit/860b1e31357a99c6f3e3257c10fb300a35a16d9d))
* resume decomposed Workflows, stop discovering helper modules, key the loader cache on the graph ([6f0b580](https://github.com/syn7xx/opencode-dynamic-workflows/commit/6f0b580cee358e25c0460abfbfadb66771baead1))
* **resume:** journal the bundled module so a decomposed Run resumes ([77cb943](https://github.com/syn7xx/opencode-dynamic-workflows/commit/77cb943147a862e52748b2a9d680c97463da2d86))
* **resume:** match the bundled entry by its real path ([70fddfa](https://github.com/syn7xx/opencode-dynamic-workflows/commit/70fddfabd5fd526d080ea70ffc96eab42568517a))

## [0.2.2](https://github.com/syn7xx/opencode-dynamic-workflows/compare/v0.2.1...v0.2.2) (2026-10-25)


### Bug fixes

* give the TUI syntax style its native resource owner ([695aaf1](https://github.com/syn7xx/opencode-dynamic-workflows/commit/695aaf159456d31ecd9fefe501978ec81ca95288))
* keep the native question tool working in ordinary sessions ([#1](https://github.com/syn7xx/opencode-dynamic-workflows/issues/1)) ([4b73a2a](https://github.com/syn7xx/opencode-dynamic-workflows/commit/4b73a2a7eade1f921921c783b06316d0d02fe3ab))
* stop forcing provenance on local publishes ([4bcc7e3](https://github.com/syn7xx/opencode-dynamic-workflows/commit/4bcc7e3c75485b095d92cfe643bad8bec5b0c1f6))

## [0.2.1](https://github.com/syn7xx/opencode-dynamic-workflows/compare/v0.2.0...v0.2.1) (2026-10-25)


### Miscellaneous

* drop the stale `docs/superpowers/` entry from `.gitignore`

## [0.2.0](https://github.com/syn7xx/opencode-dynamic-workflows/compare/v0.1.0...v0.2.0) (2026-10-20)


### Bug fixes

* **tui:** give the syntax style its native resource owner ([695aaf1](https://github.com/syn7xx/opencode-dynamic-workflows/commit/695aaf159456d31ecd9fefe501978ec81ca95288))

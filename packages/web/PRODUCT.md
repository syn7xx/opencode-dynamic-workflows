# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

The browser app serves three viewers at once, with no single primary audience:

- The developer who started a Workflow, checking in from a browser tab on the same machine.
- The developer away from the machine, following and answering a long Run from a paired browser on a phone,
  tablet or another laptop (`gateway.bind` set to `lan` or `tailscale`).
- A teammate or reviewer observing a Run they did not start: a lead reading results, or a demo audience.

Their shared job: see what a Run is doing right now, judge whether it is going well, and intervene (answer a
question or permission request, stop a Run, restart a Unit) without switching to a terminal.

## Product Purpose

The web app is the browser surface of opencode-dynamic-workflows: it lists Runs kept live over Server-Sent Events,
and shows a Run's phases, Units, activity and typed result, and a Unit's prompt, output and transcript. It exists so
Runs stay watchable and steerable outside the terminal.

## Positioning

Relative to the TUI and the desktop panel, the browser app is the **remote, multi-Run monitor**: the other surfaces
are local and session-shaped, this one is reachable from any browser on the machine or the network and is built for
watching several Runs at once side by side with the people who are not at the keyboard.

## Operating Context

The web app is served by the plugin's Gateway at `http://127.0.0.1:4320` (the next free port if taken), never
hosted. The TUI's `/workflows` header shows that address and opens the current page; every tool result links to its
Run. Workflows are TypeScript scripts in `.opencode/workflows/**/*.ts` run by an OpenCode 2.1.0+ server; the same
engine, protocol and Runs back all three surfaces. A browser on the same machine pairs itself for control actions; a
browser on another device pairs with a one-use code from `/workflows pair`. Work in progress is often long-running
and unattended, and is read hours later as a record.

## Capabilities and Constraints

Three views only: the Run library (`/`), a Run (`/runs/:runId`), a Unit (`/runs/:runId/units/:unitId`); the Gateway
serves `index.html` for any other path. Live data arrives over SSE, with reconnection and status reporting; live
updates, connection state and the never-hangs promise (questions carry fallbacks, headless permissions are denied)
are the product, and UI must not break them. Control actions need a token; loopback reads need none. There is no
login, no account, no hosted deployment, and no build step for users.

Implementation constraints: Solid 1.9 + Vite, TypeScript, no UI framework or component library; one hand-written
`src/styles.css` holds all colour, type and spacing decisions, follows the OS light/dark preference through CSS
variables, and is where additions belong.

Undecided: whether the app ever gains a fourth view (saved Workflows, settings) or a cross-Run comparison surface.

## Brand Commitments

The product name is **workflows** (package `@syn7xx/opencode-dynamic-workflows`); its vocabulary is fixed: Workflow,
Run, Unit, phase, typed result, transcript, resume, pair. The repository's assets (`assets/banner.svg`,
`assets/web-*.webp`, indigo/violet badge colours on the README) are the existing visual record. The web app reads as
part of the developer tool, not as a separate marketing product: no marketing voice, no invented claims.

## Evidence on Hand

Real captured screenshots in `assets/`: `web-library.webp` (Run library with statuses, phase, Unit progress, tokens,
cost, elapsed), `web-run.webp` (`engine-audit`: 4 phases, 9 typed Units, two models), `web-unit.webp` (a Unit
transcript down to the `workflow_result` tool call), `web-typed-unit.webp`. Real Runs from the plugin's own examples
(`review-files.ts`, `review-loop.ts`, `research.ts`, `repo-report.ts`) exist for content. There are no testimonials,
benchmarks or user quotes, and none should be invented.

## Product Principles

1. Live truth over decoration: the current state of every Run is legible at a glance and never stale without saying so.
2. Reachable everywhere it runs: loopback, LAN and Tailscale browsers get the same app, with pairing only where control needs it.
3. Interventions are always one step away, and never destructive by accident.
4. Keyboard parity with the TUI, and accessible to screen readers and reduced-motion users.
5. Vocabulary matches the engine exactly; a reader who knows Workflows, Units and phases never has to translate.

## Accessibility & Inclusion

Keyboard-first operation is a requirement, not a nicety: the TUI sets the keyboard bar and the browser should offer
comparable paths. Focus management, ARIA labelling of live-updating regions, and honouring `prefers-reduced-motion`
and `prefers-color-scheme` are required of any new UI.

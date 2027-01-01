---
version: 1
slug: "src-run-tsx"
primary_target: "src/run.tsx"
related_targets: ["src/library.tsx", "src/styles.css"]
---

# Surface brief — Run page (web)

- **Scope:** the browser app's Run page (`/runs/:runId`, `/runs/:runId/units/:unitId`); the Run library (`/`) and the Unit page inherit the same system. One hand-written `src/styles.css`.
- **Mode:** Operate.
- **Audience:** the three viewers PRODUCT.md names — the developer at the same machine, the developer on a paired phone or laptop, and a teammate observing a Run they did not start.
- **Job:** answer "is anything waiting on me?" in the first second, then "is this Run going well?", then "what did it produce?" — and intervene without switching to a terminal.
- **Constraints:** every live behaviour stays as is (SSE reconnect and status, 10 s library fallback poll, pairing, toasts, `rowKeys`, `/`, `[`/`]`, `prefers-reduced-motion`); both OS themes stay first-class; three views only; no UI framework or component library; Solid 1.9 + Vite; markup and CSS are free to change.

## Direction contract

**THESIS:** The Run page is a quiet operational console: a title, a broken-out figure band, and the Units as one aligned table. It refuses the monitoring-dashboard reflex — the coloured gradient header, the same-size card grid, the ring gauge standing in for content.

**OWN-WORLD:** Cool paper (`#f6f7f9`) on one indigo voice (`#4f46e5`); Geist for language, Geist Mono for every figure, id and path; 1 px hairlines instead of shadows, 4–12 px radii, a 4 px spacing rhythm. State colours (green settled, blue live, red failed, amber attention, violet repair) appear only inside pills, tags and meters — never as page fills. With the content removed you would still recognise the type scale (19/13.5/12.5/11.5/10 with tracked micro-caps labels), the tabular figures, and the hairline grid.

**STORY:** "1 waiting on you" is the first thing read, the question is answered in place, the phase stepper says how far the Run has got, the Units table says which one is slow or broken, and the result and activity sit below for the person reading hours later.

**FIRST VIEWPORT:** Sticky 48 px top bar (mark + wordmark, connection pill, pairing state, version). Breadcrumb, then one panel: workflow name, short id, status pill, live/waiting/durable tags, Copy link at the right; the description; a hairline-divided figure band (Phase, Units with meter, Elapsed, Tokens, Cost, Budget, Failed, Location) with mono figures; a control row (Stop Run while live). Under it the attention panel — bordered amber, the question, its header and its one-click options. Then the phase stepper as four equal-width cells with numbered beads, and the Units table.

**FORM:** Canon (category standard), chosen on the decision page from the standing exit; no ordered-list position. seed: none (pinned) — the user picked the category standard card with the words "Linear, Vercel" as the craft bar, executed without irony.

**FINISH:** "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"

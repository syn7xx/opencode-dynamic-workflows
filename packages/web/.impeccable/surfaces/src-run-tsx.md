---
version: 1
slug: "src-run-tsx"
primary_target: "src/run.tsx"
related_targets: ["src/library.tsx", "src/styles.css", "src/unit.tsx"]
---

# Surface brief — Run page (web)

- **Scope:** the browser app's Run page (`/runs/:runId`, `/runs/:runId/units/:unitId`); the Run library (`/`) and the Unit page inherit the same system. One hand-written `src/styles.css`.
- **Mode:** Operate.
- **Audience:** the three viewers PRODUCT.md names — the developer at the same machine, the developer on a paired phone or laptop, and a teammate observing a Run they did not start.
- **Job:** answer "is anything waiting on me?" in the first second, then "is this Run going well?", then "what did it produce?" — and intervene without switching to a terminal.
- **Constraints:** every live behaviour stays as is (SSE reconnect and status, 10 s library fallback poll, pairing, toasts, `rowKeys`, `radioKeys`, `/`, `[`/`]`, `prefers-reduced-motion`, `ScrollRegion` overflow measurement); both OS themes stay first-class; three views only; no UI framework or component library; Solid 1.9 + Vite; markup and CSS are free to change.
- **Proof:** real Runs from the plugin's own examples (`engine-audit`, `review-files`, `research`, `repo-report`, `fanout`, `workspace-audit`) and the captured screenshots in `assets/`. No testimonials, benchmarks or invented claims.

## Direction contract

**THESIS:** The app is a library's working card drawer: every Run is a card in a rack down the left, and the open Run is its card, typed and ticked by hand. It refuses the monitoring-dashboard reflex — the same-size stat-tile row, the ring gauge, the card grid — by making the tick, not the badge, the state.

**OWN-WORLD:** Cool green-grey paper (`#e9edea`) behind near-white cards (`#fcfdfc`), with the rail a step darker than the page so it reads as the drawer's frame; Archivo for language, Spline Sans Mono for every figure, id, path and result key; 1 px rules only, 2 px radii, red (`#a8271c`) reserved for a person blocking a Run, green settled, blue live, violet repair. Recognisable with content removed: index tabs across the top of the register, a left tick column, hand-typed figure band, tracked micro-caps on every label.

**STORY:** The rail says which Run is behind or waiting before you open anything; the open card's red waiting cell and red-ruled question card say a person is blocking it; the index tabs say how far it has got; the tick column says which Unit is slow or broken; the notes column says what just happened, and the result sits under it for the reader arriving hours later.

**FIRST VIEWPORT:** A 238 px rail (mark + wordmark + live lamp, "Runs 7", one row per Run carrying name, id, a tick strip of its Units and its settled count, red edge on a waiting Run, the red call and theme in the foot) beside 1fr of work. The work: breadcrumb, then the card head — 25 px name, short id, state pills, Copy link and Stop Run at the right; the description; a typed figure band of near-equal cells (Phase, Units, Waiting when blocked, Failed, Elapsed, Tokens, Cost, Budget, Location) whose waiting cell carries a red underline; then two columns — registers left (index tabs, then the Units register with a tick per row) and the right column holding the red-ruled ask card, the activity notes and the result preview. Waiting and Failed state independently, because a Run can be blocked and failing at once.

**FORM:** Canon at the structural level, replaced at the world level: the user asked for a full redesign with a different layout, so the shell is new (rail + working columns + right-hand ask column) and the world is the roll's assigned direction, carried through type, palette, density and one signature move — the tick column and its index tabs. Concept seed: `seed: 1575d36438bdd36f`, round 8, assigned index 4, chosen card `assigned-kardex` on the decision page; raised by `challenger-concourse` with two named lines (per-Run tick strips in the rail; a filled red plate for the blocking ask).

**FINISH:** "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"

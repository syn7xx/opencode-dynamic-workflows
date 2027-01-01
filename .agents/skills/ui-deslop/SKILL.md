---
name: ui-deslop
description: Remove AI-slop tells from this repository's UI — the web app, the gui-ps desktop panel, the TUI views — and keep them out. Use when building, changing, restyling or reviewing any UI, copy or i18n strings here, or when asked to deslop, unslop or polish a screen, even if the word "slop" is never used.
---

# De-slop UI work in this repository

"Agent slop" is the set of tells that make a UI read as machine-generated: uppercase tracked labels,
separator-glued copy, decorative gradients, weight shifts that jitter the layout, walls of text the user
never asked for. This skill is the audit checklist and the rules for fixing it here. It is a rulebook, not a
redesign brief: the goal is a quiet, deliberate interface, and the bar is "no tell left" — not "make it pretty".

## Where it applies

- `packages/web/` — Solid.js web app. One hand-written `styles.css`; colors live in CSS variables at the top,
  light and dark follow the OS. Base font 13px.
- `packages/plugin/src/gui-ps/` — desktop panel. Strings go through `t()` into the desktop I18n.
- `packages/plugin/src/tui/` — terminal UI (OpenTUI). Visual rules degrade to text rules there: copy density,
  alignment, one accent, no decoration.

## Procedure

1. **Audit first, edit second.** Walk the checklist below and the type and spacing baseline over the files you
   are about to touch and list every violation with its `file:line`. Do not fix anything yet.
2. **Judge the scale honestly.**
   - _No slop_: report that and stop — at most offer three pinpoint refinements with concrete values, applied
     only on agreement. Polish targets problems, not difference.
   - _Light slop_ (the usual case here): fix only what the audit found; take direction from the existing style.
     Bigger ideas go into notes, not changes.
   - _Heavy slop_: stop and plan the passes before editing, in the project's plan workflow.
3. **Fix in passes, in this order**: copy → type → color and shape → spacing → behavior. Finish a pass across
   every touched screen before starting the next.
4. **Close the loop.** Re-audit against the checklist and the type and spacing baseline (see "Process" rules at
   the bottom of the checklist), run `bun run check` — never piped through `tail` — and eyeball the result in
   light and dark themes, en and ru.

## Overrides in this project

These override the checklist where they conflict.

- **Nothing rolls back at save.** Features and information never disappear in a deslop pass. What the
  checklist would cut from the page moves into a `title` tooltip instead of being deleted.
- **Product vocabulary is not slop.** "Durable / ad-hoc / inline Workflow", "Unit", "Run", "Result path" are
  this product's words — keep them. The deslop test is whether another product's name would fit the sentence,
  not whether a word is technical.
- **Tool UI, not marketing.** Deslop is subtraction: when decoration goes, nothing takes its place — no new
  effects, no fashion swaps (glass, grain, neon), no invented "character". Richness lives in the data —
  figures, meters, transcripts — never in the chrome.
- **Engine output stays English.** Server and engine strings are data; localize at render through the catalogs.
  Never hand-translate a server message inline.
- **i18n parity is a gate.** Every copy change lands in both `i18n/en.ts` and `i18n/ru.ts` (web) or all desktop
  catalogs (gui-ps). For web, `bun run check` enforces full en/ru parity (`packages/web/test/i18n.test.ts`). For
  gui-ps it only checks the `settings.*` keys and the `action.parentSession` / `action.parentSessionHelp` pair in
  every catalog (`packages/plugin/test/gui/build.test.ts`) — any other key must be added to all 15 catalogs by hand.
- **Web shortcuts should match by `event.code`** (the owner types on a ЙЦУКЕН layout) — this is a target, not the current state: most handlers (`unit.tsx`, `components.tsx`, `interactions.tsx`) still match `event.key`; convert them when touching the file (`library.tsx` search is the converted example).

## Deliberately kept

These were flagged by the checklist before and accepted on purpose. Do not re-litigate them; change them only
on a fresh owner decision.

- Pulsing dots on running/repairing badges (liveness; `prefers-reduced-motion` is already respected) and the
  connection-state dots in the topbar.
- `—` as the empty-value placeholder.
- Uppercase with tracking on the pairing-code input (legibility of a code).
- The attention ring on the Interactions panel; the toast shadow.
- Red destructive buttons (Stop Run / Stop Unit) and the transcript's role-colored left borders are owner
  decisions: when a redesign touches them, propose — don't apply unasked.

## Type and spacing baseline

This is the target, not a description of the current `styles.css`. Weights snap to 400/500/600 (variable
550/650 off). Sentence case; no uppercase tracked labels; no negative letter-spacing below display sizes; no
italic for emphasis. Spacing sits on a 4px grid — a 2px step is fine inside small controls. Figures use
tabular numerals (`.num`) and one format per screen.

The repo still violates this baseline; treat these as violations to fix in a deslop pass, not patterns to
copy — or move them to "Deliberately kept" on a fresh owner decision, as the pairing code was: variable
weights 550/650 (`.brand`, badges, `.wf-cell a` / `.unit-cell a`, `.stat-value`, `.activity-unit`) and
tracked uppercase labels (`.table th`, `.stat-label`, `.activity-kind`, `.tx-role-name`).

## Checklist

### Copy

- Every string earns its place: if deleting it would not change what the user does next, delete it. Sublabels
  are where extra strings breed.
- One concept, one word, on every surface. Internal names and implementation details stay out of the UI unless
  the term is the product's own vocabulary (see the override above).
- Explanations that help but are not required belong in a `title` tooltip. A page is not an explainer
  paragraph.
- A fact is shown once per page; a second badge, hint or footer restating it is noise.
- One `<label>` per input. Extra visible text appears only when it reports an error.
- Literal wording beats clever wording: no slogans, no wordplay, no "X, not Y" constructions.
- A button says what pressing it does — "Start Run", "Pair", "Save" — never "Submit" or "OK".
- No eyebrow captions, no "01 / 02" numbering, no ALL-CAPS strings.
- Fragments are not glued with `·`, `|` or `—` dividers. Items that need separating get their own layout — a
  grid cell, a table column, a list row. (This repo had these in the topbar, tags and breakdown strings.)
- No ornament characters (`¶`, `§`, decorative arrows) in headings and lists.
- Figures on screen are real. Never show an invented count, rate or claim; if the data is missing, show the
  empty state instead.

### Trim

- The least UI that answers the task wins. Density comes from data, not from chrome.
- Counters, timestamps and summary tiles the user cannot act on are noise — remove them or move them into a
  tooltip.
- Borders cost attention: use as few as grouping needs, and never a border inside a border.
- A table value is text. A permanent input frame in every row is slop; editable framing appears on hover and
  focus.
- A colored left edge is not a style device. Semantic exceptions live in "Deliberately kept".
- A badge means "look here". It marks exceptions the user must notice — never the default case, never plain
  metadata.
- Color carries meaning, or it is noise. Hierarchy is built with size and weight first.
- A destructive control stays neutral until its confirmation. One red "Remove" is a warning; a column of them
  reads as an error log.
- Nothing glows, gradients, blinks or bobs for decoration; motion reports state, and looping animation needs a
  reason (accepted live-status dots live in "Deliberately kept").
- An icon means something or it goes. No sparkles, no emoji in headings or navigation.
- A section with nothing to show hides. An empty state earns its place only by telling the user what they
  would gain and how to start.

### Layout

- Distance encodes grouping: things that belong together sit closer than things that do not.
- A control lives beside what it changes.
- The primary content clears the fold of a 14-inch laptop, and narrow widths are checked too.
- Every view has exactly one element that dominates it.
- The shared `.page` container owns the width budget: spend it before wrapping or truncating, and do not add
  private max widths to text. Only short forms and lone cards may cap their width.
- Padding is a container decision, not a per-child one.
- One alignment per section. Sibling controls match each other exactly.
- A block that adds rows to the table below repeats the table's column edges in its fields.
- Columns size to their content; one column absorbs the slack, so actions stay near what they act on.
- Names, dates, amounts and statuses never wrap inside a cell — widen the column or truncate.
- Nothing shifts on interaction: loading, hover and selected states reserve their space, and selection
  changes color, not font weight. (A checked segment that jumps is the classic case.)

### Interaction

- A list row is one target: clicking anywhere in it acts, and the affordance is visible without hovering.
- Long lists open as a summary and grow on demand ("Show more"), not in full by default.
- Loading shows the shape of what is coming: one skeleton matching the final layout. Never skeletons in a
  chain, never an empty state flashing first.
- Exactly one filled primary button per view — everything else stays quiet.
- Dialogs do not stack; a flow that seems to need two needs a different mechanism.
- Tab, filter and view state lives in the URL: a refresh keeps it, a link shares it. (Library filters and the
  Run-page phase filter are the known gaps.)

### Consistency

- Solve with an existing component first, and a change applied to one page is applied to its siblings.
- Simple does not mean featureless: give each page one strong anchor so it does not read as a gray box.
- Monospace is for machine text — code, commands, ids. Menus, options and prose use the body font.

### Before you finish

- A large redesign starts with about three structurally different options and a user choice, not with edits.
- Review your own screen as an adversary and cut again before presenting it.
- Removing UI means removing its plumbing too: no orphaned catalog keys, CSS classes or handlers.

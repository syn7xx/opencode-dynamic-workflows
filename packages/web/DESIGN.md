---
name: Workflows web
description: The browser surface of opencode-dynamic-workflows — a quiet operational console for live Workflow Runs.
colors:
  paper: "#f6f7f9"
  panel: "#ffffff"
  panel-soft: "#fbfbfd"
  sunken: "#f1f3f7"
  hairline: "#e6e8ee"
  hairline-strong: "#d3d7e0"
  ink: "#0d1117"
  ink-secondary: "#59616e"
  ink-tertiary: "#626b77"
  indigo: "#4f46e5"
  indigo-hover: "#4338ca"
  indigo-soft: "#eef0ff"
  indigo-line: "#cfd3fb"
  settled: "#0d7a46"
  settled-soft: "#e8f7ef"
  live: "#1f5ed8"
  live-soft: "#eaf1ff"
  caution: "#9a5b07"
  caution-soft: "#fdf4e3"
  failed: "#c02626"
  failed-soft: "#fdeeee"
  repair: "#7133d6"
  repair-soft: "#f3edfd"
  attention: "#b45309"
  attention-soft: "#fdf3e5"
  paper-dark: "#0a0c10"
  panel-dark: "#111419"
  ink-dark: "#e8ebf0"
  indigo-dark: "#8f8bf7"
  settled-dark: "#4ade80"
  live-dark: "#7ba4ff"
  failed-dark: "#ff8b8b"
typography:
  display:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "19px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  title:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "13.5px"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "-0.012em"
  body:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "0em"
  body-small:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "12.5px"
    fontWeight: 400
    lineHeight: 1.5
  meta:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "11.5px"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "10px"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "0.07em"
  figure:
    fontFamily: "Spline Sans Mono, ui-monospace, monospace"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.5
  code:
    fontFamily: "Spline Sans Mono, ui-monospace, monospace"
    fontSize: "11.5px"
    fontWeight: 400
    lineHeight: 1.6
rounded:
  xs: "4px"
  sm: "6px"
  md: "8px"
  lg: "12px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
  page: "72px"
components:
  button:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    height: "28px"
    padding: "0 11px"
  button-primary:
    backgroundColor: "{colors.indigo}"
    textColor: "{colors.panel}"
    rounded: "{rounded.sm}"
    height: "28px"
  button-primary-hover:
    backgroundColor: "{colors.indigo-hover}"
  button-danger:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.failed}"
    rounded: "{rounded.sm}"
    height: "28px"
  input:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    rounded: "{rounded.sm}"
    padding: "6px 9px"
  status-pill:
    backgroundColor: "{colors.sunken}"
    textColor: "{colors.ink-secondary}"
    rounded: "{rounded.pill}"
    height: "20px"
  panel:
    backgroundColor: "{colors.panel}"
    rounded: "{rounded.md}"
    padding: "16px"
  table-head-cell:
    textColor: "{colors.ink-tertiary}"
    typography: "{typography.label}"
    padding: "7px 16px"
---

# Design System: Workflows web

## Overview

**Creative North Star: "The Quiet Console"**

This is a screen somebody leaves open for an hour and glances at from across the room, then reads closely to
answer one question. It is cool paper and one indigo voice: nothing glows, nothing pulses for decoration, and the
only saturated colour on the page is a state. The console earns attention by being orderly — a hairline grid, one
aligned table, figures that line up under figures — never by being loud.

Every page is built from the same three moves: a band of small tracked labels over tabular figures, a single
hairline-ruled panel per job, and state colour confined to a pill, a tag or a meter. The Run page puts the thing
that is waiting on a person above the Run's own description; the library puts the same alert above the table.
Chrome recedes so the answer does not have to be hunted.

Rejected deliberately: the monitoring-dashboard reflex. No coloured gradient header, no same-size icon-and-heading
card grid, no ring gauge or sparkline standing in for content, no oversized hero metric with a small label under
it. The page that a category ships by default was chosen here as the _bar to reach_, and then executed straight.

**Key Characteristics:**

- Cool paper ground (`#f6f7f9`) with white panels; the same scale inverted on `#0a0c10` in dark.
- One accent (indigo `#4f46e5`); every other colour is a state with a soft fill and a matching hairline.
- Archivo for language, Spline Sans Mono for every figure, id, path and code sample.
- 1 px hairlines instead of shadows; the shadow ladder is reserved for things that float over the page.
- Tabular figures everywhere a number can change.

## Colors

A restrained palette: neutrals tinted cool, one indigo accent, and five state roles that each own a text, soft
fill and hairline.

### Primary

- **Indigo** (`#4f46e5`, dark `#8f8bf7`): primary buttons, links, the current phase bead, focus rings, and the
  `live` tag. Its soft fill (`#eef0ff`) marks the selected row and the current phase cell.

### Neutral

- **Paper** (`#f6f7f9`): the page field behind panels; the ground the whole shell is read against.
- **Panel** (`#ffffff`): every panel, popover, dialog and input. Never tinted for emphasis — emphasis is a border.
- **Panel soft** (`#fbfbfd`): table heads, the figure band, and the quiet half of a two-tone row.
- **Sunken** (`#f1f3f7`): code blocks, segmented-control tracks, collapsed-control fills.
- **Hairline** (`#e6e8ee`) and **Hairline strong** (`#d3d7e0`): the only two border values; strong is for inputs
  and buttons that must be found, hairline for structure.
- **Ink** (`#0d1117`), **Ink secondary** (`#59616e`), **Ink tertiary** (`#626b77`): three text weights. Tertiary is
  for tracked labels and table heads only, never for a paragraph.

### Tertiary (state colours)

- **Settled** (`#0d7a46` on `#e8f7ef`): a Unit that finished.
- **Live** (`#1f5ed8` on `#eaf1ff`): running, and the `live` tag next to a status.
- **Caution** (`#9a5b07` on `#fdf4e3`): stopped or interrupted.
- **Failed** (`#c02626` on `#fdeeee`): a failed Unit or Run, and destructive controls.
- **Repair** (`#7133d6` on `#f3edfd`): a Unit being repaired.
- **Attention** (`#b45309` on `#fdf3e5`, border `#f2d9ad`): a person is needed. The strongest state in the
  system, and the only one whose border may be drawn at full strength on a whole panel.

### Named Rules

**The State-Inside-a-Pill Rule.** A state colour fills a pill, a tag, a meter or a single bead — never a panel, a
row, or a header. The one exception is the attention panel, whose whole surface may tint because a person is
blocking the Run.

**The No Gray Rule.** Secondary text on a coloured surface is tinted from that colour's own hue, not gray. A gray
sentence inside an amber panel is a defect.

## Typography

**Display / Body Font:** Archivo (variable 400–600, self-hosted at `/fonts/archivo-*.woff2`), with the platform
sans as fallback. It carries a tight, modern grotesque with slightly squared terminals that stays legible at 11 px
and still reads as a display face at 19 px.

Both faces ship under the SIL Open Font License 1.1; the licence texts travel with the `.woff2` files in
`public/fonts/` as `OFL-Archivo.txt` and `OFL-SplineSansMono.txt`, because the built app (fonts included) is
published inside the npm package.

**Label / Figure Font:** Spline Sans Mono (400, `/fonts/spline-sans-mono-400-*.woff2`), the only monospace on the
page. Monospace means _this is data_: ids, paths, token counts, costs, timings, code, tool output. It is never used
as a "technical" costume for prose.

### Hierarchy

- **Display** (600, 19px, 1.2, −0.02em): the workflow or unit name at the top of a page. One per page.
- **Title** (600, 13.5px, 1.4, −0.012em): panel headings. Always paired with a count in a sunken pill.
- **Body** (400, 13px, 1.5): everything read in sentences; the question prompt is 13px at up to 78ch.
- **Body small** (400, 12.5px, 1.5): table cells, activity rows, transcript text.
- **Meta** (400, 11.5px, 1.45): timings beside a row, breadcrumb ids, tag text.
- **Label** (600, 10px, 1.4, 0.07em, uppercase): figure-band labels, table heads, activity kinds. Uppercase and
  tracked, never larger than 10.5px.
- **Figure** (Spline Sans Mono 400, 13px): every value in the figure band and every numeric table column, with
  `font-variant-numeric: tabular-nums`.
- **Code** (Spline Sans Mono 400, 11.5px, 1.6): code blocks, JSON, tool output, numbered lines.

### Named Rules

**The Two-Voice Rule.** Language is Archivo; data is Spline Sans Mono. A figure set in Archivo, or a sentence set
in mono, is a defect — the reader uses the face switch to know whether a number can be compared.

**The Real Scale Rule.** Six steps only: 19 / 13.5 / 13 / 12.5 / 11.5 / 10–10.5. A new size is a new role, and a
role must be used on at least three surfaces before it earns a step.

## Layout

A single centred column, max-width 1320px, 20px side padding (12px under 720px), 18px top and 72px bottom. Panels
stack with a 14px gap; inside a panel, 16px padding and 42px minimum header height. The 4 px spacing rhythm runs
4 / 8 / 12 / 16 / 20.

The Run page order is fixed: breadcrumb → run header with the
figure band → attention panel (only when a person is needed) → phase stepper → Units table → result and activity in
a two-column grid (one column under 1000px) → errors. Under 720px the attention panel is reordered above the run
header, so a phone's first screen is the question.

The figure band is one row of equal, hairline-divided cells whose width follows their content; on a phone it
scrolls sideways with a mask fade at the right edge instead of stacking into a wall of tiles. Tables scroll
horizontally inside a focusable region once their columns exceed the viewport (the Units table does below roughly
1100px); the phone never reflows a table into cards.

**The One Table Rule.** A page has one structural table. Lists of Runs, Units and attempts are tables; everything
else is a panel of rows, never a grid of cards.

## Elevation & Depth

Flat by construction: structure is drawn with 1 px hairlines, never with shadows. The shadow ladder exists only for
surfaces that float over the page — toasts and the pairing dialog — plus a single low shadow on the attention panel
to lift it off the paper.

**Shadow Vocabulary:**

- `--shadow-1` (`0 1px 2px rgb(13 17 23 / 0.05)`): buttons at rest; the attention panel.
- `--shadow-2` (`0 4px 10px -2px rgb(13 17 23 / 0.08), 0 1px 3px rgb(13 17 23 / 0.06)`): the skip link.
- `--shadow-3` (`0 16px 40px -12px rgb(13 17 23 / 0.28), 0 2px 8px rgb(13 17 23 / 0.08)`): toasts, the dialog.

### Named Rules

**The Hairline Rule.** If two regions need separating on the page, use a 1 px border or a 14px gap. A shadow means
the element is floating; a panel resting on the page never casts one.

## Shapes

Gently curved, never round for decoration: 4px for tags, small buttons and table-adjacent controls; 6px for
buttons, inputs and code blocks; 8px for panels; 12px for the dialog; fully rounded (999px) only for status pills,
count pills and the connection indicator.

Borders are 1px at all times; there is no 2px border anywhere, and a selected or active state is expressed by border
colour, a soft fill, or an inset underline on the current phase cell — never by a thicker border and never by a bar
down one side of a box.

## Components

**Buttons.** Compact and quiet. 28px tall (26px small, 22px extra-small), 6px radius, 1px `--border-strong`, panel
fill, 500-weight 12.5px Archivo, `--shadow-1`. Hover raises the border to `--fg-3` and the fill to `--sunken`;
active moves 0.5px down; disabled drops to 45% opacity and loses its shadow. Primary is indigo with a white inset
highlight; danger is a panel with `--err` text and a `--err-line` border that fills `--err-soft` on hover; ghost has
no border or shadow and gains a sunken fill on hover.

**Status pills and tags.** A pill is 20px tall, fully rounded, 11.5px at 550 weight, with a 5px dot in
`currentColor`; running and repairing animate the dot's opacity only, and reduced motion holds it at full opacity.
A tag is 18px tall, 4px radius, 10.5px at 600 weight — the denser sibling, used inside cells.

**Panels.** Panel fill, 1px hairline, 8px radius. The header is 42px minimum with a Title heading and optional
sunken count pill; work goes in a 16px-padded body. A panel with `data-attention` swaps its border and heading to
`--attention` and may tint its ground.

**Figure band.** Hairline-divided cells of a 10px tracked Label over a 13px tabular Figure, on `--surface-2`.

**Phase stepper.** Equal-width cells, one per phase, never proportional to work; a 20px bead carries the index (a
check mark once done, indigo once current), the name truncates with an ellipsis, and the current cell gains a soft
indigo wash and a 2px inset indigo underline.

**Tables.** Panel-soft head with 10.5px tracked uppercase labels over a hairline; 7px × 16px cells; a row resolves
its state with `data-status` tinting (a failed or waiting row gets a 5–7% state wash), and `data-row-link` marks the
one focusable cell per row so arrow keys and j/k move between rows.

**Inputs.** Panel fill, 1px `--border-strong`, 6px radius, 6px × 9px padding; hover raises the border, focus swaps it
to indigo with a 3px 16%-opacity ring and no default outline.

**Toasts.** Stacked bottom-right, 12.5px, `--shadow-3`, with a 6px radius; tone changes the border, never the fill
except for attention.

### Signature Component: the attention panel

The panel that answers "is anything waiting on me?". It sits directly under the run header, above the phase
stepper and the Units table (and is reordered above the run header on a phone), carries `data-attention`, and opens
a single card per pending interaction: a 12px uppercase
600 attention-coloured kind, then the header in 12px, then the question itself as a 13.5px w600 line, then the
options as one-click buttons with the first option primary. Its automation deadline sits beside the timestamp in an
attention tag, so a reader can see how long the default will wait.

## Do's and Don'ts

### Do:

- Do put the attention panel directly under the run header (and above it on a phone), and above the table in the
  library.
- Do set every figure, id, path and code sample in Spline Sans Mono with `tabular-nums`.
- Do keep state colour inside pills, tags, meters and beads; use `data-attention` only for a person-blocking state.
- Do separate regions with a 1px hairline or a 14px gap and reserve `--shadow-3` for toasts and the dialog.
- Do keep the phase stepper's cells equal width whatever the Unit count.
- Do make a scrolling region a tab stop (`tabIndex={0}`, `role="region"`, `aria-label`) **only while it actually
  overflows** — the `ScrollRegion` component measures with `ResizeObserver` and drops the stop when
  `scrollWidth === clientWidth`, so no keyboard user lands on a region with nothing to scroll.
- Do honour `prefers-reduced-motion` by holding the running dot at full opacity and removing all transitions.
- Do give any `role="radiogroup"` one tab stop (the checked option, `tabIndex={0}`; the rest `-1`) and move the
  selection with ←/→/↑/↓ through `radioKeys`, wrapping at both ends.
- Do keep every control and stand-alone link at least 24 px tall (28 px for buttons and inputs, a 40 px row for a
  table's row link) below 720 px, where a finger replaces the cursor.

### Don't:

- Don't use a state colour as a panel fill, a header background, or a row stripe on the left edge.
- Don't add a second structural table to a page, or turn a list into a grid of cards.
- Don't set body copy in monospace, or figures in Archivo.
- Don't use the 10.5px tracked uppercase label as a kicker above a heading; it belongs to figures and table heads.
- Don't introduce new sizes outside the six-step scale, or a border thicker than 1px.
- Don't put a shadow on a resting panel, or a colored glow anywhere.
- Don't ship an empty line where a question belongs: the attention panel must show the ask, falling back to the
  question's header when a payload carries no prompt.

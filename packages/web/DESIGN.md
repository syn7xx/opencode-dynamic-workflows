---
name: Workflows web
description: The browser surface of opencode-dynamic-workflows — a quiet operational console for live Workflow Runs.
colors:
  paper: "#e6e8ed"
  panel: "#fbfbfc"
  panel-soft: "#f2f3f6"
  sunken: "#e2e5ea"
  hairline: "#d4d8df"
  hairline-strong: "#a8b0bc"
  ink: "#141920"
  ink-secondary: "#525a67"
  ink-tertiary: "#5f6773"
  indigo: "#4b45d4"
  indigo-hover: "#3f39b6"
  indigo-soft: "#e9eafc"
  indigo-line: "#cbcbf7"
  settled: "#0e6f42"
  settled-soft: "#e4f3eb"
  live: "#1c57c2"
  live-soft: "#e6eeff"
  caution: "#8d5305"
  caution-soft: "#faf0dc"
  failed: "#b22323"
  failed-soft: "#fae9e9"
  repair: "#682ec7"
  repair-soft: "#f0eafd"
  attention: "#a34d07"
  attention-soft: "#fcf0e0"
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
    fontSize: "20px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  title:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "-0.012em"
  body:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "0em"
  body-small:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.5
  meta:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "0.06em"
  figure:
    fontFamily: "Spline Sans Mono, ui-monospace, monospace"
    fontSize: "12.5px"
    fontWeight: 400
    lineHeight: 1.5
  code:
    fontFamily: "Spline Sans Mono, ui-monospace, monospace"
    fontSize: "12.5px"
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

- Soft paper ground (`#e6e8ed`) with near-white panels (`#fbfbfc`); the same scale inverted on `#0a0c10` in dark.
- One accent (indigo `#4b45d4`); every other colour is a state with a soft fill and a matching hairline.
- Archivo for language, Spline Sans Mono for every figure, id, path and code sample.
- 1 px hairlines instead of shadows; the shadow ladder is reserved for things that float over the page.
- Tabular figures everywhere a number can change.
- One theme source: every palette value is a `light-dark()` pair, and `color-scheme` alone picks the side. The OS is
  followed by default; the top bar's switch pins light or dark.

## Colors

A restrained palette: neutrals tinted cool, one indigo accent, and five state roles that each own a text, soft
fill and hairline.

Every value below is written once as `--token: light-dark(#light, #dark)` in `:root`; the dark column is not a
separate block. `color-scheme` selects the side, so a theme is switched by one attribute and the two palettes can
never drift apart.

### Primary

- **Indigo** (`#4b45d4`, dark `#8f8bf7`): primary buttons, links, the current phase bead, focus rings, and the
  `live` tag. Its soft fill (`#e9eafc`) marks the selected row and the current phase cell.

### Neutral

- **Paper** (`#e6e8ed`): the page field behind panels; the ground the whole shell is read against. A step darker
  than white on purpose: a screen watched for an hour should not glare, and a panel should be found by its hairline
  rather than by being the brightest thing on it.
- **Panel** (`#fbfbfc`): every panel, popover, dialog and input. A whisper off white, so it separates from the
  paper by a subtle step rather than by contrast. Never tinted for emphasis — emphasis is a border.
- **Panel soft** (`#f2f3f6`): table heads, the figure band, and the quiet half of a two-tone row.
- **Sunken** (`#e2e5ea`): code blocks, segmented-control tracks, collapsed-control fills.
- **Hairline** (`#d4d8df`) and **Hairline strong** (`#a8b0bc`): the only two border values; strong is for inputs
  and buttons that must be found, hairline for structure.
- **Ink** (`#141920`), **Ink secondary** (`#525a67`), **Ink tertiary** (`#5f6773`): three text weights. Tertiary is
  for tracked labels and table heads only, never for a paragraph.

### Tertiary (state colours)

- **Settled** (`#0e6f42` on `#e4f3eb`): a Unit that finished.
- **Live** (`#1c57c2` on `#e6eeff`): running, and the `live` tag next to a status.
- **Caution** (`#8d5305` on `#faf0dc`): stopped or interrupted.
- **Failed** (`#b22323` on `#fae9e9`): a failed Unit or Run, and destructive controls.
- **Repair** (`#682ec7` on `#f0eafd`): a Unit being repaired.
- **Attention** (`#a34d07` on `#fcf0e0`, border `#e7d0a5`): a person is needed. The strongest state in the
  system, and the only one whose border may be drawn at full strength on a whole panel.

### Named Rules

**The State-Inside-a-Pill Rule.** A state colour fills a pill, a tag, a meter or a single bead — never a panel, a
row, or a header. The one exception is the attention panel, whose whole surface may tint because a person is
blocking the Run.

**The No Gray Rule.** Secondary text on a coloured surface is tinted from that colour's own hue, not gray. A gray
sentence inside an amber panel is a defect.

## Typography

**Display / Body Font:** Archivo (variable 400–600, self-hosted from `src/fonts/` so Vite copies it into the
hashed `assets/` directory and the Gateway can cache it forever), with the platform
sans as fallback. It carries a tight, modern grotesque with slightly squared terminals that stays legible at 11 px
and still reads as a display face at 19 px.

Both faces ship under the SIL Open Font License 1.1; the licence texts travel with the `.woff2` files in
`public/fonts/` as `OFL-Archivo.txt` and `OFL-SplineSansMono.txt`, because the built app (fonts included) is
published inside the npm package.

**Label / Figure Font:** Spline Sans Mono (400, `/fonts/spline-sans-mono-400-*.woff2`), the only monospace on the
page. Monospace means _this is data_: ids, paths, token counts, costs, timings, code, tool output. It is never used
as a "technical" costume for prose.

### Hierarchy

- **Display** (600, `--text-display` 20px, 1.2, −0.02em): the workflow or unit name at the top of a page. One per page.
- **Title** (600, `--text-title` 15px, 1.4, −0.012em): panel headings. Always paired with a count in a sunken pill.
- **Body** (400, `--text-md` 14px, 1.5): everything read in sentences; the question prompt is 14px at up to 78ch.
- **Body small** (400, `--text-sm` 13px, 1.5): table cells, activity rows, transcript text.
- **Meta** (400, `--text-meta` 12px, 1.45): timings beside a row, breadcrumb ids, tag text.
- **Label** (600, `--text-label` 11px, 1.4, 0.06em, uppercase): figure-band labels, table heads, activity kinds.
- **Figure** (Spline Sans Mono 400, `--text-code` 12.5px): every value in the figure band and every numeric table
  column, with `font-variant-numeric: tabular-nums`.
- **Code** (Spline Sans Mono 400, `--text-code` 12.5px, 1.6): code blocks, JSON, tool output, numbered lines.

### Named Rules

**The Two-Voice Rule.** Language is Archivo; data is Spline Sans Mono. A figure set in Archivo, or a sentence set
in mono, is a defect — the reader uses the face switch to know whether a number can be compared.

**The Real Scale Rule.** Seven token steps only, and every size in the sheet names one: 20 / 15 / 14 / 13 / 12.5 /
12 / 11 (`--text-display` … `--text-label`). A new size is a new role, and a role must be used on at least three
surfaces before it earns a step. Reading size is 14px — the app is read, not glanced at — and nothing that carries a
sentence ever drops below 13px; 11px belongs to tracked uppercase labels alone.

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

**The One Source of Colour Rule.** A colour is defined once, as a `light-dark()` pair, and read through a variable.
Never write a hex value into a rule, never add a `@media (prefers-color-scheme)` block, and never set a colour that
differs between themes outside this list — the theme switch works precisely because `color-scheme` is the only thing
that changes.

**The Remembered Theme Rule.** The theme has three states — system, light, dark — cycled by one 28px top-bar button
whose icon (sun, moon, split disc) and label name the current state. A pinned choice persists in `localStorage` under
`workflows.theme` and is re-applied before first paint by `public/theme-init.js`, so a pinned theme never flashes the
other one. "System" removes the pin rather than storing a third value.

## Shapes

Gently curved, never round for decoration: 4px for tags, small buttons and table-adjacent controls; 6px for
buttons, inputs and code blocks; 8px for panels; 12px for the dialog; fully rounded (999px) only for status pills,
count pills and the connection indicator.

Borders are 1px at all times; there is no 2px border anywhere, and a selected or active state is expressed by border
colour, a soft fill, or an inset underline on the current phase cell — never by a thicker border and never by a bar
down one side of a box.

## Components

**Buttons.** Compact and quiet. 28px tall (26px small, 22px extra-small), 6px radius, 1px `--border-strong`, panel
fill, 500-weight 13px Archivo, `--shadow-1`. Hover raises the border to `--fg-3` and the fill to `--sunken`;
active moves 0.5px down; disabled drops to 45% opacity and loses its shadow. Primary is indigo with a white inset
highlight; danger is a panel with `--err` text and a `--err-line` border that fills `--err-soft` on hover; ghost has
no border or shadow and gains a sunken fill on hover.

**Status pills and tags.** A pill is 20px tall, fully rounded, 12px at 550 weight, with a 5px dot in
`currentColor`; running and repairing animate the dot's opacity only, and reduced motion holds it at full opacity.
A tag is 18px tall, 4px radius, 11px at 600 weight — the denser sibling, used inside cells.

**Panels.** Panel fill, 1px hairline, 8px radius. The header is 42px minimum with a Title heading and optional
sunken count pill; work goes in a 16px-padded body. A panel with `data-attention` swaps its border and heading to
`--attention` and may tint its ground.

**Figure band.** Hairline-divided cells of an 11px tracked Label over a 12.5px tabular Figure, on `--surface-2`.

**Phase stepper.** Equal-width cells, one per phase, never proportional to work; a 20px bead carries the index (a
check mark once done, indigo once current), the name truncates with an ellipsis, and the current cell gains a soft
indigo wash and a 2px inset indigo underline.

**Tables.** Panel-soft head with 11px tracked uppercase labels over a hairline; 7px × 16px cells; a row resolves
its state with `data-status` tinting (a failed or waiting row gets a 5–7% state wash), and `data-row-link` marks the
one focusable cell per row so arrow keys and j/k move between rows.

**Inputs.** Panel fill, 1px `--border-strong`, 6px radius, 6px × 9px padding; hover raises the border, focus swaps it
to indigo with a 3px 16%-opacity ring and no default outline.

**Toasts.** Stacked bottom-right, 13px, `--shadow-3`, with a 6px radius; tone changes the border, never the fill
except for attention.

**Theme switch.** One ghost extra-small button at the end of the top bar: a 14px authored SVG (sun / moon / split
disc) plus the current state's name at 12px, hidden below 720px so the bar keeps one row. It cycles
system → light → dark; its `title` and `aria-label` name both the current state and the next one. Lighter than the
connection pill beside it, because the theme is a preference and not a status.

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
- Do add every new colour as a `light-dark()` pair in `:root`, and check a new control in both themes before
  shipping it.

### Don't:

- Don't use a state colour as a panel fill, a header background, or a row stripe on the left edge.
- Don't add a second structural table to a page, or turn a list into a grid of cards.
- Don't set body copy in monospace, or figures in Archivo.
- Don't use the 10.5px tracked uppercase label as a kicker above a heading; it belongs to figures and table heads.
- Don't introduce new sizes outside the six-step scale, or a border thicker than 1px.
- Don't put a shadow on a resting panel, or a colored glow anywhere.
- Don't ship an empty line where a question belongs: the attention panel must show the ask, falling back to the
  question's header when a payload carries no prompt.
- Don't add a second `prefers-color-scheme` block or a per-theme override elsewhere: a theme difference belongs in
  the token's `light-dark()` pair, or the switch silently stops covering it.
- Don't build the theme control as a dropdown or a two-state toggle: three states (system, light, dark) are cycled by
  one button, and system must stay reachable.

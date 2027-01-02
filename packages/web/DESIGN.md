---
name: Workflows web
description: The browser surface of opencode-dynamic-workflows — a working card drawer for live Workflow Runs.
colors:
  paper: "#e9edea"
  rail: "#e2e8e4"
  card: "#fcfdfc"
  card-soft: "#f2f5f3"
  sunken: "#e4e9e6"
  rule: "#cfd7d2"
  rule-strong: "#a7b3ad"
  ink: "#101a16"
  ink-secondary: "#4d5a55"
  ink-tertiary: "#5a6962"
  live-blue: "#1c5b8c"
  live-blue-hover: "#164a73"
  live-blue-soft: "#e5eef6"
  settled-green: "#146b46"
  settled-green-soft: "#e2f0e9"
  failed-red: "#a8271c"
  failed-red-soft: "#fbeae7"
  caution-amber: "#8a5a10"
  caution-amber-soft: "#faf0dd"
  repair-violet: "#5b3a92"
  repair-violet-soft: "#efeafa"
  attention-red: "#a8271c"
  attention-red-soft: "#fbeae7"
  tick-empty: "#6f7d76"
typography:
  display:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "25px"
    fontWeight: 600
    lineHeight: 1.05
    letterSpacing: "-0.018em"
  title:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "19px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.012em"
  body:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "13.5px"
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
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "0.07em"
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
  xs: "2px"
  sm: "3px"
  md: "4px"
  lg: "6px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "7px"
  md: "12px"
  lg: "14px"
  xl: "18px"
  rail: "238px"
components:
  button:
    backgroundColor: "{colors.card}"
    textColor: "{colors.ink}"
    rounded: "{rounded.xs}"
    height: "28px"
    padding: "0 10px"
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.card}"
    rounded: "{rounded.xs}"
    height: "28px"
  button-primary-hover:
    backgroundColor: "{colors.live-blue}"
  button-danger:
    backgroundColor: "{colors.card}"
    textColor: "{colors.failed-red}"
    rounded: "{rounded.xs}"
    height: "28px"
  input:
    backgroundColor: "{colors.card}"
    textColor: "{colors.ink}"
    rounded: "{rounded.xs}"
    padding: "6px 8px"
  status-pill:
    backgroundColor: "{colors.card-soft}"
    textColor: "{colors.ink-secondary}"
    rounded: "{rounded.xs}"
    height: "19px"
  tag:
    backgroundColor: "{colors.card-soft}"
    textColor: "{colors.ink-secondary}"
    rounded: "{rounded.xs}"
    height: "19px"
  card:
    backgroundColor: "{colors.card}"
    rounded: "{rounded.md}"
    padding: "12px 14px"
  rail-row:
    backgroundColor: "{colors.rail}"
    textColor: "{colors.ink}"
    padding: "7px 12px 8px 14px"
  tick:
    backgroundColor: "{colors.card}"
    textColor: "{colors.ink-tertiary}"
    rounded: "{rounded.xs}"
    size: "16px"
  table-head-cell:
    textColor: "{colors.ink-secondary}"
    typography: "{typography.label}"
    padding: "7px 8px"
---

# Design System: Workflows web

## Overview

**Creative North Star: "The Working Card Drawer"**

This is the drawer a reference library keeps behind the desk: every Run is a card standing in a rack, and the card you
pull is typed, ruled and ticked by hand. It is read twice — glanced at from across the room to see whether anything is
blocked, then read closely to answer one question about one Unit — so the screen is built to reward both distances.

Two moves carry the whole app. A rack down the left lists every Run as a row with its own progress ticked inside it, so
the state of the whole desk is legible without opening anything. The open Run is a single card: a typed band of figures,
a strip of index tabs for the phases, and the Units as a tray of index cards — one card per Unit, one card per line. The
tick is the signature: a small square holding a check, a cross or a wedge, so a card's state survives colour blindness
and a scan down the tray's left column reads like a worked ledger. The only mark allowed to burn at full strength is the
one thing waiting on a person.

Rejected deliberately: the monitoring-dashboard reflex. No row of equal stat tiles with icons, no ring gauge or sparkline
standing in for content, no card grid, no coloured header. Where a coloured plate is used it means a person is blocking
a Run — the strongest statement the app can make, and one it makes once.

**Key Characteristics:**

- Cool green-grey paper (`#e9edea`) with the rail a step grayer (`#e2e8e4`), cards a whisper off white (`#fcfdfc`).
- One working accent (`#1c5b8c`) for links, focus and the current cue; every other colour is a state.
- Archivo for language, Spline Sans Mono for every figure, id, path and result key — both self-hosted.
- 1 px rules only; radii of 2–4 px; a shadow means the element floats.
- The tick as the unit of state, the index tab as the unit of progress.
- One theme source: every palette value is a `light-dark()` pair, and `color-scheme` alone picks the side.

## Colors

A restrained palette: neutrals tinted cool green, one working blue, and five state roles that each own a text, a soft
fill and a hairline.

Every value is written once as `--token: light-dark(#light, #dark)` in `:root`; the dark side is not a separate block.
`color-scheme` selects which half applies, so a theme switches by one attribute and the two renditions can never drift.

### Primary

- **Live Blue** (`#1c5b8c`, dark `#77b0dd`): links, the current phase tab's underline, focus rings, the running tick,
  and the `live` tag. Its soft fill (`#e5eef6`) marks a running row and the current phase tab.

### Tertiary (state)

- **Settled Green** (`#146b46` on `#e2f0e9`): a Unit that finished, and a closed phase tab.
- **Failed Red** (`#a8271c` on `#fbeae7`): a failed Unit or Run, and every destructive control.
- **Caution Amber** (`#8a5a10` on `#faf0dd`): stopped or interrupted work.
- **Repair Violet** (`#5b3a92` on `#efeafa`): a Unit being repaired.
- **Attention Red** (`#a8271c` on `#fbeae7` on light, `#e8544a` on `#2c1512` on dark): a person is needed. The
  strongest colour in the system, and the only one allowed a filled plate.

### Neutral

- **Paper** (`#e9edea`): the page field the cards are read against. A step down from white on purpose — a screen
  watched for an hour should not glare.
- **Rail** (`#e2e8e4`): the rack's ground, deliberately a step darker than the page so the drawer reads as a frame
  holding the work rather than another card.
- **Card** (`#fcfdfc`): every card, popover, dialog and input. Never tinted for emphasis — emphasis is a rule.
- **Card soft** (`#f2f5f3`): the tray ground the Units cards lie on, the figure band, quiet halves of a two-tone row.
- **Sunken** (`#e4e9e6`): code blocks, segmented-control tracks.
- **Rule** (`#cfd7d2`) and **Rule strong** (`#a7b3ad`): the only two border values. Strong is for inputs, buttons and
  the top edge of the Units tray; rule is for structure, including the hairline inside a Unit card.
- **Ink** (`#101a16`), **Ink secondary** (`#4d5a55`), **Ink tertiary** (`#5a6962`): three text weights. Tertiary is for
  a disabled mark only, never for a paragraph or a label.
- **Tick empty** (`#6f7d76`): the unfilled tick in the rail. Dark enough to read as a mark (≥3:1 on the rail in both
  themes).

### Named Rules

**The Reserved Red Rule.** Attention red means one thing: a person is blocking a Run. It fills a plate, an edge, or a
single cell — and it appears at most once per surface as a fill. Never decorative, never a hover colour, never used for
a generic error (that is Failed Red).

**The One Source of Colour Rule.** A colour is defined once, as a `light-dark()` pair, and read through a variable.
Never write a hex value into a rule, never add a `prefers-color-scheme` block, and never set a colour that differs
between themes outside the token list.

## Typography

**Display / Body Font:** Archivo (variable 400–600, self-hosted from `src/fonts/` so Vite copies it into the hashed
`assets/` directory and the Gateway can cache it forever), with the platform sans as fallback. A tight grotesque with
slightly squared terminals that stays legible at 11 px and carries a name at 25 px.

**Label / Figure Font:** Spline Sans Mono (400), the only monospace on the page. Monospace means _this is data_: ids,
paths, token counts, costs, timings, code, tool output. It is never a "technical" costume for prose.

Both faces ship under the SIL Open Font License 1.1; the licence texts travel in `public/fonts/` as `OFL-Archivo.txt`
and `OFL-SplineSansMono.txt`, because the built app (fonts included) is published inside the npm package.

### Hierarchy

- **Display** (600, 25px, 1.05, −0.018em): the workflow or Unit name at the top of a card. One per page.
- **Title** (600, 19px, 1.2): figures in the band, and the ask itself inside the waiting card.
- **Body** (400, 13.5px, 1.5): everything read in sentences; the description is capped near 74ch.
- **Body small** (400, 12.5px, 1.5): card metadata, tick rows, transcript text.
- **Meta** (400, 12px, 1.45): timings beside a row, breadcrumb ids, tag text.
- **Label** (600, 11px, 1.4, 0.07em, uppercase): band labels, figure keys, phase tab names.
- **Figure** (Spline Sans Mono 400, 12.5px): every value in the band and every numeric column, with
  `font-variant-numeric: tabular-nums`.
- **Code** (Spline Sans Mono 400, 12.5px, 1.6): code blocks, JSON, tool output, numbered lines.

### Named Rules

**The Two-Voice Rule.** Language is Archivo; data is Spline Sans Mono. A figure set in Archivo, or a sentence set in
mono, is a defect — the reader uses the face switch to know whether a number can be compared.

**The Real Scale Rule.** Seven steps only: 25 / 19 / 13.5 / 12.5 / 12 / 11 plus the 12.5 figure step. Nothing carrying
a sentence drops below 12.5 px; 11 px belongs to tracked labels, figures and the tick glyph alone.

## Layout

A fixed 238 px rail holding the rack, beside `1fr` of work: breadcrumb, the Run's card, then a `1fr / 328px` split with
the Units tray on the left and the ask, notes and result in the right column. Side padding is 18 px (12 px under 720 px),
12 px between regions, a 12 px gap inside the split.

The Run card's order is fixed: card head (name, id, state pills) → description → the figure band → the controls strip.
The band and the controls cancel the card's side padding and rule their own edges, so whichever comes last closes the
card with no blank strip beneath it.

Breakpoints: the split collapses to one column at 1040 px and the ask moves **above** the Units tray, because a blocked
Run outranks its list on a narrow screen too. The rail folds into a horizontal strip under the top of the page at
900 px, and its rows scroll sideways with the red edge turned into a bottom edge. Under 720 px the band scrolls
sideways with a mask fade instead of stacking into a wall of tiles, and every control clears 28 px.

**The One Register Rule.** A page has one structural list of work: the Units. Activity, the result and the ask are
panels of rows. A list never becomes a multi-column grid of cards — the Units are index cards in one column, so the
register still reads down the page as a single sequence.

**The Honest Band Rule.** The figure band's cells share its width (`flex: 1 1 84px`) and hold at least what their
longest unbreakable word or figure needs (`min-width: min-content`). Nothing is ever truncated: a label may take a
second line, and the band takes a second row rather than cutting a figure. Each cell is a column — label above, figure
below — so figures in a row share one baseline however many lines a label took. The Units cell grows faster
(`flex: 1.6 1 140px`) because it carries a meter and a live count. Under 720 px the band scrolls sideways with its mask
fade instead, which is the same honesty at a narrower width.

**The Hairline-By-Gap Rule.** The band draws its cell separations as a 1 px `gap` over a `--border`-coloured band, with
each cell repainting `--surface-2` on top. A `border-right` closes only at `:last-child`, which stops working the moment
the band wraps: a second row would have no rule above it, and row one would keep a stray tick at the band's edge. The
gap draws every separation in both directions for any number of rows, so a wrapped band still reads.

**The Short Label Rule.** A band label names its figure in one word where it can — "Budget", not "Budget · output",
because the figure beside it is already output tokens and the cell's `title` states exactly what is counted. A label
long enough to wrap costs the whole band a line and 17 px of height, which is a real price for a word the figure
already implies.

**The Register Owns Its Shape Rule.** What the Units tray shows, and how it folds, is decided by the tray's own width
through a container query on `.phase-register`, never by a viewport breakpoint: the same viewport holds a 238 px rail on
one route and none on another, and the split collapses at its own threshold, so a viewport query cannot know how wide the
tray actually is. The order of sacrifice is the figure band's baseline first (its cells stack key over value under
560 px); nothing else folds — the Unit, its state, its figures and its actions survive at every width.

## Elevation & Depth

Flat by construction: structure is drawn with 1 px rules, never with shadows. The shadow ladder exists only for
surfaces that float over the page — toasts and the pairing dialog.

**Shadow Vocabulary:**

- `--shadow-1` (`0 1px 2px rgb(20 30 25 / 0.06)`): reserved for the one raised plate; buttons at rest carry no shadow.
- `--shadow-2` (`0 4px 11px -2px …`): the skip link when focused.
- `--shadow-3` (`0 20px 48px -12px rgb(20 30 25 / 0.30), 0 2px 8px …`): toasts, the dialog.

### Named Rules

**The Hairline Rule.** If two regions need separating, use a 1 px rule or a 12 px gap. A card resting on the page never
casts a shadow; a shadow means the element is floating.

## Shapes

Squarely curved, never round for decoration: 2 px for tags, ticks, inputs and small buttons; 3 px for code blocks and
notes; 4 px for cards and buttons; 6 px for the dialog. Full rounding (999px) is gone from the system — status pills are
2 px plates with a 5 px dot, because a tick is a square mark and the whole language follows from it.

Borders are 1 px at all times; there is no 2 px border anywhere. A selected or active state is expressed by a rule, a
soft fill or an inset underline — never by a thicker border, and never by a bar down one side of a box.

## Components

**The rail (rack).** Fixed 238 px, `position: sticky`, the app's navigation and overview at once. Each row carries the
workflow name at 13 px/600, the short id in mono at 11 px/ink-secondary, a tick strip of its Units, and the settled
count. The current row takes the card fill with a 1 px strong rule inset; hovering takes the sunken fill. A row whose Run
is waiting carries a 4 px attention edge on its right, which becomes a 3 px bottom edge in the folded mobile strip.

**The tick strip.** One `<b>` per Unit in ordinal order, 9 × 3 px, 2 px apart, capped at fourteen. Settled green, failed
red, running and repairing blue, stopped amber; the remainder stay at `--tick-empty` so the strip's full length is the
Run's Unit count and the filled part is how far it has got.

**Buttons.** Compact and quiet. 28 px tall (26 px small, 22 px extra-small), 2 px radius, 1 px `--border-strong`, card
fill, 500-weight 12.5 px Archivo, no shadow. Hover raises the border to `--fg-3` and the fill to `--surface-2`; disabled
drops to 45% opacity. Primary is ink-filled with a card-coloured label, turning live blue on hover; danger is a card with
failed-red text and a red line that fills red-soft on hover; ghost has no border and gains the sunken fill on hover.

An **icon plate** is the extra-small button with its label moved to a screen-reader span: a 22 px square holding one
authored 12 px glyph in `currentColor`, no visible text. Every glyph is sized in CSS on the plate — an SVG carrying only a
`viewBox` renders 0 × 0 and the control vanishes from the screen while staying in the DOM. A panel of icon plates is
permitted only where the glyph's meaning is unambiguous and the tooltip names the action in words.

**Status plates and tags.** A status plate is 19 px tall, 2 px radius, 11 px at 600 weight with a 5 px dot in
`currentColor`; running and repairing pulse the dot's opacity only, and reduced motion holds it at full opacity. A tag
is the same shape with a tracked 0.05em label. The attention tag is the only one filled at full strength.

**Cards.** Card fill, 1 px rule, 4 px radius; a 38 px minimum head carrying a Title and an optional sunken count plate,
with 12–14 px of body padding. A card with `data-attention` swaps its head to a filled attention plate with the ink
inverted, and may tint its body.

**The figure band.** Nine near-equal cells, rule-separated, on `--surface-2`, each an 11 px tracked Label over a 19 px
mono figure. `Stat` keeps a `was` ghost — the value the cell held a moment ago at 11 px in ink-tertiary — so the band
reads as a record rather than a snapshot. The Waiting cell is the one cell allowed `data-attention`: an attention-soft
fill with a 2 px underline, and its label reads Waiting.

**The index tabs (phases).** Equal-width cells on the tray's top edge, `flex: 1 1 0`, never proportional to the Unit
count. A closed phase takes the settled soft fill and its number is replaced by a CSS-drawn tick; the current phase takes
the card fill and an inset 2 px live-blue underline; each carries its `settled/total` in mono at 11 px.

**The Units tray (index cards).** One card per Unit, one card per line, 9 px apart inside 12 px of tray padding on a
`--surface-2` ground: a Run with twelve Units is a stack of twelve entries, not a wall of hairlines. Each card is three
parts, top to bottom. A label strip on `--surface-2` announces the entry before its name is read: the state mark, the
catalogue number in mono, then the state word at the far edge in tracked 11 px caps — the mark is the shape that survives
colour blindness, the word is what it means, and the strip takes the row's state colour, so a scan down the tray is a
worked record rather than a colour code. The body opens with the name at 13.5 px/600 that wraps rather than truncating,
with the actions keeping their own right edge, then what the Unit hangs off — subagent, phase, model id, result key,
typed marker — as a wrap of 12 px tags. The card closes on a ruled figure band: three equal cells across the card's own
width, each an 11 px tracked key beside its mono value on one baseline, so tokens, cost and time compare down the tray.
A failed card takes a 3% failed wash, band included; a card holding a pending interaction takes the attention plate on its
strip and an attention rule on its edge. Under 560 px the band's cells stack their key over their value rather than
truncating a cost.

**Inputs.** Card fill, 1 px `--border-strong`, 2 px radius, 6 × 8 px padding; hover raises the border, focus swaps it to
live blue with a 3 px 20%-opacity ring and no default outline.

**Toasts.** Stacked bottom-right, 12.5 px, `--shadow-3`, 3 px radius; tone changes the border, never the fill.

**The ask card.** The Run page's signature panel, pinned at `#run-waiting`. It exists only while something is pending,
and then its head is a filled attention plate reading "Waiting on you" with a count; each interaction opens as a card
whose ask is the largest sentence in the panel at title size, followed by one-click answer plates.
Each plate is full width with the value in 600 weight, its description beside it at meta size, and its key at the far
edge; the first plate is ink-filled so the default answer is unmistakable. A past automation deadline reads
"automation overdue", never a zero countdown.

**Theme switch.** One ghost extra-small button in the rail's foot: a 14 px authored SVG (sun / moon / split disc) plus
the state's name, hidden below 900 px. It cycles system → light → dark; its `title` and `aria-label` name both the
current state and the next one.

## Do's and Don'ts

### Do:

- Do keep the rail on every route, with every Run's own tick strip in its row — it is the app's overview, not decoration.
- Do set every figure, id, path and result key in Spline Sans Mono with `tabular-nums`.
- Do carry a row's state in the strip's mark (✓ ✕ ▸ ~ –) and name it in words beside the number, never in colour alone.
- Do write a new colour as a `light-dark()` pair in `:root`, and check the control in both themes before shipping.
- Do keep the ask above the Units tray under 1040 px, and the band a single sideways-scrolling row under 720 px.
- Do separate regions with a 1 px rule or a 12 px gap, and reserve `--shadow-3` for toasts and the dialog.
- Do keep the phase tabs equal width whatever the Unit count.
- Do make a scrolling list a tab stop only while it overflows — `ScrollRegion` measures and sets `data-overflow`,
  and the fade follows the same fact.
- Do honour `prefers-reduced-motion` by holding the running dot at full opacity and removing all transitions.

### Don't:

- Don't fill a card, a row or a header with a state colour. The attention plate is the single exception, and it means a
  person is blocking a Run.
- Don't add a second structural list of work to a page, and never turn the Units into a multi-column card grid.
- Don't set body copy in monospace, or figures in Archivo.
- Don't use attention red for anything but a blocking person — a generic error is Failed Red.
- Don't reintroduce full-round pills; the system's shape is square.
- Don't put a shadow on a resting card, or a coloured glow anywhere.
- Don't ship an empty line where a question belongs: the ask card falls back to the question's header, then to its
  origin, and never renders blank.
- Don't add a `prefers-color-scheme` block or a per-theme override elsewhere: a theme difference belongs in the token's
  `light-dark()` pair.
- Don't build the theme control as a dropdown or a two-state toggle: three states (system, light, dark) are cycled by one
  button, and system must stay reachable.
- Don't let a value widen the figure band; truncate it inside its own cell and keep the whole value in the cell's title.

---
paths:
  - "apps/web/**"
---

# Brand: how Renderism looks

The owner set this look. It is not re-decided per screen: a new screen is built from what is here, and anything missing is added here first. The values live in `apps/web/app/globals.css`; the page `/brand` in the running app shows all of it, including a picture of the layout. Look at that page before building or reviewing interface work.

## The idea
A drawing board. Neutral paper, graphite line, **blueprint blue** for what is drawn with intent, **canary yellow** (architects' tracing paper, a highlighter) for what has been marked or noted. The interface is quiet so that the renders are the only photographs on the screen.

## Name and logo
- The name is **Renderism**. In the logo it is set in capitals (`RENDERISM`); in sentences it is written "Renderism".
- Use `Logo`, `Wordmark` and `Mark` from `components/logo.tsx`. Do not rebuild them, recolour them, add effects, or set the name in another typeface. The favicon is `app/icon.svg`, the same mark.
- The mark is an R of three strokes (ruler, compass, set square) on a blueprint tile. It is never smaller than 16 px.

## Colour
Use the token (`bg-accent`, `text-ink-soft`, ...), never a literal colour in a component.

| Token | Name | For |
|---|---|---|
| `paper`, `surface`, `sunken` | Paper | Page, bars and cards, wells and placeholders |
| `line`, `line-strong`, `concrete` | Concrete | Hairlines, control borders, construction lines and disabled things |
| `ink`, `ink-soft`, `ink-faint` | Graphite | Text, secondary text, captions |
| `accent`, `accent-deep`, `accent-soft` | Blueprint | What the user can act on, and where they are: primary button, current phase, selected tool, links, focus ring, selected row |
| `trace`, `trace-soft`, `trace-line` | Canary | What has been marked or noted: a marked region on a render, a note, text selection, the floating list panel |
| `good`, `warn`, `bad` (each with `-soft`) | Status | Approved; needs changes or close to budget; failed, over budget, delete |

- Proportion on a working screen: mostly paper and graphite, blueprint in a few places, canary in fewer. If a screen looks blue or yellow at a glance, it has too much.
- **Nothing with a hue sits behind, around or over a render at rest.** The surround of an image is paper, sunken, or the dark viewer. Blueprint and canary panels may float near an image; they do not frame it. This is why the assistant's column is on `surface`, not canary: it is too large an area beside the renders.
- One primary (blueprint) button per view. Canary is never a button colour.
- Status colours mean status and nothing else. Canary is not a warning; `warn` is.
- Text on blueprint is white. Text on canary is `ink`. `ink-faint` is the lightest text allowed on paper, surface, sunken and canary paper (all at least 4.5:1); do not go lighter.
- No gradients, no tinted shadows, no translucent colour washes.

## Type
One family, **Archivo**, loaded once in `app/layout.tsx` with its width axis. Three widths, each with a job:

| Class | Cut | For |
|---|---|---|
| `wordmark` | widest, black | The name only |
| `display` | wide, extra bold | Page titles (one per page), 30 px and up |
| (default) | normal | Everything else: 20 px semibold section titles, 15 px semibold panel and card titles, 14 px text, 13 px secondary, 12 px captions |
| `figures` | narrow, tabular digits | Every number the user compares or reads as a measure: sizes, prices, counts, versions, lens and exposure values |

- Sentence case everywhere. No capitals for labels or headings; the wordmark is the only capitals.
- No second typeface. The system monospace (`font-mono`) is for code the agent shows, nothing else.
- No text under 12 px. Lines of running text stay under about 70 characters.

## Icons
- One set: `lucide-react`, imported by name. The 1.5 px line is set globally in `globals.css`; do not set a stroke width per icon. Sizes: 16 px in text and buttons, 18 px in the tool rail.
- **One icon, one meaning.** The table on `/brand` is the vocabulary (select, compare, mark a region, approve, views, versions, materials, light, outside, inside, ...). Reuse those; when a new meaning needs an icon, add it to that page in the same change.
- An icon without a label has an accessible name and a tooltip. No emoji, no filled or two-tone icons, no icons as decoration.

## Shape and depth
- Corners by rank: images 6 px (`rounded-md`), controls 10 px (`rounded-lg`), tool buttons 14 px (`rounded-xl`), panels, cards and dialogs 20 px (`rounded-2xl`). In the full-size viewer an image has square corners.
- Depth comes from hairlines. One shadow exists, `shadow-float`, for things that float over the canvas: the tool rail, floating panels, menus, tooltips. Never on an image, never on a card that sits in the page.

## Layout of a project screen
The picture at the top of `/brand` is the target, built by issue #56. A project is a set of views: the phases across the top are what you do, the views down the left are what you do it to.

- **Top bar** (56 px, `surface`): the mark (leads to all projects), the project's name, the **phases** in the middle, then the running indicator, what has been spent of the budget and the project's settings.
- **Phases** are text, with a blueprint dot under the current one: **Model** (what the user brings: views, the model file, its materials), **Look** (references, sample renders, approving the look), **Render** (views, versions, comparing, marking, approving), **Deliver** (the chosen renders and their downloads). The current phase is kept in the address, so a reload or a shared link opens the same phase. Video and Tour will follow to the right; a phase that does not work yet is not shown.
- A phase is a place, not a gate: every phase can be opened at any time, and an empty one says in one sentence what it will hold and in one what to do next. Exterior and interior are groups inside Look and Render, never phases, and neither waits for the other.
- **Running indicator** (top bar, after the phases): present only while something is running or waiting, as "Rendering 1 of 2". It opens a small list of what runs, what waits and what failed since the screen was opened, each failure with its reason in plain words; when only failures are left it says how many failed until they are cleared. There is no activity list on the page.
- **Tool rail** (left, floating, `surface`, `shadow-float`): the tools of the current phase that work today as icon buttons, at most about eight, the selected one in blueprint. Every tool has a name and a single-key shortcut in its tooltip; keys do nothing while the user is typing. The assistant's button sits at the foot of the rail in every phase.
- **Views panel** (left, beside the tool rail, floating, canary paper: `trace-soft`, `trace-line` border, `shadow-float`): every view of the project with a thumbnail, its name and one line of state, a count in its heading and "Add views" at its foot. It stays in the same place and order in every phase. The selected view is outlined in blueprint and kept in the address. The panel can be collapsed, and the browser remembers it.
- **Canvas** (`paper`): the phase's content under a page title in `display` at 30 px. The `drafting-grid` background appears only where the canvas is empty, never behind an image.
- **Assistant** (right, a column on `surface`, not canary): the chat and nothing else. It opens and closes from the foot of the rail and with its key, and the browser remembers whether it is open.

## Drawing devices
Used where they carry information, not as decoration:
- **Dimension line** (a line with a tick at each end and the figure above it): a real measure, such as an image's size.
- **Construction line** (thin, dashed, `concrete`): alignment guides while the user drags or compares.
- **Marked region** (dashed graphite outline, canary fill at about a third opacity, a canary-paper note): what the user or the assistant has pointed at on a render.
- Illustrations (empty states, this brand page) are line drawings in the style of `app/brand/drawing.tsx`: graphite line, blueprint fills. No stock photographs, no generated decorative images, no 3D blobs. The renders are the only photographs in the app.

## Keeping to it
No test checks the look (`testing.md`: tests cover what the app does, not how it looks). The brand is kept by building to this file and by review: whoever changes the interface compares the result with `/brand` in the running app, and the interface reviewer treats a departure from this file as blocking.

## Changing the brand
A new colour, typeface, icon set, corner size or shadow, or a change to the logo or the layout above, needs the owner's agreement. Propose it, and change `globals.css`, this file and `/brand` together. A design skill's advice to pick a fresh direction for a screen does not apply here: the direction is this file.

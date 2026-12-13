# Status

## Phase 0: setup and risk spikes — done (2026-12-12)
All five spikes ran; results and the three plan changes are in `phase0-findings.md`.

## Phase 1: foundation — done (2026-12-12)
Exit criterion met: create a project, chat with the agent, it runs a Blender script and shows a preview.

What exists:
- **Projects:** create, list, edit, delete; each with its own folder under `data/projects/<id>/`.
- **Uploads:** any file, stored under `inputs/`, with a kind (floor plan, 3D model, CAD, snapshot, reference) guessed from the extension and editable. Nothing reads these files yet (Phase 2).
- **Job queue:** SQLite-backed, one job at a time per lane, progress and state pushed to the page over server-sent events. Jobs left open by a restart are marked failed.
- **Blender worker:** one persistent headless Blender over a Unix socket. `exec` runs a bpy script all-or-nothing (the scene reloads from disk on error); `preview` renders perspective, clay and cut plan views in about a second once warm; the worker restarts itself after a crash, a timeout, or an edit to `server.py`.
- **Agent:** one session per project, resumed across turns and restarts. Tools: `scene_info`, `blender_exec`, `blender_preview`, `request_approval`, `report_progress`. No built-in tools. A `<project_state>` block is injected into every turn.
- **Approvals:** the agent can block on a question; the card in the chat answers it.
- **Budget and cost ledger:** per-project budget (default $25); every agent turn's cost is recorded; a PreToolUse hook refuses tool calls past the budget; each turn is also capped at $3.
- **Tool log:** every agent tool call is appended to `logs/agent-tools.jsonl` in the project folder.

Known limits:
- The scene-script guard (blocked imports, writes confined to the project folder) is a guardrail against mistakes, not a security boundary: code running inside Blender can reach the machine through `bpy`.
- The stage shown in the header is fixed at "Upload": stage gates arrive with the stages themselves.
- UI components are hand-written in the shadcn style (Tailwind tokens, no component library installed yet).
- Agent cost is computed from token counts at list prices, not read from a bill.
- Not built yet: opening model files, floor-plan reading, materials and furniture libraries, video, tour. All but SketchUp files are parked (see the last section).

## Existing-design path (first plan, section 4.8) — done (2026-12-12)
Added because the Phase 1 agent could not handle a finished design supplied as images: it had no way to look at uploaded images and no render tool.

What exists:
- **Start choice in the upload step:** "I already have a design" or "Start from scratch", changeable later. Separate drop zones for views of the design and for style references, with thumbnails.
- **Decision on 3D:** an existing design is rendered straight from its uploaded views; no 3D model is built. A scene is only needed for new camera angles, real camera motion, the walkable tour or a design that does not exist yet.
- **Agent tools:** `look_at` (see uploads, renders, previews, or an enlarged part), `set_brief`, `render_view` (Nano Banana 3, with style references, material samples and a correction mode), `render_upscale` (4K; removed later the same day, see the next section), `set_final_render` (with caveats).
- **Render brief:** per project, a scene part (materials per element) and a look part (from the style references). Shown in the app and editable there; every render prompt includes it.
- **Correctness:** the agent compares each render with its source and corrects it up to twice; a structure check (edge similarity plus a colour-region test) points it at suspect parts of the frame.
- **Renders gallery:** one card per view, versions kept, original/render compare slider, download, caveats written by the agent, "Create renders" button that starts the whole run.
- **Costs:** each render and upscale is written to the ledger and counted against the budget, at estimated prices ($0.05 per 2K image, $0.11 per 4K) until real billed figures replace them.

Checked in the app at the time: gallery, compare slider, version strip, notes, 4K download link, brief editing, switching start mode; production build passes. The results of the trial runs were removed on 2026-12-13 (see "Testing starts again from nothing" below).

Fixed along the way (a Phase 1 fault): the agent's cost per turn was over-counted on continued conversations, because the SDK's `total_cost_usd` is a running total for the conversation. Cost and the per-turn cap are now worked out from each turn's own token usage (checked against the SDK's figures).

Known limits:
- Fully transparent glass in a model view is easy for the image model to misplace. Correction rounds did not fix it; a view exported with tinted glass or visible frames should.
- Surroundings outside the model (sky, background trees, streets) are invented per render and can differ between views.
- The image model may restyle secondary things it was not told about. The agent is told to report these as caveats.
- Model and CAD files can be stored but not opened yet; HEIC and other formats sharp cannot read are not supported as views.
- Renders run one at a time; a 12 to 20 view project has not been tested.
- Not built for this path yet: video, the gallery-style tour.

## Working size, view map and cross-view consistency — done (2026-12-12)
Asked for by the owner after the first renders: something that two views share could look different in each, the modelling program's stand-in trees survived into a render, and renders should be made small while iterating, with 4K only on request. None of this was in the plan; it is described in section 2 of the plan (and in sections 4.8 and 4.9 of the first plan, `archive/PLAN-v1.md`).

What changed:
- **Working size.** Every render is 1K (about 1400 px wide), about 16 s and an estimated $0.03. The agent has no upscale tool any more.
- **4K on request.** A "Download 4K" button on each render makes the 4K version (about half a minute, estimated $0.11), stores it and downloads it; later downloads use the stored file. Two clicks share one job; the budget is checked first.
- **View map.** Before anything is rendered the agent works out where each camera stands and lists every element that more than one view shows, with its place in each frame. Saved with the brief (`brief_views`, migration 3) and shown in the app under "Views and shared elements".
- **Scene brief covers the site.** Neighbours (material, and joints or none), trees (species, size, crown), vehicles and furniture each get one definite appearance. The fixed render rules now forbid invented joints, panels and openings on plain surfaces, and say that trees, cars and furniture in a model view are stand-ins to be replaced by the real thing in the same place.
- **Reference crops.** Other views get crops of each shared element from the accepted hero render: materials and whole objects (a neighbour's wall, a tree, a car), each named with where it sits in the target frame. Crops under 100 px on a side are refused and small ones are enlarged before they are sent.
- **Cross-view comparison.** After rendering, the agent puts each shared element from the chosen renders side by side, enlarged, and re-renders the view that departs from the hero (up to two rounds). When versions trade faults, the building's own facade wins over neighbours and background.
- Agent effort raised from medium to high, step limit from 40 to 60.

Not verified: the rule that the same surface keeps its hue in shade, and the order of priorities when versions trade faults, are in the agent's instructions and have not been checked by a run from scratch (#21). The automatic download after "Download 4K" could not be observed in the test browser. Type checks clean, 22 tests pass. The results of the trial runs were removed on 2026-12-13.

Fixed along the way (my earlier fix was incomplete): the agent's cost per turn left out output tokens. The assistant messages the SDK yields while streaming carry only the usage from the start of a reply; the output count arrives in the stream's closing event. The earlier check used two replies of three and four output tokens, so it did not show. Turn cost now merges both reports per reply, and on a new conversation the SDK's own total is used as a floor. The new accounting is covered by a unit test; it has not yet priced a live turn.

Known limits (in addition to those above):
- At high effort the agent costs more than the images. Both are to be measured again (#27). Medium effort would roughly halve the thinking, untested with the new flow.
- Consistency is checked by the agent's eyes on crops, not guaranteed by geometry. A 12 to 20 view project has not been tried.
- Background beyond the model is still invented per view.

## Roadmap version 2 and groundwork — done (2026-12-12)
The direction changed: static renders only until they are indistinguishable from photographs; images and SketchUp files as inputs; video, the tour website, floor-plan reading and other formats parked. The plan was rewritten (`PLAN.md`; the first plan is in `archive/PLAN-v1.md`) and split into GitHub issues with acceptance criteria, to be implemented one at a time.

What was added:
- **Fixtures** under `evals/fixtures`: a SketchUp file (`modern-house-furnished.skp`) and, since 2026-12-13, a drawn sample building. `node evals/seed.ts <fixture>` creates a local project from one, at no cost.
- **`CLAUDE.md`** with commands, layout, rules and the way to work on an issue; an issue template and a pull request template.
- **Milestones and issues** in `ljakupi/renderism`: groundwork, photographic realism, correct and consistent from images, SketchUp files, workflow for stills, and parked work.

Found while planning, not yet built on:
- A `.skp` file (2021 format and later) is a zip container behind a short header. Its materials (name, colour, transparency, texture scale) and texture images can be read directly; geometry and saved scenes sit in one binary part that needs a reader. Two open-source readers exist and have not been tried here yet.
- Nothing in the current render request describes a photograph (camera, lens, exposure, wear, atmosphere). That is the first thing the realism milestone changes.

## Adjustments before implementation starts (2026-12-12)

Three decisions by the owner, applied to the plan, the issues and the repository:

- **No checks on GitHub.** Issue #4 is closed as not planned. The gate is `corepack pnpm typecheck` and `corepack pnpm test` run locally before each pull request. The browser test of the flow (#45) runs locally.
- **Exterior and interior are independent.** A project may be interiors only (one apartment), exteriors only, or both. Rewritten for this: #16 (interiors as a path of their own, no longer waiting for the SketchUp work), #40 (look approval per group, in any order), #39, #37, #31, #23, #38. It is rule 9 in `CLAUDE.md`. Nothing in the code was changed for it yet; today's instructions and request text still speak of "the building", which #16 addresses.
- **Agentic development setup** (#54, done): `.claude/rules/` (standards for TypeScript, the web app and its performance, tests, the database, the render and agent packages), and a test-first workflow that is mandatory for all code: `/implement-issue` has a `test-writer` agent write failing tests from the acceptance criteria (RED), a different `issue-implementer` agent implement against them without being able to change them (GREEN), and `issue-verifier`, `code-reviewer` (security and quality, every issue) and `ui-reviewer` check the result. `tdd-gate.mjs` proves RED, untouched tests and GREEN from git; a hook refuses the implementer's edits to test files. Also the skills `/verify-issue`, `add-migration`, `ui-performance`. Third-party design skills copied in at pinned commits after being read: Anthropic's `frontend-design`, eight of Emil Kowalski's skills, and the reference files of Impeccable. Impeccable's launcher program, hooks and agents were deliberately not installed (it downloads a native program, can upload reports and writes hooks into Claude's settings); `.claude/THIRD_PARTY.md` explains and says how the owner can install the full plugin. `.claude/settings.json` stops Claude's file tools from reading `.env.local`.
- New issue #55: a performance budget for the app with many renders, with a local check.

Tried: the gate script on a throwaway branch (RED with tests only passes; a test edited after RED is caught; GREEN fails before the feature exists and passes after; a RED commit containing implementation is refused), and the hook, both directly and inside a running `issue-implementer` agent (its edit to a test file was refused with the hook's message; an ordinary file went through).
Not yet tried: `/implement-issue` end to end on a real issue. The first run is that test; expect to adjust the skill after it.
Known gap: interface criteria that only a browser can show have no automated test until the browser test harness exists (#45), so until then they are checked in the running app by the verifier and the interface reviewer. #45 is moved forward in the order of work for that reason.

## Brand (2026-12-12)

The owner chose the look from a reference image: blue, yellow and grey, a simple interface laid out like a design tool.

- **Rules for the agents**: `.claude/rules/brand.md` (loaded for everything under `apps/web`). The interface standard, the implementer and the interface reviewer point to it; a new colour, typeface, icon set or shadow without the owner's agreement is a blocking finding in review.
- **Values**: `apps/web/app/globals.css`. Paper and concrete greys with no hue, graphite text, blueprint blue (`accent`), canary yellow (`trace`), three status colours. Corners by rank and one shadow for floating things.
- **Type**: Archivo, one family at three widths (`wordmark`, `display`, default, `figures`), loaded with `next/font`, which fetches the font file once when the app is built or first run and serves it from the app itself.
- **Icons**: Lucide, already installed, with a 1.5 px line set globally. `/brand` lists which icon means what.
- **Logo**: `components/logo.tsx` (`Mark`, `Wordmark`, `Logo`) and `app/icon.svg`.
- **Reference page**: `/brand` in the running app, with a picture of the target layout of a project screen.
- The existing screens take the new colours, typeface and corners through the tokens; the home page and the project header use the logo. Their structure is unchanged.

Measured: text contrast of every text token on every ground it is used on is at least 4.5:1 (lowest: status text on its tint, 4.7:1); white on blueprint is 8.3:1. Checked in the browser at 1440 px: `/brand`, the project list and one project, no console errors.
Not done: the layout itself (phases as navigation, tool rail, floating panels) is issue #56. The colours were chosen by eye from the reference and on one screen; they have not been checked on a second display.

## Redesign of the working area (2026-12-13)

The owner rejected the structure of the project screen and agreed a new one: phases across the top, the tool rail and the list of views on the left, the canvas, and the assistant alone on the right; the render brief and the activity list leave the page. Pictures: `docs/design/redesign/index.html`. Issues #56 to #61. The frame (#56), the Model phase (#57), Render's all-views grid (#59) and its One view (#60) are built, see below; the content of the other phases (#58, #61) is not.

## App shell (#56, 2026-12-13)

What exists:
- **Project screen** (`apps/web/components/workspace.tsx`): top bar (mark, project name, the phases Model, Look, Render and Deliver, the running indicator, the spend, settings), the tool rail and the views panel floating on the left, the canvas, the assistant column on the right. `.claude/rules/brand.md` and the picture on `/brand` describe this layout.
- **Phases** decided in `apps/web/lib/phases.ts` (pure, unit-tested): the phases, the phase a project opens in (nothing added: Model; views: Look; a brief or a render: Render), the tools of each phase and the running indicator's text. The phase and the selected view are kept in the address (`?phase=look&view=<id>`) and written with the browser's history (`lib/address.ts`), so changing them fetches nothing and keeps the one event stream.
- **Tools that work today**: Select (V) in every phase, Add views (U) in Model, Compare with the original (C) in Render (since #60 in One view; marked unavailable, with the reason in its tooltip, until a view has a render), and the assistant (A) at the foot of the rail. Keys do nothing while typing or while a dialog is open.
- **Views panel**: every view (uploaded images of kind "view of the design") in the order added, with a thumbnail (its chosen render once it has one), its name and "Not rendered", "Rendering" or "Version n of m"; "Add views" at its foot opens Model. Collapsing it and closing the assistant are remembered in cookies, so the server draws the screen as it was left.
- **Canvas**: Model holds the existing upload step and scene previews; Look the action that starts the first renders; Render one tile per view with its state (#59, below); Deliver, since #61, a table of each view's chosen render with its downloads (below). Each empty phase says what it will hold and what to do next.
- **Running indicator**: "Rendering 1 of 2" while something runs or waits; it opens a list of what runs (with Stop), what waits and what failed since the screen was opened, each failure with its reason in plain words: the messages the render and job code stores in its own words (an unreadable file, a missing view or render, a restart of the app) are turned into what they mean and what to do (`failureReason` in `lib/phases.ts`); a message already written for people is kept; anything else gets a general sentence. The render brief and the activity list are no longer on the page; the brief stays in the data and the agent uses it.
- **Thumbnails** (`packages/render/src/thumbnails.ts`, `thumbnailJpeg` in `images.ts`): one size today, `panel`, 104 × 72 px (the 52 × 36 px box at twice its size), in `THUMBNAIL_SIZES`. Made on first request, kept under `thumbs/<size>/<path>.jpg`, served by `/api/projects/<id>/thumbs/<size>/<path>` with the same immutable caching as other files; only images under `inputs/` or `renders/`; anything else answers "not found" Sources above 50 megapixels are refused before decoding and show the placeholder. Removing a view removes its thumbnails (`removeThumbnails` in `@renderism/core`).
- **Literal colours**: a unit test fails when a file under `apps/web/app` or `apps/web/components` other than `globals.css` and `icon.svg` holds a hex, `rgb(` or `hsl(` colour; `/brand` reads the token values from `globals.css`.

Measured: the panel thumbnail of the sample building's street-side view is 104 × 72 px and 1.8 KB. The browser tests of the shell (`e2e/shell.spec.ts`) include layout shift under 0.02 at 1440 and 1280 px on load and when switching phases, and nothing overlapping or cut off at 1024 px.

Known limits:
- When only failures are left, the indicator stays as "1 render failed" (or "n renders failed") until it is cleared from its list, so a failure is not lost when nothing else runs.
- A new failure message in the render or job code that is not written for people shows the general sentence until `failureReason` learns it.
- The views panel shows file names; naming, grouping and leaving out views are #39.

## Model phase: contact sheet and model file card (#57, 2026-12-13)

What exists:
- **Contact sheet** (`apps/web/components/model-canvas.tsx`, `contact-sheet.tsx`): one tile per view, three across at 1440 px (columns of at least 220 px, so one or two on narrower canvases), each with its image at its own proportions (kept between 1:2 and 4:1; a view without a stored size gets a 3:2 box), its file name (shortened, full name in the tooltip) and its size in pixels. A tile opens the image large, in a dialog titled with the view's name whose box is reserved from the stored size; its quiet controls remove the view (no question asked, as before; the focus then moves to the next tile or the drop tile, or to "Add views" when the last view went) or turn it into a reference photo. The last tile, "Drop images here, or choose files", opens the file chooser.
- **Adding files**: dropping files anywhere on the page in Model adds them, and while files are dragged over the page the whole canvas is outlined with "Drop to add to your design" (`drop-target.tsx`). What each file becomes is decided before anything is sent (`planFiles` in `lib/model-files.ts`): JPEG, PNG and WebP images are views, SketchUp and other model or CAD files are model files, anything else (HEIC, text, ...) and files over 500 MB are refused with one sentence on what to do. Every file gets a tile at once; files are sent one after another with a progress bar each (`lib/uploads.ts`, an XMLHttpRequest per file, kept outside React state; only the tiles of files on their way follow it, `components/pending-tiles.tsx`); a refused or failed file keeps its tile, among the views or with the model file as its type says, in `bad` with its reason and a dismiss button. The rail has Select (V), Add views (U) and Add a model file (M).
- **Model file card**: name, type ("SketchUp file") and size, and a remove button. No materials, scenes or scene button until #30, #31 and #33. Blender scene previews still show below it when a project has them.
- **New project**: the drafting grid, "Start with your design", and two ways in, "Images of your design" (the one primary button, Add views) and "A SketchUp file" (Add a model file), each saying what it gives. The start choice ("I already have a design" or "Start from scratch") is no longer asked; adding files sets the project to an existing design as before. The heading's summary gives the number of views and model files in `figures`.
- **Reference photos** moved out of Model; until #58 the previous reference list and upload is in the Look canvas (`components/references.tsx`). The assistant's opening text no longer mentions them.
- **A view's size is stored** (migration 4: nullable `width` and `height` on `inputs`). The upload route measures each file from its header (`measureImage` in `packages/render/src/images.ts`, following `imageSize`'s rule for rotated photos) before `saveInput`, so the `input.created` event already carries the size; `node evals/seed.ts` does the same. Views saved earlier are measured by `measureViewSizes` (`packages/render/src/view-sizes.ts`) when the project page or its state route is read; an unreadable file is remembered for the life of the server process and not tried again. Model files and unreadable images have no size.
- **Tile thumbnails**: two sizes in `THUMBNAIL_SIZES` at the image's own proportions, `tile` (400 px wide) and `tile-large` (600 px). A tile offers the browser only the ones no wider than twice its image (measured from the sheet), so a sharp screen gets `tile-large` for tiles 300 px wide and more and never more than twice the tile. A tile asks for its file only once the sheet is measured in the browser (before the first paint), so each view fetches one file. The first six tiles load eagerly.
- Records that arrive again unchanged (a file the page added from the upload's answer, then announced by its event) keep their identity in `lib/store.ts`, so nothing that shows them re-renders.
- `MAX_UPLOAD_BYTES`, the file kinds and the guess from the extension moved to `packages/core/src/files.ts`, importable by the browser as `@renderism/core/files`.

Measured: the tile thumbnail of the sample building's street-side view is 400 × 200 px and 8 KB. Adding ten files to a project of 21 views renders each new tile and none of the 21 others (20 tile renders in development, where React renders twice; 597 before the review's fix). On a 2x screen the 224 px tiles at 1440 px and the 270 px tiles at 1280 px load `tile` (400 px), and the 312 px tiles at 1024 px `tile-large` (600 px); with 13 views, each view fetched one file at 1024, 1280 and 1440 px, at scale 1 and 2, with no layout shift. Browser tests (`e2e/model.spec.ts`): with 20 views the sheet loads with layout shift under 0.02 and no tile image file wider than twice its box; at 1280 and 1024 px nothing overlaps or is cut off with a 120-character name, a portrait and a panorama. Tried in the running app: ten files chosen at once with a HEIC and a text file among them (eight views added in about 2 s, two tiles with their reasons), and a 400 MB SketchUp file (added in under 2 s on this machine, shown as a 419.4 MB card).

Known limits:
- A view that could not be measured is tried again once after the app restarts (the memory of it is not stored).
- Files are sent one at a time; ten large files wait for each other. Each upload is held in memory by the server while it is saved, as before.
- Refused tiles sit after the views; a view that finishes uploading after a refused file appears before it.
- A floor plan or other non-image file of an older "start from scratch" project shows as a model file card.

## Render phase: all views (#59, 2026-12-13)

What exists:
- **One tile per view** (`apps/web/components/render-canvas.tsx`, `render-tile.tsx`): every view of the project, rendered or not, in the order of the views panel, three across at 1440 px (columns of at least 220 px, as on the contact sheet). A rendered view shows its chosen version's tile thumbnail, its name, "Version n of m" and "Rendered"; a view being rendered shows its original greyed (the tile thumbnail, `opacity` and `grayscale` on that small file only) with "Rendering" or "Waiting to start", a progress bar and the time left: what the render's own status line says its step takes ("about 20 seconds"), counted down once a second inside the progress line only, or else worked out from its pace once a quarter is done; a failed view says "Failed" with the reason in plain words (`failureReason`), whole and inside the image box, so the tile keeps its size and still says which version it shows: on the empty box of a view without a render, or as a note on paper over the bottom of the earlier version (the tile's button is described by it for screen readers); a view without a render shows an empty placeholder, "No version yet" and "Not rendered". Every image box is at least 108 px high, taken from the stored size before anything loads, failed or not; a flatter image (a panorama) is shown whole inside it, on the sunken ground. Badges are 12 px (`Badge` in `ui.tsx`, everywhere). "See notes" and "Check geometry" are a canary chip on the image's corner; "4K ready" is a badge in the caption. The old renders grid is gone (the activity list already went with #56).
- **States and filters** decided in `apps/web/lib/render-states.ts` (pure, unit-tested): `viewRenderState` (a running or waiting render wins over older renders; a failed latest render with no newer render is "Failed"; a stopped render is neither), `viewRenders` (the chosen version and its place, the one source of "Version n of m"), `renderFilters` ("All" with the number of views, then Rendering, Failed, Rendered and Not rendered, each only when a view is in it, with its count), `timeLeft` and `statedSeconds`. The views panel's line of state comes from the same `viewRenderState`, so a failed view says "Failed" there too.
- **Jobs the page holds**: the 30 newest and, however old, the latest render of every view (`keepJobs`, applied to the state read, which adds `listJobsOfType` in `@renderism/core`, and to each job event), so a view whose last render failed long ago still says so. The chosen filter is kept in the address (`&filter=failed`); a filter no view is in any more falls back to All.
- **Tiles re-render alone**: each tile gets its view, its chosen render, its counts, its state and its running render, and compares them field by field, so a progress event re-renders only its tile. Events that arrive while the page reloads its full state (on opening and on every reconnect) are held and applied after it, so the older read cannot undo them. The assistant's column no longer receives the jobs and is memoised; what the running job says reaches only its status line, through context, so neither a render's progress nor a new status line re-renders the transcript. A new version, or the original when a render starts, replaces the tile's picture only once its file is decoded, and until then the tile keeps the previous picture's caption and progress; the box comes from the render's stored size, or the view's when the render has none or before it has one. While nothing is rendered, the line under the title (not a line of its own) leads to Look, so the tiles do not move when the first renders land.
- **Opening a view**: choosing a tile, choosing a view in the views panel while in Render, or "One view" in the heading's All views / One view switch (the selected view, or the first) selects the view in the address (one step in the history; none when a panel link already selected it) and opens it in the existing viewer until #60: the render viewer for a view with a render, the original otherwise, or a sentence that it cannot be shown when the file cannot be read. The heading wraps on a narrow canvas, and the grid's columns shrink below 220 px rather than scroll sideways.
- **Rail**: Select (V), Compare with the original (C) and Download (D), which saves the chosen version of the selected view at working size; without a selected view that has a render it is marked unavailable with the reason in its tooltip. #60 added the zoom tools and One view.
- **Empty phase**: with no views, one sentence on what Render will hold and "Add views" to Model; with views but nothing rendered or rendering, one line and "Go to Look".
- The tile image helpers (`tileBox`, the thumbnail choice, the measured tile width) moved from the contact sheet to `components/tile-images.ts`, shared by both grids.

Measured (browser tests, `e2e/render-grid.spec.ts`, image model and agent stubbed): while a render is played to the page (waiting, 30 %, 60 %, the new version, done), the other two tiles and the chat record 0 renders, and the rendering tile's box does not move by more than half a pixel. With 20 views (18 rendered, among them a portrait and a panorama) at 1440 px, the first three tiles share a row, loading shifts the layout by less than 0.02 and no tile image file is wider than twice its tile. At 1280 and 1024 px nothing overlaps or is cut off, with a 60-character view name shortened and its full name in the tooltip. When the first renders of four views land, and when one of them fails, no tile moves or changes size and the canvas shifts by less than 0.02. On a 4:1 panorama at 1440 and 1024 px, with an earlier version and without, the longest reason (about 190 characters) stays whole inside the image box, covers no caption, and the tile keeps its size. The heavy test had been failing about one run in two on the chat column, not the grid: a chat image's button sized itself to the image, so it was 0 px wide until the file arrived and then grew 164 px; it now has its width from the start (3 of 3 runs pass).

Known limits:
- The time left follows the render job's status line ("about 20 seconds" in `packages/render/src/jobs.ts`); if that wording changes, it falls back to the pace, which is known only from a quarter done. When the stated time runs out it says "a few seconds left" until the render ends.
- A failure reason has the image box to itself, which is at least 108 px high: enough for the longest reason the code writes today at the narrowest tile. A longer reason would be cut at the box's height.
- The lead under the title leads to Look while nothing is rendered and has about the same length as the usual one; at a width where one wraps to another number of lines than the other, the tiles move once when the first renders land.
- Since #60, "One view", a tile and the views panel open the view on the canvas (below).

## Render phase: one view (#60, 2026-12-13)

What exists:
- **One view on the canvas** (`apps/web/components/one-view.tsx`, loaded with `next/dynamic` when first shown): the view's name as the page title, "Version n of m · width × height px", the All views / One view switch, "Download" (working size of the version shown) and "Download 4K · $0.11" (the existing action; a version that already has its 4K file offers it as "Download 4K" with no price). The render fills the canvas at its own proportions, square corners, on `sunken`, sized in CSS from its stored size (container query units), so nothing moves when it loads. The dimension line under it gives the shown file's width. The agent's notes on a version (or a doubtful automatic check) are a canary note beside the render, under it on a narrow canvas. A view without a render shows its original and says it is not rendered yet (or that it is being rendered, or why the last try failed), with no strip, no downloads, and Compare and Download marked unavailable in the rail; a file that cannot be read says so instead of a broken image. The dialog viewer (`RenderViewer`) is gone: a render chosen in the transcript opens in One view; the image dialog stays for originals in Model and scene previews.
- **Address**: `?phase=render&view=<id>&show=one&version=<n>`, worked out in `lib/address.ts` (`addressFrom`, `navigate`). Opening a view from a tile, the switch, the views panel (in Render its links lead to One view at the chosen version) or the transcript is one step in the history, so Back returns to All views; moving through versions and views with the arrow keys replaces the address. A version that is not there falls back to the chosen one (`shownRender` in `lib/render-states.ts`).
- **Frame** (`components/view-frame.tsx`): zoom in (+, also =), zoom out (-) and fit (0) from the rail and by key, about the middle of the frame, up to 8 times; dragging pans while zoomed. Compare (C) puts the original over the render, clipped at the divider, in the same frame and at the same zoom, labelled "Original" and "Render" on `surface` chips; the divider is a slider (arrow keys, Page Up/Down, Home, End when focused) and follows the pointer. Zoom, pan and the divider write CSS variables on the frame inside `requestAnimationFrame`; React hears of the divider only when the drag ends. The 4K file is loaded only once the render is shown wider, in device pixels, than its working-size file, and only if it already exists. A new version or view is decoded before it replaces the one shown.
- **Versions strip** (`components/versions-strip.tsx`): every version oldest first with its panel thumbnail and "Version n"; the one shown outlined in blueprint, the chosen one says "Chosen", one with a 4K file "4K". It scrolls sideways and keeps the version shown in sight. "Use this version" sits at its end while the version shown is not the chosen one.
- **Keys**: left and right arrows move through the versions, up and down to the previous and next view of the panel (also right after a view is chosen there); none while typing, nor while the focus is in the assistant's column. Rail of Render: Select, Compare with the original, Zoom in, Zoom out, Fit to the canvas, Download this version (the version shown in One view; the chosen version of the selected view in All views). The zoom tools are marked unavailable in All views; Compare there opens the selected view (or the first rendered one) in One view, comparing.
- **The assistant knows what is on screen**: in One view the composer shows a chip with the view's name and version; removing it applies to the next message only (another version brings it back). A message sent with it posts `about: { render }`; the chat route finds the render in the project (a render that is not there is refused with a sentence, nothing stored, no turn), works out its view and version number (among all of the view's renders, the same count the page makes), and adds `viewContextBlock` (`packages/agent/src/prompt.ts`, an `<on_screen>` block after `<project_state>`; angle brackets and control characters in a view's name are replaced, so a name cannot close the block or open another) to what the turn is sent. The transcript stores and shows the user's text alone. The agent's instructions say what the block means.

Measured (browser tests, `e2e/one-view.spec.ts`, image model and agent stubbed, `next dev`): dragging the divider for two seconds ran no task over 50 ms and React committed nothing until the drag ended; opening, zooming and comparing a version without a 4K file requested no 4K file and made none.

Known limits:
- **Version numbers** are counted among all of a view's renders: the page's state holds the 200 newest records and every render however old (`listArtifactsOfKind` in `@renderism/core`), and the chat route counts from the same source. A project with thousands of renders sends them all to the page.
- While One view is open, a render's progress re-renders neither One view, its strip nor the chat: the view's state is taken anew only when its content changes, and the chip's data only when the view, the number or the file does.
- The version is kept in the address by its number; versions are never removed today, so the number is stable.
- Zoom resets to fit only when the picture's size changes (another view of another size), not on every change of view.
- A long view name is cut in the title with the full name in its tooltip.

## Deliver (#61, 2026-12-13)

What exists:
- **The list** (`apps/web/components/deliver.tsx`): one table row per view with a render, on one `surface` card, with row and column headers: a thumbnail of the chosen version, the view's name (its file's name without the extension, as in the views panel), the version number, the working size in pixels, the 4K column ("4K ready", "Making 4K" with "about half a minute" under it, or "Not made yet · about $0.11") and the two downloads. On a narrow canvas the version and size go under the name, one to a line, the 4K column is left out (the 4K button still states the price) and the two downloads stack. Under the table, with the numbers in `figures`: how many renders are listed and how many have a 4K file. Views without a render follow under "Not rendered yet", each with "Open in Render" (and its state when it is rendering or failed), which opens it in One view. With no render at all, the empty phase says what Deliver will hold and leads to Render. Nothing says "approved" and there are no checkboxes (#41, #44).
- **Downloads**: "Download" saves the chosen version's working-size JPEG (the browser copy, written at working size next to every render) under a readable name; "Download 4K · $0.11" calls the existing 4K action (`POST /api/projects/[id]/renders`), then saves the 4K file as `<name>-4k.png`; a row whose 4K file exists offers "Download 4K" without a price and makes nothing. Several rows can make their 4K file at once; the rest of the page stays usable. Whether a 4K file is being made comes from the project's jobs as well as from the click, so it survives leaving Deliver and a reload, and the button stays disabled meanwhile; a file finished after the user left Deliver is not saved, and its row then offers it ready. Starting and finishing a 4K file is announced to screen readers. A failed request leaves the row as it was, with a sentence under its downloads on what happened (in plain words, `failureReason`; a render file that cannot be read says to make a new version), and the button to try again.
- **File names** (`apps/web/lib/deliver.ts`, `downloadNames`): lower-case words of the view's name joined by hyphens, accents dropped from Latin letters, other scripts kept with their marks, at most 200 bytes (cut between characters), "view" when nothing usable is left, then `-v<version>.jpg`. Rows whose names would collide keep the plain name for the first and get a number for the others, skipping names other rows have.
- **Selecting**: the view's name in a row selects the view (address and views panel); the selected row has a blueprint mark on its left edge. The rail of Deliver: Select and "Download the selected render" (D), which saves the selected row's working-size file under its readable name, and is marked unavailable without a selected rendered view.
- The price of a 4K file is `PRICE_4K` in `components/renders.tsx`, used by Deliver and One view.

Measured (browser tests, `e2e/deliver.spec.ts`, image model stubbed, `next dev`): opening Deliver, selecting rows and waiting requested no 4K file and made none; a 4K file is charged once, also when it is downloaded again; a failed 4K request charged nothing.

Known limits:
- The page keeps the 30 newest jobs (`keepJobs`): a 4K file still being made after 30 newer jobs started (a large batch of renders) no longer shows as being made after a reload or on coming back to Deliver. Pressing again joins the same request on the server, so it is charged once.
- The working-size download is the browser copy (JPEG, quality 88), which is the working size because it is capped at 2048 px and working size is about 1400 px; the PNG the model returned is not offered.
- One view's downloads still save under the stored file names, not the readable ones.

## Testing starts again from nothing (2026-12-13)

At the owner's request the images, results and records of the earlier trial runs were removed from the repository and from the issues, so that the next tests are made from scratch on the new interface. The general rules those runs led to remain (in the agent's instructions, `CLAUDE.md` and the issues).

- **Free checks** use `evals/fixtures/sample-building`: two flat-shaded views of a generic building and two colour boards, drawn by a script for this repository.
- **Quality is judged on the owner's own views**, which are never in git: they live in `evals/local/` (ignored), and `node evals/seed.ts <name>` finds fixtures there too.
- **Nothing about render quality, consistency, time or cost is verified at present.** `evals/calibration/` is empty until #21 has been run.
- Commits before this date still contain the removed files; the owner chose not to rewrite history.

## Browser test of the whole flow (#45) — done (2026-12-13)

What exists:
- **`corepack pnpm --filter @renderism/web test:e2e`** (Playwright, Chromium): starts the app on port 3245 with a temporary data folder and no API keys; every connection the app's Node code tries to open to another host is refused and logged (connections made by native code, such as Turbopack's, are outside that guard), then runs the whole flow (new project, "I already have a design", upload the two views of the sample-building fixture, "Create renders", the brief, one render per view in the gallery, the viewer, the compare slider, "Download 4K" and a PNG of at least 5000 px) and one example test per screen. `apps/web/e2e/support/harness.ts` has `seedProject`, so a new interface criterion is a test of a few lines. `CLAUDE.md` says to run it before every pull request that touches `apps/web`.
- **Image model stand-in** (`RENDERISM_STUB_IMAGE_MODEL=1`, `packages/render/src/image-model-stub.ts`): `generateImage` returns a warm-tinted copy of the first image of the request at the measured working size (1426 px on the long side, the source's proportions); `upscaleImage` returns the same picture at 5704 px. No network.
- **Scripted agent** (`RENDERISM_STUB_AGENT=1`, `packages/agent/src/scripted-agent.ts`): `startAgentTurn` runs `set_brief` and then `render_view` once per uploaded view through the project's real tool handlers (`projectTools` in `tools.ts`), with transcript rows like the real agent's. No model call.
- **Before the first run on a machine**: `corepack pnpm --filter @renderism/web exec playwright install chromium` (Playwright 1.55.1, pinned in `apps/web/package.json`).
- **Archivo served from the app** (`next/font/local` in `app/layout.tsx`), no longer fetched from Google by `next/font/google`, which on a cold `.next` made the dev server connect to fonts.googleapis.com and fonts.gstatic.com from native code the guard cannot see. The file is `files/archivo-latin-wdth-normal.woff2` from the npm package `@fontsource-variable/archivo` 5.3.1 (tarball sha1 aa2c9bc25035c27a91a917248190ff6ea145990d; file sha256 e3a28eade21a900c7155a247757f4b2834c07bb7ef07ad7efa55cebaac1e8f5e, 90 KB): the Latin subset with both axes, weight 100 to 900 and width 62 % to 125 %, the same axes as before. Since review, the Latin Extended file from the same package is served too (`files/archivo-latin-ext-wdth-normal.woff2`, file sha256 5717f37059660ca5c899bad6c48ee22c3ac55cb3c484055241689d0f905a1a86, 86 KB), on its own unicode range and not preloaded, so names such as Dvořák, Łódź or Şişli are drawn in Archivo throughout; the browser fetches it only for a page that uses one of its letters (as Google's subsets did). Vietnamese is not included. Its SIL Open Font License is `app/fonts/OFL.txt`. The package is not a dependency; only the file is committed.
- **Refused next to real keys** (`stubSwitchedOn` in `packages/core/src/stubs.ts`): either stand-in throws, naming itself and the key, when `ANTHROPIC_API_KEY`, `GEMINI_API_KEY` or `GOOGLE_API_KEY` is set to a non-empty value. Any value but empty or `0` switches a stand-in on, so a misspelt value cannot fall through to a paid call.

Measured: 8 browser tests (with the font check added in review) pass in about 12 to 25 seconds on this Mac with a cold `.next` (an earlier run, still loading the font from Google, took about 3 minutes); the guard's log showed no connection to Anthropic or Google. On that cold run, with no keys in the environment, every TCP socket of the processes running in `apps/web` was sampled ten times a second with `netstat -anv` (178 samples, 1673 socket rows): all were to 127.0.0.1, none to an outside address.
- **Stand-in agent's closing message** counts what succeeded: when a render call fails it says how many of the views were rendered and names the ones that were not. Long file names are shortened to the 80-character render label.

Known limits:
- The stand-in render is a tinted copy, so the test proves the flow and the screens, not anything about the image.
- Renders made by the stand-in still write the estimated price to the cost ledger, as real renders do; only the temporary test database sees them.
- It cannot run while another `next dev` runs in the same folder (Next.js allows one dev server per folder).
- The guard sees the app's Node-level connections only. Next's dev server also tries registry.npmjs.org once per run (refused, harmless); native code is not covered, which is why the fonts are now local and a unit test (`apps/web/test/no-google-fonts.test.ts`) keeps them so.

## Reader for SketchUp files (S1, #29) — decided (2026-12-12)

Decision and evidence: `docs/skp-reader.md`. Chosen: OpenSKP 1.8.0, its TypeScript package, run in a separate Node process. Fallback: skppy 0.10.0 in its own Python environment. Trimble's SDK not needed.

Measured on the Modern House fixture (free, `spikes/skp/run.sh`):
- OpenSKP (TypeScript and Python packages) and skppy agree on 365 definitions, 630 instance records (1439 placements, nesting depth 8), 32,683 faces, 27 materials (16 textured), 4 tags, and one scene, "Scene 1", with the same camera.
- The `.glb` opens in Blender 5.3.1 with its textures (20 textured materials, 15 images) at true size (13.4 x 20.4 x 7.0 m). Rendered from Scene 1's camera it lines up with the thumbnail stored in the file; the best match is exactly the file's 35° angle with no shift.
- OpenSKP also keeps back-side paint, SketchUp's own "hide", and instancing (8.4 MB instanced `.glb`, 1440 nodes). Parse and export take a few seconds; peak memory 620 to 720 MB.

Known limits:
- OpenSKP does not read the sun and shadow settings (date, time) or whether the angle is vertical; the light stays a decision of the brief, the angle is taken as vertical. skppy reads both, if ever needed.
- Its `.glb` carries no tags; the tags come from its scene tree and have to be applied by the import (#32). Faces with their own tag inside a shared mesh (3 definitions here) cannot be hidden per tag.
- Colorized textures (3 materials here) need an image codec or separate tinting.
- Files saved before SketchUp 2021 are untested.
- The spike's code lives in `spikes/skp/`; its environments (`.venv`, `node/node_modules`), the vendored third-party sources (`vendor/`) and its output (`work/`) are not in git.

## Benchmark runner (#5, 2026-12-13)

A repeatable run on fixed inputs, with the results kept side by side, so that later issues can show that renders got better.

What exists:
- **Benchmark lists**: `evals/benchmark.json` lists the committed views (id, fixture, source, exterior or interior, hero or not, brief file); `evals/briefs/sample-building-exterior.json` is their frozen brief (scene, look, view map, style reference, and per view its notes and reference-crop boxes), written by hand from the two views of the sample building. Views: `sample-street-side` (hero) and `sample-from-above`. They are for dry runs and tests with the image model stubbed; they say nothing about render quality. The owner's views are listed the same way in `evals/local/benchmark.json` with briefs in `evals/local/briefs/` (neither in git); the runner reads both lists. `RENDERISM_EVALS_LOCAL` replaces `evals/local` everywhere in `evals`, `seed.ts` included (the tests point it at a temporary folder). A view that takes reference crops brings its group's hero into the run.
- **`node evals/run.ts`**: render mode by default, through the app's own render job (`renderView`) with the frozen brief, hero first, the other views with crops cut from this run's hero render. `--agent` runs the whole agent flow on a fresh copy of each chosen view's fixture, always with every view of the fixture as a user's project would have; `--views` only chooses which of the agent's chosen renders are reported. The runner answers the agent's approval requests with a yes (the run and its cost were confirmed before it started), so a run never waits for an answer; run.json lists what was approved. Options `--views`, `--label`, `--repeat`, `--dry`, `--yes`. It prints the estimate (renders × $0.03, or about $1.20 per two views of each fixture the agent works on, an estimate until #21 has measured it) and asks before spending; in agent mode the question also shows the most the run can cost: per agent run (one per fixture and repeat) the agent's cap on its turn (`TURN_CAP_USD`, $3) plus a new project's budget (`DEFAULT_BUDGET_USD`, $25, now exported by `@renderism/core`), $28 today; in render mode the number of renders is fixed, so the estimate is the maximum. Missing keys are reported before the question, and input that ends without an answer (closed, or not a terminal) is a no: "Nothing was run" and a clean exit. It loads `.env.local` from the repository folder when it exists.
- **Output** in `evals/results/<date>-<label>/`, or in `evals/local/results/<date>-<label>/` when the run includes any of the owner's views (dry runs too), so that no image of a real design enters git. A second run with the same label gets `-2`. The folder holds JPEG copies of the sources and renders, at most 1600 px on a side; `index.html`, a contact sheet with source and renders per view, scores and the request; `run.json` with the commit (`-dirty` when tracked files had changes), the image model, the request text per view, and per render its structure score, seconds and estimated cost. In agent mode also the agent's cost and the image cost (from the ledger), the agent's last reply, any errors, the approvals answered, and for each chosen render the agent's notes and the request it was made from, as sent: the render job now writes each render's request beside it (`renders/<id>.request.txt`, named in the render's `requestFile`), so a later change to the brief does not alter it. Each command-line run keeps its own data folder in `<run>/data/` (database and full-size PNG files), which git ignores.
- **`node evals/compare.ts <run A> <run B>`** (folders, or run names under either results folder): a page in a new temporary folder with one pair per view and repeat number (run A's render n against run B's render n; a repeat only one run has is left out), sides shuffled per pair, run names absent from the visible page and its image paths (they are in the page's script, which the owner accepted); click the preferred render in each pair, and after the last choice the runs are named and a result line gives, per view, how many pairs each run won, then the totals.
- `registerRenderJobs` takes an optional image model client, which is how the tests stub it.
- View ids are lower-case letters, digits and dashes, in the lists and in a `run.json` read by the comparison: an id names files, so one like `../x` is refused rather than written outside the page folder.
- Whose images a view shows is decided by where its fixture is: the committed list may not name a fixture that exists only in the owner's local folder (its run would land in the committed `evals/results/`), and a fixture name found both in `evals/fixtures` and in the local folder is refused, by the benchmark and by `seed.ts`.
- The owner's folder (`evals/local`, or `RENDERISM_EVALS_LOCAL`) is refused for a run, dry runs included, when any file in it is tracked by git (checked first: an ignored folder with tracked files is still in git), when it sits in a git working tree that does not ignore it, or, for a folder inside this repository, when git cannot answer (not installed, or failing for any reason other than "not a git repository"). A folder outside any working tree is accepted.
- 54 unit tests (`evals/test`), all with the image model and the agent stubbed.

Checked, free: `node evals/run.ts --dry --views sample-street-side,sample-from-above` writes both requests and makes no call; with a placeholder key the cost question appears ("Spend about $0.06? [y/N]") and "n" ends the run with nothing written. Two runs with a stand-in image model, in temporary folders, opened in headless Chrome: contact sheet with source and renders side by side; comparison page of two runs made with `--repeat 2`: four pairs, all eight images loaded, names hidden until the fourth choice, then named, and the result line's counts per view correct for the sides shown.

Not done here: no paid run. By the owner's decision the stubbed tests stand for the criteria that would need one; the two real runs (render mode on two of the owner's views, about $0.06, and one agent run, about $1.20) are deferred to #68. The Modern House views come with #38.

Known limits:
- The agent-mode estimate is a round figure ($1.20 per two views), not a measurement.
- Renders made before this change have no stored request; for those, agent mode records none.

## Next
Groundwork that is still open (the reference photographs, the live cost check; the benchmark runner is built, see above, and its real runs are deferred to #68), then the realism judge and baseline (Q1, Q2). On the SketchUp side, S2 and then the import (#32) by the route in `docs/skp-reader.md`. The order is in `PLAN.md`, section 6.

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
- The stored stage of a project is always "upload" and is shown nowhere since #47.
- UI components are hand-written in the shadcn style (Tailwind tokens, no component library installed yet).
- Agent cost is computed from token counts at list prices, not read from a bill.
- Not built yet: opening model files, floor-plan reading, materials and furniture libraries, video, tour. All but SketchUp files are parked (see the last section).

## Existing-design path (first plan, section 4.8) — done (2026-12-12)
Added because the Phase 1 agent could not handle a finished design supplied as images: it had no way to look at uploaded images and no render tool.

What exists:
- **Start choice in the upload step:** "I already have a design" or "Start from scratch", changeable later (no longer asked since #57; starting from scratch is put off since #47). Separate drop zones for views of the design and for style references, with thumbnails.
- **Decision on 3D:** an existing design is rendered straight from its uploaded views; no 3D model is built. A scene is only needed for new camera angles, real camera motion, the walkable tour or a design that does not exist yet.
- **Agent tools:** `look_at` (see uploads, renders, previews, or an enlarged part), `set_brief`, `render_view` (Nano Banana 3, with style references, material samples and a correction mode), `render_upscale` (4K; removed later the same day, see the next section), `set_final_render` (with caveats).
- **Render brief:** per project, a scene part (materials per element) and a look part (from the style references). Shown in the app and editable there; every render prompt includes it.
- **Correctness:** the agent compares each render with its source and corrects it up to twice; a structure check (edge similarity plus a colour-region test) points it at suspect parts of the frame.
- **Renders gallery:** one card per view, versions kept, original/render compare slider, download, caveats written by the agent, "Create renders" button that starts the whole run.
- **Costs:** each render and upscale is written to the ledger and counted against the budget, at the cost worked out from the token counts of each call (#46, see "Real image prices").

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
- **Working size.** Every render is 1K (about 1400 px wide), about 16 s and an estimated $0.05 (more with reference images, see "Real image prices"). The agent has no upscale tool any more.
- **4K on request.** A "Download 4K" button on each render makes the 4K version (about half a minute, estimated $0.11), stores it and downloads it; later downloads use the stored file. Two clicks share one job; the budget is checked first.
- **View map.** Before anything is rendered the agent works out where each camera stands and lists every element that more than one view shows, with its place in each frame. Saved with the brief (`brief_views`, migration 3) and shown in the app under "Views and shared elements".
- **Scene brief covers the site.** Neighbours (material, and joints or none), trees (species, size, crown), vehicles and furniture each get one definite appearance. The fixed render rules now forbid invented joints, panels and openings on plain surfaces, and say that trees, cars and furniture in a model view are stand-ins to be replaced by the real thing in the same place.
- **Reference crops.** Other views get crops of each shared element from the accepted hero render: materials and whole objects (a neighbour's wall, a tree, a car), each named with where it sits in the target frame. Crops under 100 px on a side are refused and small ones are enlarged before they are sent.
- **Cross-view comparison.** After rendering, the agent puts each shared element from the chosen renders side by side, enlarged, and re-renders the view that departs from the hero (up to two rounds). When versions trade faults, the building's own facade wins over neighbours and background.
- Agent effort raised from medium to high, step limit from 40 to 60.

Not verified: the rule that the same surface keeps its hue in shade, and the order of priorities when versions trade faults, are in the agent's instructions and have not been checked by a run from scratch (#21). The automatic download after "Download 4K" could not be observed in the test browser. Type checks clean, 22 tests pass. The results of the trial runs were removed on 2026-12-13.

Fixed along the way (my earlier fix was incomplete): the agent's cost per turn left out output tokens. The assistant messages the SDK yields while streaming carry only the usage from the start of a reply; the output count arrives in the stream's closing event. The earlier check used two replies of three and four output tokens, so it did not show. Turn cost now merges both reports per reply, and on a new conversation the SDK's own total is used as a floor. The new accounting is covered by a unit test, and it matched the SDK's figures on live turns (#7, below).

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

The owner rejected the structure of the project screen and agreed a new one: phases across the top, the tool rail and the list of views on the left, the canvas, and the assistant alone on the right; the render brief and the activity list leave the page. Pictures: `docs/design/redesign/index.html`. Issues #56 to #61. The frame (#56), the Model phase (#57), the Look phase (#58), Render's all-views grid (#59) and its One view (#60), and Deliver (#61) are built, see below.

## App shell (#56, 2026-12-13)

What exists:
- **Project screen** (`apps/web/components/workspace.tsx`): top bar (mark, project name, the phases Model, Look, Render and Deliver, the running indicator, the spend, settings), the tool rail and the views panel floating on the left, the canvas, the assistant column on the right. `.claude/rules/brand.md` and the picture on `/brand` describe this layout.
- **Phases** decided in `apps/web/lib/phases.ts` (pure, unit-tested): the phases, the phase a project opens in (nothing added: Model; views: Look; a brief or a render: Render), the tools of each phase and the running indicator's text. The phase and the selected view are kept in the address (`?phase=look&view=<id>`) and written with the browser's history (`lib/address.ts`), so changing them fetches nothing and keeps the one event stream.
- **Tools that work today**: Select (V) in every phase, Add views (U) in Model, Compare with the original (C) in Render (since #60 in One view; marked unavailable, with the reason in its tooltip, until a view has a render), and the assistant (A) at the foot of the rail. Keys do nothing while typing or while a dialog is open.
- **Views panel**: every view (uploaded images of kind "view of the design") in the order added, with a thumbnail (its chosen render once it has one), its name and "Not rendered", "Rendering" or "Version n of m"; "Add views" at its foot opens Model. Collapsing it and closing the assistant are remembered in cookies, so the server draws the screen as it was left.
- **Canvas**: Model holds the existing upload step and scene previews; Look the action that starts the first renders; Render one tile per view with its state (#59, below); Deliver, since #61, a table of each view's chosen render with its downloads (below). Each empty phase says what it will hold and what to do next.
- **Running indicator**: "Rendering 1 of 2" while something runs or waits; it opens a list of what runs (with Stop), what waits and what failed since the screen was opened, each failure with its reason in plain words. Since #74 the reason is stored with the failure, next to the technical error, by the code that knew what went wrong (`Job.reason`, column `jobs.reason`, migration 7): every failure path of the render jobs and the image model client throws a `FailureWithReason` (`packages/core/src/failures.ts`) with a sentence for the architect; the queue stores the technical message as `error` (which the assistant still gets, and `runJob` still throws) and the sentence as `reason`; an error without one gets a general sentence, and a job interrupted by a restart its own. The indicator and a failed view's tile show the stored sentence (`jobFailureReason`); jobs that failed before #74 have none and get the old fallback (`failureReason` in `lib/phases.ts`): known messages turned into what they mean, a message written for people kept, anything else a general sentence. In the chat, a failed tool call that carries a sentence shows it in place of the technical output (which stays under the row's detail): the tool's error result ends with a line "Shown to the user: …", which the assistant reads too, and the transcript stores it as the row's `reason`. The render brief and the activity list are no longer on the page; the brief stays in the data and the agent uses it.
- **Thumbnails** (`packages/render/src/thumbnails.ts`, `thumbnailJpeg` in `images.ts`): one size today, `panel`, 104 × 72 px (the 52 × 36 px box at twice its size), in `THUMBNAIL_SIZES`. Made on first request, kept under `thumbs/<size>/<path>.jpg`, served by `/api/projects/<id>/thumbs/<size>/<path>` with the same immutable caching as other files; only images under `inputs/` or `renders/`; anything else answers "not found" Sources above 50 megapixels are refused before decoding and show the placeholder. Removing a view removes its thumbnails (`removeThumbnails` in `@renderism/core`).
- **Literal colours**: a unit test fails when a file under `apps/web/app` or `apps/web/components` other than `globals.css` and `icon.svg` holds a hex, `rgb(` or `hsl(` colour; `/brand` reads the token values from `globals.css`. That test was removed with #82.

Measured: the panel thumbnail of the sample building's street-side view is 104 × 72 px and 1.8 KB. The browser tests of the shell (`e2e/shell.spec.ts`) include layout shift under 0.02 at 1440 and 1280 px on load and when switching phases, and nothing overlapping or cut off at 1024 px (no longer in the suite since #82: the look is checked in review, speed and layout shift are measured for #55).

Known limits:
- When only failures are left, the indicator stays as "1 render failed" (or "n renders failed") until it is cleared from its list, so a failure is not lost when nothing else runs.
- A new failure in the render code that does not throw a `FailureWithReason` gets the queue's general sentence; `packages/render/test/failure-reasons.test.ts` lists the failure paths and a new one belongs there. Of the Blender jobs only the import of a SketchUp file (#32) gives sentences of its own; the others get the general one.
- The views panel shows file names; naming, grouping and leaving out views are #39.

## Model phase: contact sheet and model file card (#57, 2026-12-13)

What exists:
- **Contact sheet** (`apps/web/components/model-canvas.tsx`, `contact-sheet.tsx`): one tile per view, three across at 1440 px (columns of at least 220 px, so one or two on narrower canvases), each with its image at its own proportions (kept between 1:2 and 4:1; a view without a stored size gets a 3:2 box), its file name (shortened, full name in the tooltip) and its size in pixels. A tile opens the image large, in a dialog titled with the view's name whose box is reserved from the stored size; its quiet controls remove the view (no question asked, as before; the focus then moves to the next tile or the drop tile, or to "Add views" when the last view went) or turn it into a reference photo. The last tile, "Drop images here, or choose files", opens the file chooser.
- **Adding files**: dropping files anywhere on the page in Model adds them, and while files are dragged over the page the whole canvas is outlined with "Drop to add to your design" (`drop-target.tsx`). What each file becomes is decided before anything is sent (`planFiles` in `lib/model-files.ts`): JPEG, PNG and WebP images are views, SketchUp and other model or CAD files are model files, anything else (HEIC, text, ...) and files over 500 MB are refused with one sentence on what to do. Every file gets a tile at once; files are sent one after another with a progress bar each (`lib/uploads.ts`, an XMLHttpRequest per file, kept outside React state; only the tiles of files on their way follow it, `components/pending-tiles.tsx`); a refused or failed file keeps its tile, among the views or with the model file as its type says, in `bad` with its reason and a dismiss button. The rail has Select (V), Add views (U) and Add a model file (M).
- **Model file card**: name, type ("SketchUp file") and size, and a remove button. For a SketchUp file also what is in it (#31, below); the scene button comes with #33. Blender scene previews still show below it when a project has them.
- **New project**: the drafting grid, "Start with your design", and two ways in, "Images of your design" (the one primary button, Add views) and "A SketchUp file" (Add a model file), each saying what it gives. The start choice ("I already have a design" or "Start from scratch") is no longer asked; a new project starts from an existing design (#47, below), and adding files to an older one that never said how it starts sets it to that. The heading's summary gives the number of views and model files in `figures`.
- **Reference photos** moved out of Model, to the Look canvas (#58, below). The assistant's opening text no longer mentions them.
- **A view's size is stored** (migration 4: nullable `width` and `height` on `inputs`). The upload route measures each file from its header (`measureImage` in `packages/images/src/images.ts`, following `imageSize`'s rule for rotated photos) before `saveInput`, so the `input.created` event already carries the size; `node evals/seed.ts` does the same. Views saved earlier are measured by `measureViewSizes` (`packages/render/src/view-sizes.ts`) when the project page or its state route is read; an unreadable file is remembered for the life of the server process and not tried again. Model files and unreadable images have no size.
- **Tile thumbnails**: two sizes in `THUMBNAIL_SIZES` at the image's own proportions, `tile` (400 px wide) and `tile-large` (600 px). A tile offers the browser only the ones no wider than twice its image (measured from the sheet), so a sharp screen gets `tile-large` for tiles 300 px wide and more and never more than twice the tile. A tile asks for its file only once the sheet is measured in the browser (before the first paint), so each view fetches one file. The first six tiles load eagerly.
- Records that arrive again unchanged (a file the page added from the upload's answer, then announced by its event) keep their identity in `lib/store.ts`, so nothing that shows them re-renders.
- `MAX_UPLOAD_BYTES`, the file kinds and the guess from the extension moved to `packages/core/src/files.ts`, importable by the browser as `@renderism/core/files`.

Measured: the tile thumbnail of the sample building's street-side view is 400 × 200 px and 8 KB. Adding ten files to a project of 21 views renders each new tile and none of the 21 others (20 tile renders in development, where React renders twice; 597 before the review's fix). On a 2x screen the 224 px tiles at 1440 px and the 270 px tiles at 1280 px load `tile` (400 px), and the 312 px tiles at 1024 px `tile-large` (600 px); with 13 views, each view fetched one file at 1024, 1280 and 1440 px, at scale 1 and 2, with no layout shift. Browser tests (`e2e/model.spec.ts`; no longer in the suite since #82: the look is checked in review, speed and layout shift are measured for #55): with 20 views the sheet loads with layout shift under 0.02 and no tile image file wider than twice its box; at 1280 and 1024 px nothing overlaps or is cut off with a 120-character name, a portrait and a panorama. Tried in the running app: ten files chosen at once with a HEIC and a text file among them (eight views added in about 2 s, two tiles with their reasons), and a 400 MB SketchUp file (added in under 2 s on this machine, shown as a 419.4 MB card).

Known limits:
- A view that could not be measured is tried again once after the app restarts (the memory of it is not stored).
- Files are sent one at a time; ten large files wait for each other. Each upload is held in memory by the server while it is saved, as before.
- Refused tiles sit after the views; a view that finishes uploading after a refused file appears before it.
- A floor plan or other non-image file of an older "start from scratch" project shows as a model file card.

## The start screen says what works (#47, 2026-12-15)

What exists:
- **A new project starts from an existing design.** `createProject` stores the start mode "existing", so the assistant is told so from the first message, also before anything is added. `updateProject` refuses to change a project to "scratch" (`StartRefused`, in `packages/core/src/projects.ts`), with a sentence, and changes nothing of that request; the app's API answers 409 with it. `node evals/seed.ts` takes only fixtures that start from an existing design.
- **Older projects in "scratch" mode** keep it, open, and can be changed, filled with views and rendered as before; the assistant still builds their 3D scene.
- **The start screen** names the image types that can be added (JPEG, PNG, WebP) and what each input gives today: a render of each image from its own camera; a SketchUp file's materials and saved scenes are read and shown, and images of the views are still needed (#31). Under the two ways in, "Start from scratch" is shown as "Coming later". It is text, not a control, and is not shown in a project that did start from scratch.
- **Gone from the screens:** the stage badge on the project list (it said "Upload" for every project), the empty "Scene previews" panel of scratch projects (the panel shows once there is a preview), and mentions of 3D scenes, video and tours in the project list and the project form.

Checked in the running app: the project list, the project form and settings, the four phases empty and with views and renders, One view, and old scratch projects with and without a scene preview. The controls on each screen were listed and looked at, not each one pressed: none belongs to a parked feature, and the tools that cannot work at the moment say why in their tooltip.

Known limits:
- Select (V) is the only mode in the tool rail, so pressing it changes nothing until marking a region (#42) adds a second one.
- The assistant's opening text and suggestions are unchanged (#71).

## Look phase: references, the look in a line, renders to judge it on (#58, 2026-12-13)

What exists:
- **Two columns** on the Look canvas (`apps/web/components/look-canvas.tsx`) when the canvas is at least 540 px wide (so at 1280 px with the views panel and the assistant open): on the left the look in a line above the reference photos, on the right what comes back. On a narrower canvas they stack as the look, what comes back, then the references, so a long list of reference photos never pushes the look or the renders out of sight. No outside and inside switch, no choices, no approval yet (#11, #12, #13, #15, #18, #39, #40 add them to these columns).
- **References** (`components/references.tsx`): one small card per reference photo (the photo cropped to a 4:3 box, 6 px corners, no tint or shadow; its file name and a remove button; a photo that cannot be read says so instead of showing a broken image). Card images load one of two new thumbnail sizes, `reference` (200 × 150) and `reference-large` (300 × 225), offered only up to twice the measured card width (`lib/image-width.ts`, which the tile helpers of the contact sheet and the Render grid, `components/tile-images.ts`, also use), "Only the look is taken from these" under the heading, and an "Add a photo" card last. Dropping images anywhere on the Look canvas adds them as reference photos ("Drop to add as reference photos"); so do the card and the rail's Add a reference photo (U, with its own icon, image-plus, added to `/brand`). Files go through the same upload machinery as Model (`lib/uploads.ts`, `add(files, "reference")`): a card with progress for each file at once, and a refused or failed file keeps its card in `bad` with one sentence (`planReferences` in `lib/model-files.ts`: JPEG, PNG and WebP are taken; HEIC and other image types, other files and files over 500 MB are refused before anything is sent). Adding a reference photo does not set how the project starts. A photo opens large; "use as a view instead" is no longer offered on a reference photo (a view can still be turned into one in Model).
- **The look in a line**: when the project has a brief, "The look" shows (or says that no look is written yet) `lookSummary(project.briefLook)` (`lib/look.ts`, pure: empty gives nothing, up to 200 characters whole, longer cut at the last sentence end at or under 200 characters, and a first sentence longer than that cut at a word with an ellipsis) and a quiet "Read the brief". That opens the whole brief in a dialog (`components/brief-dialog.tsx`, the former `brief.tsx`), for reading and, with Edit, for editing all three parts. A save shows at once, in the dialog and the summary. Changes not saved are kept when the dialog closes (Escape, the close button or the backdrop; a text selection that ends on the backdrop no longer closes any dialog) and are there when it opens again, with a warning if the stored brief changed meanwhile. While the assistant works, Edit and Save are disabled with a sentence saying why. Abbreviations ("e.g.", "approx.") are not taken for sentence ends, and a look with no sentence end early enough is cut between words, also when written one word per line. Nothing of the brief beyond the summary is in the page until the dialog opens.
- **Renders to judge the look on** ("Sample renders"): the first two views, in the order of the views, that have a render (renders of a view that was removed or turned into a reference photo do not count: with no render of a current view the start action shows), each with its chosen version (the final one, else the newest), the view's name and "Version n"; a card opens Render with that view selected (`?phase=render&view=<id>`). The column is headed "Sample renders" (the brand's word for them), not "Renders": #59 requires that no section be headed "Renders" any more. A render that cannot be loaded says so in its box. The image is the `tile` or `tile-large` thumbnail, or the browser copy for a column wider than 600 px, picked from the measured column width; its box is reserved from the render's stored size. With more rendered views, a link leads to all of them in Render.
- **Starting**: with views and no render yet, the right column holds "Create renders · $X to $Y" (an estimate; #113), the canvas's one primary button (while the assistant works it is replaced by a line saying the renders can be started here once it has finished), at first from $0.60 per view (`AGENT_USD_PER_VIEW` in `packages/core/src/estimates.ts`, which the benchmark runner states too: the assistant's turn and the image together, a round figure, not measured; #21, #27). With no views it says what Look will hold and links to Model; the references can be added all the same. The drafting grid shows only while the project has neither views nor reference photos, nor a reference photo on its way. The assistant's opening text no longer mentions a render brief.

- **Events that arrive while the page reloads the project's state** (on opening the stream or reconnecting) are held and applied after it, so the older state no longer overwrites them; before, the assistant starting just after the page opened could be lost until the next event. #59 made the same fix; the merged page keeps one version, which also applies held events correctly when a second reconnect starts before the first reload has answered.
- **A render shown in the assistant's column** now has its box before its image loads (`components/chat.tsx`): its button had no width until then, and the column moved by 0.039 when the Look page loaded at 1024 px with an empty cache (#59 found and fixed the same thing; one fix is kept). A render chosen there opens in One view (#60).

Measured: browser tests (`e2e/look.spec.ts`; no longer in the suite since #82: the look is checked in review, speed and layout shift are measured for #55) at 1280 and 1024 px with 12 reference photos (a portrait and a panorama among them), a look of about 4 000 characters and two renders: nothing overlaps or is cut off and layout shift while loading stays under 0.02.

Known limits:
- The cost on "Create renders" is an estimate per view, not a measurement of the assistant's turn.
- The brief dialog is a plain reading and editing form, as the brief was before; it is not laid out for very long briefs beyond scrolling.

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

Measured (browser tests, `e2e/render-grid.spec.ts`, image model and agent stubbed; no longer in the suite since #82: the look is checked in review, speed and layout shift are measured for #55): while a render is played to the page (waiting, 30 %, 60 %, the new version, done), the other two tiles and the chat record 0 renders, and the rendering tile's box does not move by more than half a pixel. With 20 views (18 rendered, among them a portrait and a panorama) at 1440 px, the first three tiles share a row, loading shifts the layout by less than 0.02 and no tile image file is wider than twice its tile. At 1280 and 1024 px nothing overlaps or is cut off, with a 60-character view name shortened and its full name in the tooltip. When the first renders of four views land, and when one of them fails, no tile moves or changes size and the canvas shifts by less than 0.02. On a 4:1 panorama at 1440 and 1024 px, with an earlier version and without, the longest reason (about 190 characters) stays whole inside the image box, covers no caption, and the tile keeps its size. The heavy test had been failing about one run in two on the chat column, not the grid: a chat image's button sized itself to the image, so it was 0 px wide until the file arrived and then grew 164 px; it now has its width from the start (3 of 3 runs pass).

Known limits:
- The time left follows the render job's status line ("about 20 seconds" in `packages/render/src/jobs.ts`); if that wording changes, it falls back to the pace, which is known only from a quarter done. When the stated time runs out it says "a few seconds left" until the render ends.
- A failure reason has the image box to itself, which is at least 108 px high: enough for the longest reason the code writes today at the narrowest tile. A longer reason would be cut at the box's height.
- The lead under the title leads to Look while nothing is rendered and has about the same length as the usual one; at a width where one wraps to another number of lines than the other, the tiles move once when the first renders land.
- Since #60, "One view", a tile and the views panel open the view on the canvas (below).

## Render phase: one view (#60, 2026-12-13)

What exists:
- **One view on the canvas** (`apps/web/components/one-view.tsx`, loaded with `next/dynamic` when first shown): the view's name as the page title, "Version n of m · width × height px", the All views / One view switch, "Download" (working size of the version shown) and "Download 4K · $0.11" (the existing action; a version that already has its 4K file offers it as "Download 4K" with no price). The render fills the canvas at its own proportions, square corners, on `sunken`, sized in CSS from its stored size (container query units), so nothing moves when it loads. The dimension line under it gives the shown file's width. The agent's notes on a version (or a doubtful automatic check) are a canary note beside the render, under it on a narrow canvas. A view without a render shows its original and says it is not rendered yet (or that it is being rendered, or why the last try failed), with no strip, no downloads, and Compare and Download marked unavailable in the rail; a file that cannot be read says so instead of a broken image. The dialog viewer (`RenderViewer`) is gone: a render chosen in the transcript opens in One view; the image dialog stays for originals in Model, scene previews and reference photos in Look.
- **Address**: `?phase=render&view=<id>&show=one&version=<n>`, worked out in `lib/address.ts` (`addressFrom`, `navigate`). Opening a view from a tile, the switch, the views panel (in Render its links lead to One view at the chosen version) or the transcript is one step in the history, so Back returns to All views; moving through versions and views with the arrow keys replaces the address. A version that is not there falls back to the chosen one (`shownRender` in `lib/render-states.ts`).
- **Frame** (`components/view-frame.tsx`): zoom in (+, also =), zoom out (-) and fit (0) from the rail and by key, about the middle of the frame, up to 8 times; dragging pans while zoomed. Compare (C) puts the original over the render, clipped at the divider, in the same frame and at the same zoom, labelled "Original" and "Render" on `surface` chips; the divider is a slider (arrow keys, Page Up/Down, Home, End when focused) and follows the pointer. Zoom, pan and the divider write CSS variables on the frame inside `requestAnimationFrame`; React hears of the divider only when the drag ends. The 4K file is loaded only once the render is shown wider, in device pixels, than its working-size file, and only if it already exists. A new version or view is decoded before it replaces the one shown.
- **Versions strip** (`components/versions-strip.tsx`): every version oldest first with its panel thumbnail and "Version n"; the one shown outlined in blueprint, the chosen one says "Chosen", one with a 4K file "4K". It scrolls sideways and keeps the version shown in sight. "Use this version" sits at its end while the version shown is not the chosen one.
- **Keys**: left and right arrows move through the versions, up and down to the previous and next view of the panel (also right after a view is chosen there); none while typing, nor while the focus is in the assistant's column. Rail of Render: Select, Compare with the original, Zoom in, Zoom out, Fit to the canvas, Download this version (the version shown in One view; the chosen version of the selected view in All views). The zoom tools are marked unavailable in All views; Compare there opens the selected view (or the first rendered one) in One view, comparing.
- **The assistant knows what is on screen**: in One view the composer shows a chip with the view's name and version; removing it applies to the next message only (another version brings it back). A message sent with it posts `about: { render }`; the chat route finds the render in the project (a render that is not there is refused with a sentence, nothing stored, no turn), works out its view and version number (among all of the view's renders, the same count the page makes), and adds `viewContextBlock` (`packages/agent/src/prompt.ts`, an `<on_screen>` block after `<project_state>`; angle brackets and control characters in a view's name are replaced, so a name cannot close the block or open another) to what the turn is sent. The transcript stores and shows the user's text alone. The agent's instructions say what the block means.

Measured (browser tests, `e2e/one-view.spec.ts`, image model and agent stubbed, `next dev`): dragging the divider for two seconds ran no task over 50 ms and React committed nothing until the drag ended (no longer in the suite since #82; measured for #55; the drag itself is still tested); opening, zooming and comparing a version without a 4K file requested no 4K file and made none.

Known limits:
- **Version numbers** are counted among all of a view's renders: the page's state holds the 200 newest records and every render however old (`listArtifactsOfKind` in `@renderism/core`), and the chat route counts from the same source. A project with thousands of renders sends them all to the page.
- While One view is open, a render's progress re-renders neither One view, its strip nor the chat: the view's state is taken anew only when its content changes, and the chip's data only when the view, the number or the file does.
- The version is kept in the address by its number; versions are never removed today, so the number is stable.
- Zoom resets to fit only when the picture's size changes (another view of another size), not on every change of view.
- A long view name is cut in the title with the full name in its tooltip.

## Deliver (#61, 2026-12-13)

What exists:
- **The list** (`apps/web/components/deliver.tsx`): one table row per view with a render, on one `surface` card, with row and column headers: a thumbnail of the chosen version, the view's name (its file's name without the extension, as in the views panel), the version number, the working size in pixels, the 4K column ("4K ready", "Making 4K" with "about half a minute" under it, or "Not made yet · about $0.11") and the two downloads. On a narrow canvas the version and size go under the name, one to a line, the 4K column is left out (the 4K button still states the price) and the two downloads stack. Below 448 px of canvas (since #89; for example 900 px with the views panel and the assistant open, about 250 px of canvas) the table has no columns: each row is two lines, the checkbox beside the name with its version and size, and the two downloads (icons and "4K · $0.11") side by side under them, wrapping when they do not fit, so the name keeps the width of the card. At 448 px and wider the rows are unchanged (at 1280 and 1440 px the canvas left of the assistant was pixel-identical before and after). Since #44 each row of a view in the shot list has a checkbox for the zip, and the footer holds "Download all" (below). Views without a render follow under "Not rendered yet", each with "Open in Render" (and its state when it is rendering or failed), which opens it in One view. With no render at all, the empty phase says what Deliver will hold and leads to Render.
- **Downloads**: "Download" saves the chosen version's working-size JPEG (the browser copy, written at working size next to every render) under a readable name; "Download 4K · $0.11" calls the existing 4K action (`POST /api/projects/[id]/renders`), then saves the 4K file as `<name>-4k.png`; a row whose 4K file exists offers "Download 4K" without a price and makes nothing. Several rows can make their 4K file at once; the rest of the page stays usable. Whether a 4K file is being made comes from the project's jobs as well as from the click, so it survives leaving Deliver and a reload, and the button stays disabled meanwhile; a file finished after the user left Deliver is not saved, and its row then offers it ready. Starting and finishing a 4K file is announced to screen readers. A failed request leaves the row as it was, with a sentence under its downloads on what happened (in plain words, `failureReason`; a render file that cannot be read says to make a new version), and the button to try again.
- **File names** (`apps/web/lib/deliver.ts`, `downloadNames`): lower-case words of the view's name joined by hyphens, accents dropped from Latin letters, other scripts kept with their marks, at most 200 bytes (cut between characters), "view" when nothing usable is left, then `-v<version>.jpg`. Rows whose names would collide keep the plain name for the first and get a number for the others, skipping names other rows have.
- **Selecting**: the view's name in a row selects the view (address and views panel); the selected row has a blueprint mark on its left edge. The rail of Deliver: Select and "Download the selected render" (D), which saves the selected row's working-size file under its readable name, and is marked unavailable without a selected rendered view.
- The price of a 4K file is `PRICE_4K` in `components/renders.tsx`, used by Deliver and One view.

Measured (browser tests, `e2e/deliver.spec.ts`, image model stubbed, `next dev`): opening Deliver, selecting rows and waiting requested no 4K file and made none; a 4K file is charged once, also when it is downloaded again; a failed 4K request charged nothing.

Known limits:
- The page keeps the 30 newest jobs (`keepJobs`): a 4K file still being made after 30 newer jobs started (a large batch of renders) no longer shows as being made after a reload or on coming back to Deliver. Pressing again joins the same request on the server, so it is charged once.
- The working-size download is the browser copy (JPEG, quality 88), which is the working size because it is capped at 2048 px and working size is about 1400 px; the PNG the model returned is not offered.
- One view's downloads saved under the stored file names until #87 (below).

## Shot list (#39, 2026-12-13)

What exists:
- **Stored list** (`packages/core/src/views.ts`, migration 5, table `views`): every view of the design has a row with an id of its own, the upload it comes from, the image it is rendered from (`relPath`, which renders still point at), a name, a group (exterior, interior, or not sorted), a place and whether it is included. A new upload goes to the end of the list; removing an upload or turning it into a reference photo removes its view. Existing projects get their list from their uploads the first time it is read (`listViews`), named after the files ("street-side.jpg" is "Street side"), in upload order, included, not sorted. Names are 1 to 120 characters, trimmed; a longer or empty name is refused with a sentence. A reorder must name every view once, or nothing changes. Every change emits `views.updated` with the whole list. An upload has at most one view (a unique index), and the list is read first and only brought in line with the uploads, in one write transaction that reads it again, when something changed.
- **Rendering** (`packages/render/src/render-source.ts`, called by `renderView` before any job is recorded, and again by the render job): a source must be a file of the project exactly as it is stored, so another spelling of the same file (`inputs/./a.jpg`, `inputs//a.jpg`, `inputs/../inputs/a.jpg`, other capitals) is refused with a message telling the agent to give the file as the shot list lists it. A view the user left out is refused, naming it, and so is a render of it (`renders/<id>.png` or its `.web.jpg`), followed back through the renders' sources to the view however long the chain; a chain of an included view keeps rendering at any length. Nothing is charged or stored, and a refusal from the tool leaves no failed render behind.
- **Agent**: `<project_state>` lists the shot list (name, file, size, "left out by the user" where so) under "exterior views" and "interior views" once views are sorted, and names each view in "renders so far"; a group without views is not mentioned. New tool `set_shot_list` names and sorts views and sets the order, all or nothing; it cannot include or leave out a view. The tool log names views by their list names (`render_view`, `look_at` of one view); the list is read once for the state block and once per reply that calls tools. The instructions say to refer to views by those names. The browser test's stand-in agent renders the included views in the list's order.
- **App**: the page state carries `views`. The views panel shows each view by its name, under Outside and Inside headings once views are sorted (with "Not marked yet" when some are and some are not; no heading while none are), and an eye to leave a view out or include it (a left-out view stays in its place, its thumbnail faded and its state "Left out"). "Group the views", always shown at the foot of the panel, puts Outside and Inside choices under every view, in place of the rename and move controls, until "Done grouping" (its label names neither group, so a project that has only one kind is not told about the other). On hover or focus (always shown on screens without hover): Rename (a text box, saved with Enter or on leaving it, Escape cancels, with Outside and Inside choices under it) and Move up / Move down, within the view's group; quick moves each move the view one place, their orders sent one after another. Routes: `PATCH /api/views/[id]`, `PATCH /api/projects/[id]/views`. Render's tiles, Model's contact sheet and Look follow the list's order, and their tiles carry the list names (title, labels, progress line, picture text); Render groups its tiles under Outside and Inside, and a left-out view's tile says so; Model's tiles carry an Outside or Inside tag. Look has an Outside/Inside switch when the included views are both outside and inside (views left out do not count, the owner's decision), and its start action counts only included views of the group shown (`groupRun` in `lib/shot-list.ts`). By the owner's decision, while such a project has included views not marked yet, Look offers no start: it lists those views, each with Outside and Inside choices, and the start appears once every view is marked. Deliver's rows follow the list and are named and downloaded under the list names. One view's title and the composer's chip use the list name. New icons on `/brand`: Pencil (rename), ChevronUp and ChevronDown (move in the list).

Measured: unit tests (core 34, render 45, agent 34, web 154, evals 58, blender 5, all passing) and the full browser test (`corepack pnpm --filter @renderism/web test:e2e`, 156 passed in 3.6 min; the two-quick-moves test 30 of 30 with `--repeat-each`), all free (image model and agent stubbed). The case-insensitive refusal was run on this Mac's case-insensitive disk.

Known limits:
- What the real agent writes about views in its own messages has not been checked; that needs a paid run.
- Views of other origins (saved scenes, proposed cameras) have no way into the list yet; the table allows them (`input_id` null).

## Per-view review state (#41, 2026-12-14)

What exists:
- **Stored decision** (`packages/core/src/views.ts`, migration 6: `views.review`, `views.review_note`): each view of the shot list is approved, needs changes (with a note, trimmed, 1 to 10,000 characters, refused rather than cut), or has no decision (`setViewReview`). The decision belongs to the view, not to a render file, and survives renaming, moving and leaving out. Every change emits `views.updated`.
- **A new render, or another chosen version, sends the view back to review**: the render job clears the decision of the view it rendered (`clearViewReview`), whoever started it, and so does `setFinalRender` ("Use this version" and the agent's `set_final_render`) when the chosen version really changes (the owner's decision). Choosing the version already chosen changes nothing. Making a 4K file is not a new render.
- **Needs changes** goes through the chat route (`POST /api/projects/[id]/chat` with `needsChanges: { view }`): the note is the user's message, the agent's turn gets a `<needs_changes>` block naming the view, the version judged and its file, and a PreToolUse guard (`onlyViewGuard` in `packages/agent/src/hooks.ts`) refuses `render_view` of any other view in that turn, with a reason the agent can read. Since #90 the same guard refuses `set_brief` in that turn, so a note on one view cannot change the shared brief (scene, look, view map) that drives every view; the refusal names the view and tells the agent to carry the change in that view's `view_notes`, or to ask the user whether it should apply to every view. The `<needs_changes>` block says so up front. Ordinary turns save the brief as before. Tested with the SDK stand-in (`apps/web/test/needs-changes-brief.test.ts`, free); the real agent's behaviour in such a turn (#41's paid check saw it rewrite the look) has not been re-run. A view of another project, a view left out of the renders, a view with no render and an empty note are refused before anything is stored; so is a message while the assistant is working, and the view keeps its decision. The browser test's stand-in agent renders only that view in such a turn and leaves the brief as it is.
- **Approve** is `PATCH /api/views/[id]` with `{ review: "approved", render }`, naming the version the user saw; it is refused (409) when that is not the view's chosen render any more, and when the view has no render. Needing changes cannot be set there (it needs the note and the turn). A request body that is not JSON gets a 400 with a sentence on every route.
- **App**: One view has "Needs changes" and "Approve" in its heading while the chosen version is shown; "Needs changes" opens a note on canary paper under the buttons (Enter sends, Escape puts it away, the price of a render is said). Render's tiles say To review, Approved (good), Needs changes (warn), Rendering, Failed or Not rendered; the filters follow those states; the heading says "n of m approved" (included views only). The views panel's line is "Approved", "Needs changes", or "Version n of m" for a view to review. Deliver lists approved views first and the rest under "Not approved yet", with the views not rendered at its end. "Download 4K" of a view that is not approved, or of a version other than the approved one, asks first in a dialog that says the price (or that the file is already made); approved views download at once.

Measured: unit tests (core 45, render 45, agent 34, web 190, evals 58, blender 5, all passing) and the full browser test (160 passed in 6.7 min), all free (image model and agent stubbed). Looked at in the running app at 1440 px on the sample building with the stand-in agent: Render with an approved and a to-review view, One view with the note open, the 4K question, Deliver in two parts, and a "needs changes" round trip back to "to review".

Known limits:
- A real "needs changes" round trip with the real agent and image model (about $0.05) has not been run.
- Approve shows as done from the click until the page's state says so; if the event stream is down at that moment the button stays busy until it reconnects.
- From "Approved" the only way back is "Needs changes" (or a new render, or another version); there is no plain "undo approval".
- The chat transcript now orders messages written in the same millisecond by the order they were written (rowid), not by their random id.

## Prices in one place, One view's follow said and without a flash (#96, 2026-12-14)

What exists:
- **The working-size price is defined once**: `PRICE_RENDER_USD` (about $0.05 since #46) in `packages/core/src/estimates.ts`, next to `PRICE_4K_USD`. The image model's price table (`ESTIMATED_PRICE_USD["1K"]`) reads it; the page stated it in the note of "Needs changes" until #113, which states the estimate of the whole request. The copy in `review-actions.tsx` is gone. #96 did not change the prices; #46 raised this one from $0.03.
- **The browser specs read the 4K price** from `@renderism/core/estimates` (`deliver.spec.ts`, `download-all.spec.ts`); a unit test guards that no spec writes `0.11`.
- **One view moves in the same render that brings the new render** (`useFollowNewRender` in `apps/web/lib/follow-new-render.ts`, React's pattern for information from previous renders, around `followNewRender`): the version to show is decided while rendering, and the address is replaced afterwards. Before, with the version named in the address, "Version 2 of 3" (the old version, the new count) was painted for a frame before "Version 3 of 3".
- **A quiet note** after the version line, "· New version n is ready" in `ink`, no motion, also announced politely to screen readers. It stays while that version is shown and goes when the user shows another version or view.

Measured: unit tests, free, image model stubbed (core 3, web 6): the page's price for one and two renders equals the ledger's charges. In the running app (stand-in agent and image model, sample building), the version line and the picture's file were recorded every animation frame while a new render arrived in One view at `version=<n>`: before the change the frames went "Version 2 of 2", "Version 2 of 3", "Version 3 of 3"; after it, "Version 3 of 3", "Version 4 of 4 · New version 4 is ready", with no frame of the old version under the new count.

Known limits:
- As for any change of version, the old picture stays on screen while the new file is decoded (a few frames), under the new version's line; it is not shown again once the new one has been painted.

## One view follows a new render (#86, 2026-12-14)

What exists:
- When One view shows the chosen version of a view (the address names it, or no version) and a new render of that view arrives and becomes the chosen one (the newest, or the one the assistant marks final), the screen and the address move to it; the address is replaced, not a new step in the history. A user looking at any other version stays on it, and so does everyone when the new render does not become the chosen one, when another existing version becomes the chosen one, or when a render's record only changes (a 4K file made). The decision is `followNewRender` in `apps/web/lib/render-states.ts`; `components/workspace.tsx` compares the view's renders with those it last saw and calls it (since #96 through `useFollowNewRender`, during render).

Measured: unit tests `apps/web/test/follow-new-render.test.ts` (9) and the browser test `e2e/follow-new-render.spec.ts` (2), free (image model and agent stubbed).

Known limits:
- The page decides from what it held before the change; after the event stream reconnects (a full reload of the state), a render that arrived while it was down counts as new and is followed the same way.

## Download all (#44, 2026-12-14)

What exists:
- **The zip** (`packages/render/src/download-all.ts`): `downloadAll` streams the chosen render (marked final, else the newest) of every included view with a render, or of the ticked views only, in shot-list order, named `<place>-<view name>-v<version>.png` (`01-street-side-v3.png`; the place is padded to two figures or more, so the names sort in list order) and `...-4k.png` in 4K, plus `notes.txt` listing each view by its list name with its version, its file and the agent's notes on the chosen render ("No notes." when there are none). Working size puts in the stored PNG byte for byte. "4k-made" zips the 4K versions already made and is refused, naming the views, when one is missing. Neither makes or charges anything. A view id that is not one of the project's is refused. Every refusal happens before the stream starts.
- **Making the 4K versions** (`makeMissing4k`): refused before anything is made or charged when the user's yes (`confirmedNew4k`) is missing or smaller than the number now needed, or when their total is more than the budget has left; then each missing one is made through `deliveryVersion`, one after the other, one charge each. When one fails, those made before it stay made and charged once, and `FourKFailed` names the view; asking again makes only what is still missing. `downloadAllPlan` says what it would make and charge; a 4K version counts as made only when its file is on the disk (`storedDeliveryVersion` in `jobs.ts`, the same check `deliveryVersion` uses).
- **Zip writer** (`packages/render/src/zip.ts`), no dependency: entries stored (renders do not compress), read from disk in 1 MB chunks with the CRC-32 computed on the way (`node:zlib` `crc32`) and written in a data descriptor, UTF-8 names, zip64 end records once the archive passes 4 GB. Nothing holds the whole zip in memory, on the server or in the browser.
- **File names** of views (`fileWords`) moved from `apps/web/lib/deliver.ts` to `packages/render/src/file-names.ts` (browser-safe, `@renderism/render/file-names`), so the rows and the zip name a view the same way.
- **Routes**: `GET /api/projects/[id]/download[?size=working|4k][&views=<id>,<id>]` streams a zip, named after the project (`<title>-renders.zip`, `-renders-4k.zip`), and never makes or charges anything; `GET .../download/plan[?views=]` answers `{ files, new4k, priceUsd }`; `POST .../download { size: "4k", confirmedNew4k, views? }` makes the missing 4K versions and answers `{ made }`. A refusal is a 409 with its sentence; a 4K version that failed part-way is a 502 naming the view, with the reason in plain words (`fourKFailureReason` in `lib/deliver.ts`, shared with the rows' 4K button). Helpers in `apps/web/lib/download.ts`.
- **Deliver** (`apps/web/components/download-all.tsx`): a checkbox on each row of an included view, all ticked when the page opens (a row added later comes ticked). A footer at the foot of the canvas (sticky, hairline border) says how many renders are chosen and how many new 4K versions the page expects, with "Download working size" (a link to the GET) and "Download 4K · about $<total>" (primary; without a price when every 4K file is shown as made). The 4K one asks the server for the plan, states its count and total price in a dialog (no dialog when there is nothing to make), Cancel or Escape makes nothing; "Make and download · $<total>" posts the plan's count, then the browser saves the zip from the GET link. Errors are said in a sentence above the footer. On a narrow canvas the footer's buttons go full width, one above the other, and wrap their text; below 320 px of table the rows drop their thumbnail so the name keeps some room.

Measured: unit tests for the zip and the routes (render 22, web 16) and the browser test `e2e/download-all.spec.ts` (3), free, image model stubbed. One real working-size download of the seeded sample building from the running app (stand-in agent and image model): 200, `application/zip`, chunked; `01-street-side-v1.png`, `02-from-above-v1.png`, `notes.txt` listing both; `unzip -t` reports no errors; nothing charged, no 4K made. In the same app, the 4K flow saved `sample-building-fixture-renders-4k.zip` from `/api/projects/<id>/download?size=4k`.

Known limits:
- The footer's count and price are the page's estimate (from the 4K files it shows); the question states the server's plan, and that is what is confirmed and charged. They differ only when a 4K file has gone from the disk.
- A row of a view left out of the shot list, and a render whose view is gone, have no checkbox and are not in the zip; they can still be downloaded one at a time.
- Closing the page while 4K versions are being made does not stop them; those made are kept and charged once, and the zip is then not saved.
- If the working-size or 4K link ever meets a refusal (a race with another tab), the browser saves the error text as a file instead of showing it. Since #88 only in the moment between the page's check and the download (see below).

## A refused zip says why (#88, 2026-12-15)

What exists:
- `GET /api/projects/[id]/download?...&check` runs every check of the same download (the files are on the disk, the 4K versions are made, the views are the project's) and answers 204, or the refusal: a 409 with its sentence. It reads and zips nothing: the zip stream starts only when it is read.
- Deliver's footer (`apps/web/components/download-all.tsx`) checks before the browser saves either zip: "Download working size" is still a link to the GET (right-click and save works as before), but a click asks the check first; the 4K one checks after the plan or after the 4K versions are made. A refused zip is said above the footer as "The zip was not downloaded." followed by the server's sentence (what is missing and what to do); nothing is saved. A zip that passes is saved straight from the GET as before.

Measured: free, image model and agent stubbed. Unit tests: 4 route tests of `?check` in `apps/web/test/download-all.test.ts` (apps/web 229 passed, 0 failed); type check and every unit test pass. Browser tests `e2e/refused-download.spec.ts` (2) and `e2e/download-all.spec.ts` (3): 5 passed. The successful zips are still saved straight from the GET route. The whole browser suite was not run for this change.

Known limits:
- A file removed in the moment between the check and the download is still saved as the error text; the window is one request long.

## Views panel names and honest counts (#73, 2026-12-14)

What exists:
- **Names without the extension.** Every place that names a view (views panel, Look, Render, Model's contact sheet) uses `viewName` in `apps/web/lib/shot-list.ts`: the name in the shot list, or, for a view whose place has not arrived yet, the name the list will give it (`defaultViewName`, now in `packages/core/src/view-names.ts`, browser-safe as `@renderism/core/view-names` and still exported from `@renderism/core`).
- **Long names in the panel** (`ViewName` in `apps/web/components/view-row.tsx`): up to two lines; a name longer than that shows its start on the first line and its end on the second ("Garden side…" / "…race view 08"), so names that differ only at the end can be told apart without hovering. Every row is the same height (78 px since #151) whatever its name; under the name sit the line of state and the line of the view's route. The rename and move controls take the place of the route on hover, on keyboard focus and while one of the row's buttons has the focus, so a row moved from under the pointer still takes the next click; they never cover the name or the state.
- **Counts.** `renderCoverage` and `coverageLine` in `apps/web/lib/render-states.ts`: while some views have no render, Render's line under the title and Look (under the sample renders) say "8 of 20 views have a render." with a link to Render filtered by Not rendered ("Show the views not rendered yet"), or, when no view is merely not rendered, by Failed ("Show the views whose render failed"; a view whose latest render failed may have an earlier one); `withoutRenderFilter` chooses. Look counts the views of the group it shows. `Destination` in `lib/address.ts` can now set or clear Render's filter.

Measured: unit tests (`apps/web/test/names-counts.test.ts`, 11) and the browser test `e2e/names-counts.spec.ts` (2), free, image model and agent stubbed. In the running app with 20 views (18 long names, 8 rendered): layout shift 0 on Look and Render at 1440, 1280 and 1024 px; nothing cut off at 1024 px; all panel rows 70 px high, the whole name visible while a row's controls show.

Known limits: on a touch screen the row controls always show, over the end of the line of state. Render's tiles and Look's sample-render cards still cut long names at the end. Nothing offers to render only the views without a render; the link leads to them in Render, and the renders are asked for in the chat.

## The 4K price in one place (#85, 2026-12-14)

What exists: the price of one 4K version is defined once, `PRICE_4K_USD` in `packages/core/src/estimates.ts` (browser-safe, also exported from `@renderism/core`). The image model's price table (`ESTIMATED_PRICE_USD` in `packages/ai/src/nano-banana.ts`) reads it, so the budget check of a 4K version and the plan of "Download all in 4K" both use it; the page states it through `fourKPrice(count)` in `apps/web/lib/deliver.ts` ("Download 4K", the 4K note of Review, Deliver's rows and the footer of Download all). The copies in `apps/web/components/renders.tsx` are gone; `PRICE_4K` there is now `fourKPrice(1)`. The price itself is unchanged.

Measured: unit tests, free, image model stubbed (core 2, web 4): the plan route's price equals the one 4K charge the ledger records, and the page's price for one and for three new 4K versions equals the definition and the plan.

Known limits: none left for the prices; the working-size price was given one definition by #96.

## Browser tests tightened (#92, 2026-12-15)

The review of #82 left seven points on the browser tests that remained. This issue settles them. Only tests changed; no file of the app did.

What changed:
- **A failed render** (`render-grid.spec.ts`): the test waits for the opened view's address and requires the sentence that its picture cannot be shown. Before, that check was skipped when the view had not opened.
- **The brief** (`look.spec.ts`): "Edit" is required, no longer optional; so is "Save" where the test checks that it cannot be used.
- **The start action** (`look.spec.ts`): the test requires that Look says the start waits for the assistant.
- **The running indicator** (`shell.spec.ts`): the list must hold the running render with its step, the waiting one, and the failed one with its reason.
- **A refused reference** (`look.spec.ts`): the card must carry the reason the app gives for refusing the file, not just any word.
- **An unused local** in `shot-list.spec.ts` is gone.
- **Three behaviours that had no test since #82 have one again**: in Model, the focus stays on the canvas after the last view is removed by keyboard while a model file remains; the progress on a running tile follows the render's; a tile says "Rendering" until the new version's picture has loaded.

One departure from the issue's wording: it asks that the start action is still there and cannot be used while the assistant works. The app replaces the action in Look by a sentence then, so the test requires that sentence instead of a disabled button.

The suite has 99 tests in 19 files, with those of #71. The cap is 100 since the owner's decision of 2026-12-15 (90 before).

Measured (2026-12-15, free: image model and agent stubbed), on this Mac while other work was running, all 99 passing each time: 3 min 36 s, 3 min 40 s and 4 min 3 s at load averages between about 11 and 44; 6 min 8 s and 11 min 32 s at load averages of 120 to 230.

Known limits:
- That the suite stays within 3 min 30 s on a quiet Mac is not shown: no quiet run was possible. The owner accepted merging with this open (2026-12-15).
- Two weak checks outside the issue remain, found in review: in `model.spec.ts`, "upload: a file the server fails on…" checks the tile's text only with `/[a-z]{3,}/i`, so any word that is not the server's own fault text passes; in `look.spec.ts`, the test of an unsaved edit has a conditional branch (the user is asked, or reopening shows the edit).

## Browser tests pruned to flows (#82, 2026-12-14)

By the owner's decision of 2026-12-13 (rule 11 in `CLAUDE.md`, `.claude/rules/testing.md`), tests cover what the app does, not how it looks; the look is checked by review in the running app. This issue took out the browser tests, and the parts of tests, that checked the look. No file of the app changed.

What changed:
- **Browser suite** (`apps/web/e2e`): 163 tests in 15 files before (on `11fc685`), 84 in 11 files after: `render-grid` 13, `model` 14, `look` 14, `shell` 10, `deliver` 10, `one-view` 8, `shot-list` 5, `review-state` 4, `download-all` 3, `flow` 2, `harness` 1. The issue's count of 155 in 12 files was taken before #39, #41 and #44 added the shot list, review state and download all tests; the owner decided those are pruned by the same rule, with the cap of 90 unchanged.
- **Files removed**: `e2e/fonts.spec.ts`; `e2e/screens.spec.ts` (its project-list test moved to `flow.spec.ts`); `e2e/look-review.spec.ts` and `e2e/look-followups.spec.ts`, folded into `look.spec.ts`. The unit tests `apps/web/test/no-literal-colours.test.ts` and `apps/web/test/brand-layout.test.ts` are removed; `no-google-fonts.test.ts` is kept unchanged.
- **No longer asserted anywhere in the suite**: styles, classes, `aria-` attributes, sizes and positions of boxes, layout shift, the page at given widths, image file sizes against their boxes, wording for its own sake, and things that "appear nowhere". Also gone: the long tasks and React commits while the compare divider is dragged, and the render counts while a render plays; speed is measured for #55, not in the suite. Dragging the divider is still tested (which image shows at a point after the drag). `boundingBox` and `getBoundingClientRect` remain only to place the mouse or drop files.
- Every flow the issue lists keeps at least one browser test. The earlier sections (#56 to #61, #45) that describe such checks as browser tests now say that they are no longer in the suite.

Measured (2026-12-14, free: image model and agent stubbed, no keys): the whole suite, `corepack pnpm --filter @renderism/web test:e2e`, 84 passed in 4.1 min (4 min 11 s wall clock), on this Mac while another project's test runs were loading it (load average about 80), so not with nothing else running. Unit tests: core 45, render 67, agent 34, web 201, evals 58, blender 5, all passing; the type check passes.

Measured again the same day, at the tests of `e2b5daf`, no keys, on a quiet Mac (load average 5 to 8, no other test runs, though not with everything else closed): 84 passed in 2.8 min (2 min 48 s wall clock), within the criterion's 3 min 30 s.

Known limits:
- Nothing in the suite fails when a screen looks wrong; the look rests on the interface reviewer and `.claude/rules/brand.md`.

## Testing starts again from nothing (2026-12-13)

At the owner's request the images, results and records of the earlier trial runs were removed from the repository and from the issues, so that the next tests are made from scratch on the new interface. The general rules those runs led to remain (in the agent's instructions, `CLAUDE.md` and the issues).

- **Free checks** use `evals/fixtures/sample-building`: two flat-shaded views of a generic building and two colour boards, drawn by a script for this repository.
- **Quality is judged on the owner's own views**, which are never in git: they live in `evals/local/` (ignored), and `node evals/seed.ts <name>` finds fixtures there too.
- **Nothing about render quality, consistency, time or cost is verified at present.** `evals/calibration/` is empty until #21 has been run.
- Commits before this date still contain the removed files; the owner chose not to rewrite history.

## Browser test of the whole flow (#45) — done (2026-12-13)

What exists:
- **`corepack pnpm --filter @renderism/web test:e2e`** (Playwright, Chromium): starts the app on port 3245 with a temporary data folder and no API keys; every connection the app's Node code tries to open to another host is refused and logged (connections made by native code, such as Turbopack's, are outside that guard), then runs the whole flow (new project, "I already have a design", upload the two views of the sample-building fixture, "Create renders", the brief, one render per view in the gallery, the viewer, the compare slider, "Download 4K" and a PNG of at least 5000 px) and one example test per screen (since #82 the screens' tests are in their own files, and `screens.spec.ts` is gone). `apps/web/e2e/support/harness.ts` has `seedProject`, so a new interface criterion is a test of a few lines. `CLAUDE.md` says to run it before every pull request that touches `apps/web`.
- **Image model stand-in** (`RENDERISM_STUB_IMAGE_MODEL=1`, `packages/ai/src/image-model-stub.ts`): `generateImage` returns a warm-tinted copy of the first image of the request at the measured working size (1426 px on the long side); `upscaleImage` returns the same picture, with the same proportions, at 5704 px. No network. A render keeps its source's proportions up to 21:9, wide or tall (measured on the real model for a 2:1 source only). Beyond that it comes back in the nearest proportions the model accepts for such a shape (21:9, 4:1 or 8:1; 1:4 or 1:8), so a 6:1 panorama reaches the warning about changed proportions. That the real model does this is an assumption (owner's decision, #67), not a measurement.
- **Scripted agent** (`RENDERISM_STUB_AGENT=1`, `packages/agent/src/scripted-agent.ts`): `startAgentTurn` runs `set_brief` and then `render_view` once per uploaded view through the project's real tool handlers (`projectTools` in `tools.ts`), with transcript rows like the real agent's. No model call. After Stop, a row whose render was saved says done and keeps its output and images (the render is in the gallery); any other row that was running is marked stopped (#67).
- **Before the first run on a machine**: `corepack pnpm --filter @renderism/web exec playwright install chromium` (Playwright 1.55.1, pinned in `apps/web/package.json`).
- **Archivo served from the app** (`next/font/local` in `app/layout.tsx`), no longer fetched from Google by `next/font/google`, which on a cold `.next` made the dev server connect to fonts.googleapis.com and fonts.gstatic.com from native code the guard cannot see. The file is `files/archivo-latin-wdth-normal.woff2` from the npm package `@fontsource-variable/archivo` 5.3.1 (tarball sha1 aa2c9bc25035c27a91a917248190ff6ea145990d; file sha256 e3a28eade21a900c7155a247757f4b2834c07bb7ef07ad7efa55cebaac1e8f5e, 90 KB): the Latin subset with both axes, weight 100 to 900 and width 62 % to 125 %, the same axes as before. Since review, the Latin Extended file from the same package is served too (`files/archivo-latin-ext-wdth-normal.woff2`, file sha256 5717f37059660ca5c899bad6c48ee22c3ac55cb3c484055241689d0f905a1a86, 86 KB), on its own unicode range and not preloaded, so names such as Dvořák, Łódź or Şişli are drawn in Archivo throughout; the browser fetches it only for a page that uses one of its letters (as Google's subsets did). Vietnamese is not included. Its SIL Open Font License is `app/fonts/OFL.txt`. The package is not a dependency; only the file is committed.
- **Refused next to real keys** (`stubSwitchedOn` in `packages/core/src/stubs.ts`): either stand-in throws, naming itself and the key, when `ANTHROPIC_API_KEY`, `GEMINI_API_KEY` or `GOOGLE_API_KEY` is set to a non-empty value. Any value but empty or `0` switches a stand-in on, so a misspelt value cannot fall through to a paid call.

Measured: 8 browser tests (with the font check added in review, `fonts.spec.ts`, removed with #82) pass in about 12 to 25 seconds on this Mac with a cold `.next` (an earlier run, still loading the font from Google, took about 3 minutes); the guard's log showed no connection to Anthropic or Google. On that cold run, with no keys in the environment, every TCP socket of the processes running in `apps/web` was sampled ten times a second with `netstat -anv` (178 samples, 1673 socket rows): all were to 127.0.0.1, none to an outside address.
- **Stand-in agent's closing message** counts what succeeded: when a render call fails it says how many of the views were rendered and names the ones that were not. Long file names are shortened to the 80-character render label.

Known limits:
- The stand-in render is a tinted copy, so the test proves the flow and the screens, not anything about the image.
- What the image model's stand-in makes costs nothing and writes no row to the cost ledger (#67), so the browser tests count 4K jobs, not charges; that a real render and 4K version are charged once is covered by unit tests. The app still states its prices, and the budget check before a 4K version still applies, in a project made with the stand-in.
- It cannot run while another `next dev` runs in the same folder (Next.js allows one dev server per folder).
- A passing browser run removes its temporary folder (`renderism-e2e-*`), and passing unit tests remove theirs; a failing browser run keeps its folder and prints where it is (#67).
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
- **`node evals/run.ts`**: render mode by default, through the app's own render job (`renderView`) with the frozen brief, hero first, the other views with crops cut from this run's hero render. `--agent` runs the whole agent flow on a fresh copy of each chosen view's fixture, always with every view of the fixture as a user's project would have; `--views` only chooses which of the agent's chosen renders are reported. The runner answers the agent's approval requests with a yes (the run and its cost were confirmed before it started), so a run never waits for an answer; run.json lists what was approved. Options `--views`, `--label`, `--repeat`, `--dry`, `--yes`. It prints the estimate (renders × about $0.05, or about $1.20 per two views of each fixture the agent works on, an estimate until #21 has measured it) and asks before spending; in agent mode the question also shows the most the run can cost: per agent run (one per fixture and repeat) the agent's cap on its turn (`TURN_CAP_USD`, $3) plus a new project's budget (`DEFAULT_BUDGET_USD`, $25, now exported by `@renderism/core`), $28 today; in render mode the number of renders is fixed and the question shows the estimate only. That is not a maximum: it is the price without reference images, and a view costs about $0.0017 more for each crop or style image it is sent with (#46), and more when the image model thinks for longer. Missing keys are reported before the question, and input that ends without an answer (closed, or not a terminal) is a no: "Nothing was run" and a clean exit. It loads `.env.local` from the repository folder when it exists.
- **Output** in `evals/results/<date>-<label>/`, or in `evals/local/results/<date>-<label>/` when the run includes any of the owner's views (dry runs too), so that no image of a real design enters git. A second run with the same label gets `-2`. The folder holds JPEG copies of the sources and renders, at most 1600 px on a side; `index.html`, a contact sheet with source and renders per view, scores and the request; `run.json` with the commit (`-dirty` when tracked files had changes), the image model, the request text per view, and per render its structure score, seconds and estimated cost. In agent mode also the agent's cost and the image cost (from the ledger), the agent's last reply, any errors, the approvals answered, and for each chosen render the agent's notes and the request it was made from, as sent: the render job now writes each render's request beside it (`renders/<id>.request.txt`, named in the render's `requestFile`), so a later change to the brief does not alter it. Each command-line run keeps its own data folder in `<run>/data/` (database and full-size PNG files), which git ignores.
- **`node evals/compare.ts <run A> <run B>`** (folders, or run names under either results folder): a page in a new temporary folder with one pair per view and repeat number (run A's render n against run B's render n; a repeat only one run has is left out), sides shuffled per pair, run names absent from the visible page and its image paths (they are in the page's script, which the owner accepted); click the preferred render in each pair, and after the last choice the runs are named and a result line gives, per view, how many pairs each run won, then the totals.
- `registerRenderJobs` takes an optional image model client, which is how the tests stub it.
- View ids are lower-case letters, digits and dashes, in the lists and in a `run.json` read by the comparison: an id names files, so one like `../x` is refused rather than written outside the page folder.
- Whose images a view shows is decided by where its fixture is: the committed list may not name a fixture that exists only in the owner's local folder (its run would land in the committed `evals/results/`), and a fixture name found both in `evals/fixtures` and in the local folder is refused, by the benchmark and by `seed.ts`.
- The owner's folder (`evals/local`, or `RENDERISM_EVALS_LOCAL`) is refused for a run, dry runs included, when any file in it is tracked by git (checked first: an ignored folder with tracked files is still in git), when it sits in a git working tree that does not ignore it, or, for a folder inside this repository, when git cannot answer (not installed, or failing for any reason other than "not a git repository"). A folder outside any working tree is accepted.
- 54 unit tests (`evals/test`), all with the image model and the agent stubbed.

Checked, free: `node evals/run.ts --dry --views sample-street-side,sample-from-above` writes both requests and makes no call; with a placeholder key the cost question appears ("Spend about $0.10, at most $0.20 if every render has to be made twice? [y/N]" since #22; $0.06 and no maximum when this was checked) and "n" ends the run with nothing written. Two runs with a stand-in image model, in temporary folders, opened in headless Chrome: contact sheet with source and renders side by side; comparison page of two runs made with `--repeat 2`: four pairs, all eight images loaded, names hidden until the fourth choice, then named, and the result line's counts per view correct for the sides shown.

Not done here: no paid run. By the owner's decision the stubbed tests stand for the criteria that would need one; the two real runs (render mode on two of the owner's views, about $0.10, and one agent run, about $1.20) are deferred to #68. The Modern House views come with #38.

Known limits:
- The agent-mode estimate is a round figure ($1.20 per two views), not a measurement.
- Renders made before this change have no stored request; for those, agent mode records none.

## Readable names on a single download (#87, 2026-12-15)

What exists:
- **Route**: `GET /api/projects/[id]/renders?render=<relPath>[&size=working|4k]` serves one render as a download (`Content-Disposition: attachment`, the ASCII name in `filename`, the full one in `filename*`, no caching since the name follows the view's). The name is the zip's without its place in the list: `<view name as file words>-v<version>.png`, `...-v<version>-4k<4K file's extension>` (`downloadName` in `packages/render/src/file-names.ts`, now also used by the zip; `singleDownload` in `packages/render/src/single-download.ts` finds the file, the view's current name and the render's place among its view's versions). A render whose view is gone is named after its original's file. A GET makes and charges nothing: in 4K before the 4K version is made it is a 409 with a sentence. A render that is not one of the project's (unknown path, another project's, an input) is a 404; a missing `render` or another `size` a 400.
- **One view**: "Download", "Download 4K" (once made, and right after it is made) and the rail's Download link to that route, so the browser saves `street-side-v2.png` and `street-side-v2-4k.png`. A renamed view downloads under its new name.

Measured: 15 unit tests (`apps/web/test/single-download.test.ts`) and the browser tests `e2e/single-download.spec.ts` (2), free, image model stubbed.

Known limits:
- Deliver's rows are unchanged: they still save the working-size JPEG under the names of `downloadNames` (with a number for a name two rows share), not through this route.

## Tool rail from the keyboard (#72, 2026-12-15)

What exists:
- **Tooltip** (`Tooltip` in `apps/web/components/ui.tsx`): a tool's name and key, and for a tool that cannot work yet the reason, to the right of the tool. It shows at once on keyboard focus and after 300 ms under the pointer (at once when going from one tool to the next); it goes when either moves away, when the tool is pressed, or on Escape. One shows at a time. It replaces the `title` of the rail's buttons; a screen reader gets the name, key and reason from the button itself.
- **Toolbar keys** (`toolbarMove` in `apps/web/lib/toolbar.ts`): the rail keeps its toolbar role and is one tab stop, at the tool that last had the focus (the first tool when the phase does not have that one). Up and Down move between the tools and go round at the ends, Home and End go to the ends. While the focus is in the rail, Up and Down do not change the view in One view; Left and Right still step through the versions.

Measured in the running app at 1024 x 700, in all four phases, with keyboard and pointer: the widest tooltip ends at 277 px, layout shift 0, no box of the page moved.

Known limits:
- The rail is 12 px from the views panel, so a tooltip lies over part of the panel (or of the canvas, when the panel is closed) while it shows. Clicks go through it.
- The other icon buttons of the app still use the browser's `title`.

## Plain words in the chat (#71, 2026-12-15)

What exists:
- **The assistant's name**: every text and accessible name of the chat says "the assistant", also in what the app writes into the transcript (a tool call's line, the line of a new conversation) and in the refusals while it is working. No text says "render brief"; the line for saving it is "Describing the building and the look".
- **A failed tool call says why in a plain sentence** (`toolFailureReason` in `apps/web/lib/phases.ts`): the one stored with the failure since #74, or for a row without one what `failureReason` gives for its error. The technical error is never shown, also not when the row is opened; it stays stored in the row's `output`. The script of a scene step can still be opened. `failureReason` now also knows a failed scene script, a Blender that stopped, a step refused for the budget, names or an order of views that could not be saved and a picture that is not a view. Any other error of a tool call that reads like a sentence is taken as written for the assistant: the row says that the step did not work and to ask the assistant.

Measured: 24 unit tests (`plain-chat.test.ts` and `plain-chat-causes.test.ts` in `apps/web`, `plain-chat.test.ts` in `packages/agent`) and one browser test (`e2e/plain-chat.spec.ts`), free.

Known limits:
- Lines stored in existing projects before this change keep their old words.
- A step refused because the turn is about one view only has no sentence of its own: its row says that it stopped without giving a reason.
- The project form (description and style notes) still says "the agent".

## The app stays fast with many renders (#55, 2026-12-15)

What exists:
- **A budget and its check**: `corepack pnpm --filter @renderism/web test:perf` (`apps/web/perf`) measures nine items on the production build and fails when one is over. Free, run by hand. The figures, how each is measured and what each change moved are in `docs/ui-performance.md`.
- **A heavy project**: `RENDERISM_DATA_DIR=<a folder> node evals/seed-heavy.ts` makes 20 views with 6 versions each, ten 4K files, 300 messages and 200 tool events, without calling anything.
- **Live state by piece** (`useLive` in `apps/web/lib/live.ts`): a part of the screen names the piece of the project's state it shows and is drawn again only when that piece changes. The reducer keeps every list and record whose content did not change.
- **One view opens at once**: with the tile's small file, then the browser copy, and the 4K file only when zoomed in (`viewerFiles`). Its code is fetched while the page rests in Render.
- **Chat**: pictures load as thumbnails when scrolled to; messages out of sight are not laid out.
- **The chat keeps its end while an answer is written** (#124, `apps/web/lib/follow-end.ts`). It moves along with the answer until the reader scrolls up, by however little, and again once they come back to within 60 px of the end. The browser reports a scroll a frame late; text that arrived in between was taken for the reader having scrolled up, and the chat stopped following. It now compares with the end of the last layout. A reader further up keeps their place when the answer is complete, although the chat is much shorter for a moment then. It also keeps its end when the message box under it grows.

Measured: every item is within the budget. The first image in the viewer went from 399 to 66 ms; a turn's chat events and a render's progress draw nothing again outside their own part (875 and 616 components before); the page loads 0.37 MB of images on opening instead of 32.5.

Known limits:
- On a Mac very busy with other work (load average above 100) most openings of the gallery took more than its budget of 2 seconds.
- The check covers Render with the assistant open. Model, Look and Deliver are not measured.

## Real image prices (#46, 2026-12-15)

What exists:
- **The cost of an image call comes from its token counts** (`imageUsageCost` in `packages/core/src/image-cost.ts`): input, thinking and text, and the output image, each at its list price. The prices are in one table, `IMAGE_PRICES` in `packages/core/src/image-prices.ts`, with the address and the date they were read ($1.50, $7.50 and $30.00 per million tokens). A model without a price is refused.
- **The ledger** holds that cost with the counts, for renders and 4K versions. Without readable counts it holds the estimate, marked `estimated`. An answer without a picture is recorded too when any of its counts shows billed tokens, at the estimate when the counts cannot be priced; the job still fails with its message.
- **Earlier rows** with stored counts are corrected once, by a migration, when the app first opens the database; the figure they held stays in the row as `earlierUsd`. Restart a running app to apply it. Projects show a higher spend afterwards, and one near its budget can turn out to be over it.
- **The estimate before a render** (`renderEstimateUsd` in `packages/core/src/estimates.ts`) covers the source view, the text, the thinking and the picture ($0.050), and $0.0017 more for each reference image. The budget check uses it with the images of that render. The page and the assistant's instructions say "about $0.05".

Measured: unit tests, free, image model stubbed. A stored render of 2026-12-13 (6,256 input, 1,218 thinking, 1,120 output image tokens) costs $0.0521 instead of the $0.03 recorded.

Known limits:
- Not yet compared with a Google bill: the owner does that for one day with at least 20 images. The figures are list prices, without tax or credits.
- The price stated and checked for a 4K version is still $0.11; from the list prices a call costs about $0.115, which is what the ledger records.
- The benchmark's cost question, and the cost per render in its results, use the estimate without reference images; the image cost of an agent run comes from the ledger.

## Automatic retry when the camera moved (#22, 2026-12-15)

What exists:
- **A check for a moved camera** (`checkCamera` in `packages/verification/src/camera.ts`): the outlines of a render are laid over those of its source at many sizes and places, and the best fit gives the scale and the shift. The camera counts as moved when the scale is off by more than 5 % or the picture sits more than 5 % of the frame's width away, and that fit is clearly better than the unmoved one. Where nothing can be lined up there is no verdict. The answer is stored on every render (`meta.camera`).
- **One retry**: a render whose camera moved is made once more with the same images and the same text plus a paragraph that names the fault. Both attempts are kept and charged, each to the same view and the same request (#113); the first is marked `meta.rejected`. The retry is checked against the project's budget; when it does not fit, or the user pressed Stop meanwhile, no second call is made and the first attempt stands, not rejected. Stop does not break off a call in flight (it may be billed): it is charged and its picture kept. A render still waiting its turn is not started. If the retry fails, the job fails and the first attempt stays, rejected.
- **What the assistant is told**: that the camera moved twice, by how much each time, and how to ask differently; after a good retry, that the first attempt was rejected. The project state never offers a rejected attempt as the latest render.
- **In the app**: a rejected attempt is never the chosen version, is not counted as a render (the spending overview does count its image, which was paid for; #113) and is not in Deliver or the zip, unless the user chooses it. Versions keep their numbers. One view lists rejected attempts after "Show 1 rejected attempt", and a note says by how much the framing changed and that it can be used all the same; no new 4K file is offered of one until the user has chosen it. A view with nothing but rejected attempts says so on its tile, in the views panel and in Deliver, and One view shows a note beside the original that leads to them. One rule decides this everywhere: `chosenRender` and `isRejected` in `packages/core/src/chosen-render.ts`.
- **Benchmark**: a render that was made twice is recorded at twice the price, and the cost question names the most a run can cost, every render made twice, next to the estimate.

Measured, free, on copies of the sample building's two views and of the garden side in `docs/design/redesign/assets`: plain copies 4 % larger or 3 % of the width away pass; copies 7 % larger or away, 15 % smaller, and 10 to 25 % larger are detected, with the scale and the shift within 1 %. Under invented texture that halved the agreement, one of 30 moved copies was missed and none of 12 unmoved ones was reported. The check takes about 0.13 s of processor time (0.5 s for a view three times as high as it is wide).

Checked, not tuned, on the one real project named in the issue (10 existing renders of three views, read only): side view 3 of 3 detected (scale 1.21 to 1.22), iso view 4 of 4 (1.13 to 1.19), front view 1 of 3 (1.35; the other two pass at 1.015). Two of its three chosen renders are detected (1.22 and 1.19).

Known limits:
- The tolerances come from drawn copies and were checked on one real project only; the owner's examples of several designs (#21) are still to come.
- Only size and shift are found. A camera that turned or went to another height is not, nor is a change where the outlines have little in common with the source.
- Whether the worded retry helps with the real image model is not known: that needs paid renders.
- "Version 2 of 2" counts rejected attempts, so it can name more versions than the strip shows.

## The assistant's cost is checked after every turn (#7, 2026-12-15)

What exists:
- **The comparison** (`packages/agent/src/cost-check.ts`): when a turn ends, the cost recorded from its tokens is compared with the increase of the SDK's running total since the previous turn of the same conversation. A gap above both 2 % and $0.01 appends a line with a warning and both figures to the project's `logs/agent-tools.jsonl`. The recorded cost is never changed by it.
- **The ledger row of a turn** now also holds the SDK's increase (`sdkTurnUsd`, when it is known) and the conversation it belongs to (`conversationId`). A turn that was stopped before it cost anything leaves a row of $0, so that the turn after it is not measured from an older total.
- **A live check**: `packages/agent/scripts/check-cost.ts` runs three short real turns in a throwaway data folder and prints both figures for each. It stops a turn at $0.28 spent in all and limits the length of a reply, to stay under $0.50.

Measured: 20 unit tests (`packages/agent/test/cost-check.test.ts`), free. From the ledger of real use, at no cost: in one resumed conversation the SDK's total rose by $1.0511, $0.8124 and $0.6064 over three turns, and the recorded costs are the same to the hundredth of a cent. The three real turns of `check-cost.ts` (2026-12-15, $0.0932 in all) agree as well:

| Turn | Recorded | SDK's increase | Gap | Recorded / SDK | Words in the reply |
|---|---|---|---|---|---|
| 1, first turn | $0.0510 | $0.0510 | 0.00 % | 1.0000 | 1 |
| 2, resumed | $0.0065 | $0.0065 | 0.00 % | 1.0000 | 63 |
| 3, resumed, tool and long reply | $0.0357 | $0.0357 | 0.00 % | 1.0000 | 778 |

Known limits:
- The increase is not known, and nothing is compared, for a turn that was stopped, reached its cap or failed without a total, for the turn after it, and for the first turn after this change in a conversation that is older than it.
- On the first turn of a conversation the recorded cost is the larger of our count and the SDK's total, so an undercount on that turn is corrected and gives no warning.

## Spending overview (#113, 2026-12-15)

What exists:
- **One source.** What was spent, in total, by service, by request, by view and for 4K versions, comes from the rows of the cost ledger through `spendingOverview`, `turnSpending`, `costSummary` and `totalSpentUsd` in `packages/core` (`spending.ts`, `turn-spending.ts`, `cost.ts`). Migration 9 adds two columns to `cost_ledger`: the request a charge belongs to (`turn_id`, the id of the user's message) and the view's image (`view`). Restart a running app to apply it. Charges from before have neither and are listed as "Not part of a request" and "Not tied to one view".
- **The overview** (`apps/web/components/spending-overview.tsx`) opens from the amount in the top bar: total, budget and what is left; assistant, images and 4K versions; each request with what was asked, when and what it cost; each view. It says which part is worked out from usage at list prices and which is only an estimate, and that it is not an invoice. The project list shows what all projects together have spent.
- **Live.** A turn has one ledger row, made when its conversation starts and updated with every usage report, so a turn that is stopped, reaches its cap, fails or is cut off by a restart keeps its cost so far, once. A turn that is started again because its conversation was lost is still one turn: one row with the cost of both attempts, and one limit for both. The budget check counts it. While the assistant works the top bar says "so far".
- **The line under a reply** gives the total, the assistant and the images from the ledger, also after a failed turn; a turn has one such line however it ends. An image that arrives after "Stop" is added to it.
- **The price before a run** (`estimateRequest`, `estimateFrom`): the median of the finished requests of all projects that rendered as many views (not those that were stopped or failed), once there are five, with the range the middle half of them lies in; until then $0.60 per view, with a range from half to twice that. "Create renders" and the note of "Needs changes" state the range and call it an estimate.
- **The assistant** is told not to state what a turn cost and gets the app's estimate with the project's facts.

Measured: unit tests and one browser spec, free, the image model and the agent stubbed. No paid run was made.

Known limits:
- The range of the fixed estimate (half to twice) is a choice, not a measurement; it is used until five requests about as many views have finished.
- Requests are called similar by their number of views only: a small correction of one view and the first render of one view are in the same group.
- Images are counted as they were charged: a rejected attempt (#22) counts as an image of its view and its request, and so does a billed answer without a picture. So the overview and the line under a reply can name more images than the view has renders to use.
- A turn cut off by a restart keeps its cost in the overview, but has no closing line in the chat.
- That the assistant follows the instruction not to state costs has not been checked on a real turn.

## Every render is checked against its source (#112, 2026-12-16)

What exists:
- **The areas** (`packages/verification/src/check-areas.ts`): the app divides a view into four to six overlapping areas, whatever its shape, and cuts each out of the source and out of the render, 1024 px on the long side. The scale and shift that #22 measured say where the render has the same content, so a reframed render is lined up first. What the render does not reach is filled with cyan, which the checker is told.
- **The checker** (`packages/agent/src/check-request.ts`, `check-render.ts`, `ask-model.ts`): one call of the assistant's model that gets the pairs, ten kinds of difference worded for any design, the brief's scene and look, the framing as measured, and the user's messages and approval notes word for word. It does not get the assistant's replies, view notes or view map. It returns differences with their area, kind, what both show, how sure it is and how much it matters; they are stored on the render (`meta.check`). `askModel` knows nothing about checks, so #17 can use it. The confirmed list of drawn changes (#114) reaches it through `Allowed` in `check-request.ts`.
- **The tool `check_render`**, for the assistant. A render is checked once; asking again returns the stored findings at no cost. A render whose camera moved is refused until it has been made again; the second attempt of #22 is checked.
- **Choosing a render**: `set_final_render` refuses a render that was not checked, and one with an important finding that has no note. The notes are kept on the render beside its caveats (`meta.notes`, one for each finding); the app, "Download all" and the benchmark show both, each note as an item of its own (`renderNotes` in core). In One view the panel beside the render has a limited height and scrolls, so many notes do not shrink the render. The user's own "Use this version" is not bound by this.
- **Cost**: a check has its own ledger row (kind `check`, with its view and its request), is refused when it does not fit the budget, and counts towards the $3 cap of a turn: once the cap is reached no further paid step of the same reply starts, and the turn is paused. In a turn about one view ("Needs changes") a check of another view's render is refused, like a render of it. In the spending overview it is the assistant's work and is part of its view's total. An answer that cannot be used is charged all the same.
- **Test cases by script** (`evals/check-cases.ts`): takes views of at least three designs, changes one thing in each copy (remove, add, move, recolour, another number), checks them and scores the findings, the design that was kept back apart. It states the cost and asks first. The designs go into `evals/local/check-cases.json`; the form is at the top of the script.

Measured, free: unit tests with the model replaced. A marked point falls within 2 % of the frame's width in both crops for renders 15 % larger and 15 % smaller, shifted. Cutting the six pairs of a 1480 px view takes about half a second. Their twelve pictures are about 12,400 tokens, $0.05.

Known limits:
- **No real check has been made.** How many differences the checker finds, how often it is wrong, what it costs (estimated at $0.15; the part for its answer is a guess) and how long it takes are not known. This needs the paid run of `evals/check-cases.ts`, with three designs of which one is an interior, and fresh runs that the owner looks at.
- The effort of the call is the model's default, medium, until that run says otherwise.
- A finding is placed by its area, about a third of the frame wide, not by a box around the thing.
- The areas are lined up by one scale and one shift. Above about 1.5 times the size #22 can measure the scale wrongly, and a camera that turned is not lined up at all.
- The fixed estimate per view ($0.60) was not raised for the check; it has never been measured, and is replaced by real requests once there are five.
- "Stop" and the turn's cap start no new check, but one that was already sent is finished, charged to its turn and stored; asked for again meanwhile, also in a later turn, the same check is shared. A check without an answer after 4 minutes 45 seconds is given up and charged at its estimate, marked as estimated, because the service may have billed it. A restart of the app in the middle of a check still loses its answer and its ledger row.

## Drawing on a view (#114, 2026-12-16)

What exists:
- **Marks** (`packages/core/src/marks.ts`, `drawn-changes.ts`): a line, loop, box or point on a view, with a kind (add, remove, change) and a note. Positions are shares of the picture, so they hold at any size. At most 40 marks a view, 100 places a mark, 500 characters a note. The uploaded file is never touched. Migration 10 adds the tables `marks` and `requested_changes`; restart a running app to apply it.
- **Drawing** (`apps/web/components/draw-canvas.tsx`): "Draw on" at a view in Model. The tool rail then holds Select, Line, Loop, Box, Point and Undo, with keys; marks can be moved, edited, deleted and undone, and are saved by themselves. `drawing-surface.tsx` knows only a picture and its marks, so corrections on a render (#42) can use it.
- **Two pages on one view**: every save gives the stored marks a higher number (`marksRevision`), which the save's answer, the event and the project's state carry. By it a page tells its own saves from news (`apps/web/lib/stored-marks.ts`) and shows what the server holds, so its next edit builds on that.
- **The list before any render**: the assistant turns the marks into one list (tool `set_requested_changes`) and asks the user, with the estimate, in the approval card. No render of the project starts until the list as it is now has been confirmed. The assistant is told to ask where a change is when it cannot tell that in another view, and to ask for a new export when a mark redesigns the building.
- **The request to the image model** (`packages/render/src/requested-changes.ts`): the clean view stays the first image. The text names each change with its kind and position and says that only those may differ. A marked copy of the view follows as a guide: magenta lines, a cross for a point, a letter beside each. A project without marks sends the request it sent before. The check against the source (#112) is given the confirmed list.
- **After a change**: the app names the views whose render was made without it and offers to render only those again, with the estimate.

Measured:
- Paid, before the implementation: one house, 8 renders, $0.41. With the text alone the points were misplaced in 4 of 4 renders. With the guide 2 of 4 were exact, one slightly off and one off. No drawn line showed in any render. That is why the guide is sent.
- Free: unit tests and one browser spec, the image model and the assistant stubbed. Mouse, pen and touch were tried with simulated input in Chromium, not on a tablet.

Known limits:
- **Placement is not exact**: 2 of 4 with the guide, on one house. The criterion of 8 in 9 cases on three designs, and the structure scores outside the marks, need the paid run and have not been checked. Nor has a real assistant been seen to follow its new instructions.
- The picture cannot be zoomed while it is drawn on.
- **Two pages that change one view at the same moment are not merged.** The marks of a view are stored as one list. A page with an edit that is not stored yet, or whose save failed, keeps its own marks; when they are stored (by themselves, or with "Try again") they replace what the other page stored meanwhile, and the other page then shows the result. When a page takes over another page's marks, its undo history starts again.
- Confirmation goes by content: undoing a change back to exactly what was confirmed makes the list confirmed again. If the assistant only rewords an entry, the views it concerns count as to be rendered again.
- The budget check before a render does not count the guide image, which costs less than a cent.

## The sun of a project of images (#115, 2026-12-16)

The assistant reads the sun from the uploaded views, stores it and explains it; the user can choose its light, not move it. The first version let the user move the sun, until paid tests showed that the image model does not follow (below).

What exists:
- **One sun per project, as data** (`packages/core/src/sun.ts`, `sun-schema.ts`, `project-sun.ts`): direction, height, light (clear, soft or overcast), `why` (what in the views shows it, in a sentence or two, at most 300 characters) and who chose the light. It stands against the sides of the building, which the assistant saves with `set_brief` beside the view map: where each side faces, and for every view where its camera looks and which sides it shows. Compass names appear only when the user has said where north is. Migration 11 holds both, in the columns `sides` and `sun`; restart a running app to apply it. The structured capture brief (#11) is to use this sun, not a second one.
- **Reading it** is an instruction to the assistant: the shadows drawn in the views and the light and dark faces, compared between the views; only then the references and the look. A sun without an explanation is refused. Asked to move the sun, the assistant says that it cannot, and why. This is not enforced: the assistant can correct what it read, so it could save another direction.
- **The light** is stored at once when the user chooses it (`PUT /api/projects/[id]/sun`, which takes the light and nothing else), costs nothing and renders nothing. From then on it is the user's: the assistant can correct direction, height and explanation, not the light. While the assistant works it cannot be changed, so one run never has two lights.
- **Angles are stored to a tenth of a degree**, as the assistant is shown them, so saving the same sun again leaves it the same sun.
- **The angles keep their zero**: when the assistant writes the sides anew from another zero, they are turned to the one there was, so neither the sun nor the suns of earlier renders move. The camera of a view that is left out stays while the view and every side it shows are there. Sides that have nothing in common with the old ones are refused while there is a sun; without one they are stored, and north is unknown again.
- **The card** (`apps/web/components/sun-control.tsx`, `sun-dial.tsx`), in Render above all views, and below them where the canvas is narrower than 512 px: a drawing of the building from above with the sun, the sun in words, why direction and height are fixed, the explanation, the light, the views whose chosen render has another sun or light, and the note, always in sight. A button renders one view or all included ones and states the estimate. That run renders, checks and chooses versions of the chosen views only. Where the scene or the look of the brief is still empty, the assistant writes it first, and nothing is rendered while there is no scene.
- **Projects whose sides or sun are not known**: the card says so and offers to have the assistant find both, at a stated price. That turn saves the sides, the view map and the sun, and the app refuses every other tool that changes or starts something.
- **The request** (`THE SUN`, `packages/render/src/sun.ts`) is written from the stored sun when the render is made. It says what the sun does in that view, that it goes before the look, and that the shadows drawn in the view are not kept. `RULES` is unchanged, and a project without a sun sends the request it sent before. The check (#112) is told the sun the render was made with.
- **No photograph in another light goes into a request**: a source, a reference crop, a style reference or a correction (`fix`) that is a render made with another sun or light, or with none on record, is refused before a job or a charge, also by its browser copy or 4K version, or by another spelling of its path (files are compared by the name the disk has for them). The assistant is told to render one view without such crops first and to take the crops for the others from that render; for a source, it is told the view's own file. Crops cut from uploaded images are still accepted, as their request says that their light is not to be taken. Uploaded style references are accepted as well, for everything but the light.
- **Versions** record their sun, and One view says it, with a mark when the sun or its light has changed since. The line and the decision buttons keep their place for every version, so the picture stays where it is when stepping between versions.

Measured, paid, on one exterior view with one image model (2026-12-16; $0.68 for 10 image calls on the direction, $0.14 for 3 renders on the light; the details are in the comments of #115):
- **The direction it is told is not followed.** Sun from the left and from the right gave nearly the same picture, with the light of the uploaded view. Taking the old light out of the look, leaving out style references and crops, spelling out every shadow, relighting a finished render, and removing the shadow drawn in the view did not change that.
- **"Overcast" is followed** when no photograph is sent along: a grey sky and faint, soft shadows. With crops of the sunny render the old sunlight came back, and the house was framed larger than in the source. "Soft" was not tried.

Free: unit tests and one browser spec, with the image model and the assistant stubbed; the card was looked at at 1440, 1280 and 900 px.

Known limits:
- **No real assistant has read a sun yet.** Whether what it stores fits the shadows in the views, and whether its explanation is right, needs the paid turn of "Find the sides and the sun". A camera saved the wrong way round puts the light on the wrong side of the picture in the request, and the user can correct it only through the assistant.
- After a change of light the first view is rendered from its upload without crops, so its materials rest on the written brief alone and can differ from the earlier versions.
- A correction of the direction or the height, however small, makes every earlier render count as made in another light.
- Shadows are the image model's guess and can differ between views. Exact ones, and a sun that can be moved, need a model file (#116).
- The words know eight directions, so two suns less than about 20 degrees apart can have the same name while the app counts them as different.
- Inside, the sun comes only through windows the view shows. A room lit by a window behind the camera is said to have no direct sun.
- `RULES` asks for "soft shadows" in every render, which pulls against a clear sun. Changing it needs a benchmark run.
- What finding the sides and the sun costs was never measured. The button states a ceiling, and the server pauses the turn at the same figure (`findSidesLimit`): the upper end of the estimate for rendering the views, at most the turn's cap and what is left of the budget. Spending is known only when a reply of the assistant ends, so the last reply can go a little over it.
- The card is about 235 to 315 px tall with up to four sides and an explanation of usual length; at 1280 px with both panels open and eight long-named sides it is about 410 px.

## Materials from the SketchUp file (#30, 2026-12-16)

Adding a SketchUp file to a project now reads what its surfaces are made of, without SketchUp, Blender or the geometry. The app shows the list since #31 (below); nothing is rendered from it yet (#34).

What exists:
- **`packages/skp`**: `extractSkp(file, folder)` gives the format version, the model's thumbnail, the materials (name as SketchUp shows it, colour, opacity, texture image with the real size of one repeat in metres, the physically based values the file switches on) and the tag colours, which the file keeps among its materials. `container.ts` reads the header and the zip, `material-xml.ts` one material, `extract.ts` puts them together, `jobs.ts` is the job.
- **The job `skp.materials`** starts when a `.skp` is uploaded, or added by `node evals/seed.ts`, and runs in a lane of its own, so it waits for no render or scene job. It writes to `materials/<reading>/` in the project folder (`materials.json`, `thumbnail.png`, `textures/`) and registers the list as an artifact of the kind `materials`, with the model file in `meta.source`. The upload's answer does not wait for it.
- **Files that cannot be read** stay in the project, and the job says why in plain words: not a SketchUp file, damaged or incomplete, saved in the format before SketchUp 2021, contents with names that lead out of the folder, or over the limits. What a failed reading had written is removed.
- **Deleting a project while its jobs run or wait** (any job, not only this one): running jobs are told to stop, waiting ones never start, and what a job still writes or registers afterwards does not stay. Before, the job's end failed on its missing row and no later job of the same kind ran until the app was restarted.
- **The cover of a project** in the list of projects is its newest picture that was not rejected (`apps/web/lib/cover.ts`), so a material list never takes its place.
- **Limits**, checked from the archive's own list before anything is unpacked: 50,000 entries and 4 GB unpacked together; 16 MB for one material's description. An entry that unpacks to more or less than it claims, or does not match its checksum, is refused as damaged. Textures get new, numbered names; a texture path in the file is only looked up in the archive, never on the disk.
- **Dependency**: `yauzl` 3.4.0 (MIT; brings `pend` 1.2.0), pinned and read before it was added. It reads the zip; inflating and checksums are Node's own. The reader chosen in #29 is not used here: it also parses the geometry (600 MB of memory), which #32 needs and this does not.

Measured on the fixture (4.9 MB): version 26.2.0, 27 materials, 4 tag colours, 16 materials with a texture (15 image files, two carpets share one). In the running app, without Blender and with the machine busy with other work, the list was there 1.1 and 1.8 s after the file was saved. In a run of 400 copies of the fixture with random bytes changed, each was read or refused with a reason; none crashed or hung.

Known limits:
- Only one file was available, of SketchUp 2026. Files of 2021 to 2025, and the physically based values, are covered by small files made for the tests, not by real ones.
- The images of physically based materials (roughness, normals and so on) are not extracted, only their values. A texture that SketchUp tints (3 materials of the fixture) is extracted as it is in the file, untinted.
- A name such as "[Metal]2" is given as "Metal2"; that SketchUp shows it so was not checked in SketchUp.
- Removing the model file leaves its material list in the project. Whoever reads the lists must match `meta.source` with the files that are there.
- A reading that fails, or that a restart breaks off, is not tried again: the file has to be added again. SketchUp files added before this change have no list.
- The assistant does not know of the list and still says that model files cannot be opened.

## Corrections restart from the source (#28, 2026-12-16)

What exists:
- **Every render records the length of its chain of corrections** (`corrections` in its record): 0 for a first attempt, one more than the attempt it corrects for a correction. Both attempts of a render whose camera moved have the same length. Renders from before this are counted by what they corrected. A render that was made from another render as its source brings that render's corrections along; only a render from the view itself starts at 0.
- **At most two corrections in a chain** (`packages/render/src/correction-chain.ts`). A third is refused before a job or a charge, also by the render's browser copy, its 4K version or another spelling of its path. The message tells the assistant to render from the source again, with every correction so far in the view notes and crops of what was right in the best attempt.
- **The assistant's instructions** ask it to collect the errors and correct them together, to start again from the source at the limit, and to do that once for the same errors before it keeps the best attempt and says what is off. This also holds when the user marks a view as needing changes.

Measured on one paid run of two views (2026-12-16, on the branch of #24; one house, $1.98 for the whole turn): the chosen renders had chains of 1 and 2. After the second correction of one view the assistant rendered it from its source again, as told; that render kept the same light and was not chosen. One run on one house.

Known limits:
- The limit of two comes from guidance for the image model, not from a measurement of ours.
- A view can now cost up to six renders (an attempt with two corrections, twice), not counting cross-view rounds and repeats after a moved camera, before the assistant gives up. Starting again only once is an instruction, not enforced.
- The request calls every crop one "taken from other cameras", which is not so for a crop from the best attempt at the same view. The sentence was left as it is, since the effect of another one was not measured.

## Colour of shared elements measured across views (#24, 2026-12-16)

What exists, as amended by the owner after the paid run:
- **The comparison** (`compareElement` in `packages/verification/src/consistency.ts`): for one element, the median colour of its part of each render, without the brightest and the darkest fifth. Hue and saturation are compared apart from lightness, in OKLab, where less light leaves them the same.
- **Only another hue or saturation is a mismatch.** When brightness differs as well, the assistant is asked to compare again with both parts in the same light before it corrects anything, because skylight makes shade bluer. Where no parts are in the same light, it judges by looking, leaves what shade explains as it is, and tells the user of a doubt that remains.
- **A difference in light is a hint to look at**, never a mismatch, and no view is rendered again because of it alone: an overhang or a balcony puts sun and shade on one side of a building. The assistant looks whether it is a cast shadow, a whole side lit the wrong way, or, where it is far beyond sun and shade, another material. It tells the user only what it has confirmed by looking and notes it on the render.
- **Which render the hint names**: of one side of the building, the one the sun does not explain. On a side in the sun the lightest render is right; on one in shade the darkest, unless that is far too dark for most others. Without a known sun, or under an overcast sky, none is named. The limit between the same and different light is about three quarters of the light, between the sample building's front seen a little lighter from above and its shaded facade.
- **Only renders made in the same light are compared** (the same sun and sky on record, or none on record, which are judged by the project's sun). The answer says when renders were made in different light, and the assistant tells the user instead of rendering again.
- **The list of shared elements** is stored with the project (`shared` of `set_brief`, migration 12; restart a running app to apply it), beside the view map as text. `<project_state>` gives it.
- **The assistant's tool** `compare_elements` (`packages/agent/src/compare-elements.ts`), free: takes the elements by their names in that list, an element of several materials once for each `part`, and returns one line for each, without measured numbers. It names the shared elements that were not compared yet, over calls and turns. A view is judged by its chosen render or a newer one that has been compared, whichever was compared or chosen last; when another render comes to stand for it, its comparisons are asked for again. Views that were deleted or left out of the shot list do not count. A project without a list works as before, and the answer asks for the list. The tool log keeps the input whole.

Measured:
- Free: the sample building's front wall, recoloured and darkened in the tests. The reasons for each tolerance are in the code. Comparing one element in two renders with a grainy wall took about a quarter of a second on a busy machine.
- **Paid, before the amendment: one house, two views, $1.98** (2026-12-16). The check called 6 of 7 elements mismatches although the two renders look consistent. Mostly the boxes sat in different light or took in a neighbour: timber in the sun in one render and in the shadow of the roof overhang in the other; a white fascia whose box also held the dark roof edge; the deck in the sun against shade. The assistant paid for one correction and one new render, which changed next to nothing, told the user that the front was "softly, evenly lit" although it has clear sun and sharp shadows, and left 3 of the 10 shared elements out.
- **Paid, as amended: the same two views, $1.48** (2026-12-16). The assistant saved a list of 9 shared elements and compared all 9 in one call, one of them in two parts. Nine of the ten comparisons matched in colour; three of them were also reported as one side in the sun in one render and in shade in the other. It looked, rendered nothing again for it, and noted on the render and in its reply that the long side looks lit in one view and shaded in the other, which the renders bear out. The tenth, the glass balustrade, was called another colour because other things show through it in each view; the assistant saw that and corrected nothing. The list is the assistant's own: the sky and the cast shadow were not on it. One run on one house.

Known limits:
- Glass shows what is behind it, so comparing it gives a needless mismatch.
- The tolerances come from drawings. The owner's calibration examples (`evals/local/calibration/`) do not exist. A wall in blue skylight, or one so bright that its colour is burnt out, may be taken for another colour; in photographs a difference in exposure can give a needless hint.
- **A real colour fault between renders made in different light goes unseen** until they are made in the same light.
- The check is an instruction, not enforced: a render can be chosen without it. That light alone leads to no new render is an instruction too.
- The parts come from the assistant. A part that also shows a window or a neighbouring surface gives a wrong answer, and an element counts as compared when one part of it was. The list is the assistant's as well: what it does not list is not missed, and a change the user makes to the view map in the app does not change the list.
- An element compared between two views counts as compared, also when a third view shows it.
- A side that is in the wrong light in all renders is not noticed.
- Pattern, joints and the number of parts are not compared (#35).

## Reliable browser tests (#131, first group, 2026-12-16)

Only tests changed; no file of the app did.

- **A click that starts a turn of the assistant goes through `startTurn`** (`apps/web/e2e/support/harness.ts`). It waits until the server has accepted the turn. Asked right after the click, the project's state could still speak of the turn before, and the sun tests failed with "The scripted agent finished with 2 of 4 renders".
- **The tests' own requests each get a connection of their own.** The test server closes a connection that was idle for about 5 s, also when it was itself busy that long, and a request already sent was lost (`read ECONNRESET`). This was reproduced outside the app, not caught in it. A read is tried three times at most, only for a lost connection; a request that changes something is never repeated.
- **The test of `evals/seed-heavy.ts`** makes its project once, with 300 s instead of 100 s. The read-only tests of `single-download.test.ts` share a project, and each test has 120 s.

Measured: `sun.spec.ts` 10 runs out of 10, and the whole browser suite three times in a row, 122 of 122 each time (7 to 12 minutes, load average 30 to 240).

Known limits: why `single-download.test.ts` once ran out of time was not found. A page that froze once for two minutes in `chat-transcript.spec.ts` is not explained; it did not come back.

## Geometry and saved scenes in the 3D scene (#32, 2026-12-16)

Adding a SketchUp file to a project now also brings its model into the project's Blender scene, by the route of `docs/skp-reader.md`. The panel and the assistant tell what was found since #31 (below); drawing views is #33.

What exists:
- **Reading** (`packages/skp/src/model`): `readSkpModel(file, folder)` starts a Node process of its own that reads the file with OpenSKP and leaves the model in a folder for Blender (`format.ts` describes it). The process gets no keys, 5 minutes and 4 GB for its objects; the file may unpack to 2 GB and have 100,000 placements. Every checksum in the file is compared first: OpenSKP does not do so, and read some damaged copies in part without saying it.
- **The job `blender.import`** ("Importing the 3D model") started when a `.skp` was uploaded; since #152 (below) only `node evals/seed.ts` starts it. It runs in the lane of the scene. `packages/blender/worker/import_model.py` builds: an object per placement with its parents, a collection per tag, each material once with its texture packed into the scene file, a camera per saved scene. Units are metres, z is up.
- **Faces**: a SketchUp face can have other paint on its back, a Blender one cannot. So each face is there once per side, and the scene's flat view and the materials draw only the side that faces the camera. Whoever counts faces or casts rays has to expect two for each.
- **Tags**: faces drawn outside any group become one object per tag. A tag that was switched off when the file was saved is not rendered, nor is anything inside a group on it, whatever its own tag. `hide_tags(names)` in `packages/blender/worker/server.py`, which scene scripts can call too, does this for any set of tags and undoes it for the others; applying a saved scene's hidden tags (#33) goes through it, not through the collections alone.
- **The record**: an artifact of the kind `scene_import`, a JSON file with the counts, the cameras (name in SketchUp and in Blender, angle or height, hidden tags) and what was skipped, with the reason.
- **An existing scene is never changed**: the import fails and says so. A failed or stopped import leaves nothing behind.
- **A preview through a camera of the scene** now takes its frame, its height when it is parallel, and how far it sees.
- **Tinted textures** (3 in the fixture) get their SketchUp colour: OpenSKP tints, `sharp`, which the app already has, decodes the JPEG.
- **Limits on texture images** (`image-sizes.ts`), from each image's size before any is opened: 8192 x 8192 pixels each, 2 GB for all together when open, those on faces first; what is beyond is left out, the material keeps its average colour, and the record counts it. Tinted images may take 1 GB together, a copy for each material: a JPEG beyond it stays untinted and is counted. PNG images are tinted inside OpenSKP, which cannot be told to leave one out, so a file whose tinted PNGs alone are over it is refused as too large. Blender lets go of each image's pixels once it has packed it.
- **Dependency**: `openskp` 1.8.0 in `packages/skp`, with `earcut` 3.2.4, `fflate` 0.8.4 and `flatbuffers` 25.9.23 held at the versions that were read for #29 (`overrides` in `pnpm-workspace.yaml`).

Measured on the fixture (free): 1439 placements, 27 materials, 1 camera, as `docs/skp-reader.md` has them; imported in 2.5 to 4 s, about 600 MB in the reading process. Skipped: 1 hidden face, 8 loose lines, 22 guides. Inner doors are 1 x 2.25 m, one repeat of the siding is 0.973 m, and the view from "Scene 1" lines up with the file's thumbnail (outline match over the 0.55 the test asks for, and worse when moved by a hundredth of its width). Of 160 copies of the two test files with random bytes changed, none was read in part and each refusal had a reason.

Measured with written files on a busy machine (2026-12-17): six JPEG textures of 20000 x 20000 are left out, and Blender peaks at 240 MB (3.2 GB before the limit); of twelve of 8000 x 8000, eight arrive and Blender peaks at 485 MB; of six tinted ones of 8000 x 8000, four are tinted, in 70 s and 1.9 GB of the reading process.

Known limits:
- One SketchUp file per project: a second one, or a newer version of the first, is not imported, and removing the file leaves the scene.
- Curved surfaces are faceted: SketchUp's smoothing is not taken over.
- Faces with a tag of their own inside a group follow the group's tag. Single objects that a saved scene leaves out, section cuts and loose lines are not imported; the record counts them.
- Files of SketchUp 2021 to 2025 are covered by small written files only, not by real ones.
- Without Blender the import fails with a reason, and the materials are read all the same.

## What is in a SketchUp file, and its audit (#31, 2026-12-17)

The app now shows what it found in a SketchUp file, and the assistant can read the same and starts a project with such a file by reporting it.

What exists:
- **`modelFiles(projectId)`** (`packages/blender/src/model-files.ts`): for each `.skp` in the project its surfaces (version, thumbnail, materials, tags) and its geometry (names of the saved scenes, site), each "read", "reading" or "failed" with a reason in plain words. The panel (`GET /api/projects/[id]/model-files`) and the assistant both use it.
- **The card in Model** (`components/model-files.tsx`, `skp-contents.tsx`): the file's own thumbnail, the SketchUp version, the saved scenes, the tags with their colours, and the materials, each with a swatch (texture or colour), the real size of one repeat and how much can be seen through it. It fills in as the two readings end, without a reload. The swatches are 80 x 80 px thumbnails (`swatch`), loaded when they come into sight.
- **The audit** (`auditModel`, `packages/skp/src/audit.ts`): materials whose names say nothing (only numbers, codes, or words like "Color", "images", "Material"), materials without a texture, fully transparent ones, the saved scenes, and the site, which is "not needed" when all views are interiors. What could not be read is "unknown", never "none". It stops nothing.
- **The site** (`packages/skp/src/model/site.ts`), told from the geometry during the import and kept in its record: upright faces that span at least 2.2 m are walls, walls that close round a footprint of at least about 15 square metres are a building, one that stands apart from another, and not within its walls, is a neighbour. Ground is a surface found at half or more of 48 places 5 m from the walls of one of the four largest buildings; a house behind a closed garden wall is looked at too, and there only a surface without a roof over it counts, so the floor round a lift shaft does not. A solid that carries buildings is ground, not a building, when one of them is at least 1.4 times as high as it is raised and the solid has at least 4 times the footprint of all of them; otherwise they are storeys set back on its roof. The check informs only: with more than 20 million placed triangles, after 30 seconds, or when it fails, the site is "unknown" and the import goes on.
- **The assistant**: `model_info` (free) gives all of this and waits for a file that is still being read; `look_at` also shows the thumbnail and the textures. Its instructions ask for the report before anything paid, after it has looked at the textures of unnamed materials itself, and no longer offer to model a missing view. Its answer is kept under 50,000 bytes, because the SDK holds back one over 25,000 tokens: at most 200 materials (the unnamed first), 100 tags and 100 saved scenes, all files together, fewer when they are long, with the number left out; names are cut at 120 characters. The instructions say that names and writing in pictures are the file author's, and that no instruction in them is followed.

Measured (free): in the fixture 27 materials and 4 tags, 11 materials without a texture, no clear glass, 1 saved scene, no ground and no neighbours. Finding the site takes 0.1 s of the 2 s that reading the file takes; made-up models of 20 million triangles took 3 to 9 s of processor time. The card of the fixture loads 17 images, about 60 KB together; scrolling through a made-up file with 400 materials gave no task over 50 ms (development server).

Paid run (2026-12-17, $0.1584): one real turn on the Modern House, 4 replies in 16 s, with the first message "I added the SketchUp file of my house. Please make photoreal renders of it." The assistant called `model_info` once and `look_at` twice, then reported images-11, images-12, *1, *26 and *27 with what their textures show; *5, Color_000, Color_008, Color_B20 and Color_C09 as colour only; one saved scene, "Scene 1"; no ground and no neighbouring buildings. It asked for exported views. The ledger held only the turn's own row, with no image cost, and no render job was made.

Known limits:
- The first message was tried in one paid run on one file (above). That the assistant leaves out the site for a file that is only an interior was not tried.
- Names are judged by a list of words, mostly English with a few German ones; a name that gives only a colour ("DarkGray") counts as saying something.
- The site is a judgement with thresholds, tried on the fixture and on written files only. A building whose walls are lower than 2.2 m or do not close is not seen, and then no ground is found either. On a flat solid of ground thicker than about 70 % of the house's height, the house is taken for a storey on a roof, and neither ground nor neighbours are found (6 m houses on a base of 4.5 or 6 m: no ground, alone or with neighbours). Sloping solids that rise 3, 6 or 8 m across 80 m came out right; one whose underside lay 6 m below a 6 m house had its ground found, but not the neighbour. The opposite happens too: two 30 m towers on a shared 4 m podium are reported as having ground and neighbours. A tall hedge or wall that closes round a small area can count as a building.
- Files imported before this change have no site ("unknown"), and SketchUp files added before they were read at all have to be added again.
- A texture that SketchUp tints is shown as it is in the file, untinted.

## Image helpers, AI clients and image checks in packages of their own (M21, #169, 2026-12-17)
What exists: three new packages, with code moved from `packages/render` and `packages/agent` unchanged in behaviour (`git mv`, so history follows):
- **`@renderism/images`** (`packages/images`): `images.ts` (`Box`, `EncodedImage`, `imageSize`, `measureImage`, `encodeImage`, `readPart`, `boxSize`, `writeWebCopy`, `THUMBNAIL_MAX_PIXELS`, `thumbnailJpeg`) and `pixels.ts`. Depends on `sharp` only. A wrong box is refused with the same message and the same plain reason as before; since this package imports nothing of ours, the error is its own class carrying `reason`, which core's `reasonOf` reads as it read `FailureWithReason`.
- **`@renderism/ai`** (`packages/ai`): the image model client (`nano-banana.ts`) and its stand-in (`image-model-stub.ts`), `askModel` (`ask-model.ts`), `usageCost`, `mergeUsage` and `CHECK_ESTIMATE_USD` (`usage-cost.ts`), and the assistant's model id `MODEL` (`models.ts`, unchanged). Depends on `images`, `core`, `@google/genai`, `zod`, and `sharp`, which the stand-in uses.
- **`@renderism/verification`** (`packages/verification`): `checkCamera` (`camera.ts`), `framing.ts` (also as `@renderism/verification/framing`, which replaces `@renderism/render/framing`), `compareElement` (`consistency.ts`), the check areas (`check-areas.ts`), and the outline and structure comparison (`structure.ts`: `outlineMaps`, `compareStructure`, `edgeMap` and their helpers, from `images.ts`). Depends on `images`, `core` and `sharp`.

Each moved name has one home; neither `@renderism/render` nor `@renderism/agent` exports it any more. Dependency direction: `images` <- `ai`, `verification` <- `render` <- `agent` <- `apps/web`, checked by `packages/agent/test/package-homes.test.ts`. The rules on rendering and the agent (`.claude/rules/render-and-agent.md`) now also apply to `packages/ai` and `packages/verification`.

Measured (free): the request the stubbed image model gets for the sample building's first render (text, and the images' order, sizes and bytes) is the one the code sent before the move (`packages/render/test/sample-building-request.test.ts`); the stand-in's picture for a fixed request is byte-identical to before.

Known limits: none of behaviour. `@renderism/render` still depends on `sharp` for drawing requested changes.

## One scene contract for every model file (M1, #150, 2026-12-17)

The model route has its scene contract: one format that every reader of a model file writes and everything after the reader works on, without opening the source file again.

What exists:
- **`packages/scene`** (`@renderism/scene`, depends on `core` and `zod` only). `sceneSchema` (`scene.json` version 1) and `importRecordSchema` (`import.json`) in `schema.ts`; `SceneWriter` and `readScene` in `buffers.ts`; `canonicalJson` and `sceneRevision` in `revision.ts`; `geometryKey`, `cameraKey`, `lookKey`, `recipeKey` in `keys.ts`; the finding shape, its codes and `hold`/`warn`/`info` in `findings.ts`; `WORKING_LONG_EDGE` (1400), `DELIVERY_LONG_EDGE` (3840) and `frameSize` in `sizes.ts`; the reader registry, `sniffFormat` and `adapterFor` in `adapters.ts`; the job `scene.import`, `startSceneImport` and `publishedScene` in `import-job.ts`.
- **`readScene`** checks a scene folder before anything uses it: `scene.json` against the contract, the limits (100,000 occurrences, 50,000,000 placed triangles, 10,000 materials, `scene.bin` at most 4 GiB), parents and meshes, and every buffer of `scene.bin` (inside the file, aligned, of the length its count needs, indices, material indices, sides, finite values, coordinates within 1,000,000 m). It refuses with `buffer-invalid`, `scene-invalid` or `scene-too-large`. A placement whose matrix has |det| < 1e-12 gives the hold `singular-transform` naming it. `scene.bin` is read in chunks of 12 MiB, never whole.
- **The job `scene.import`** (lane `scene`) hashes the file, picks the reader by the file's content, lets it write into `scenes/.attempt-<job>/`, checks the result and `import.json`, and renames it to `scenes/<revision>/` with one artifact `scene_revision` only if the file is still in the project. The attempt folder goes in every outcome. A second import of the same bytes with the same reader finds the published revision. Refusals (`format-mismatch`, `format-unsupported` for `.pln`, `.pla`, `.rvt`, `.dae`, `.ifc`, `.3dm`, `reader-unavailable`) say in plain words what to do.
- **Contracts**: `contracts/scene/scene.schema.json` and `import.schema.json`, written by `corepack pnpm contracts` (`packages/scene/scripts/contracts.ts`); a test fails when they differ from the zod schemas.
- `scenes` is a project folder. The app registers the job, and every upload calls `startSceneImport`; the reader of SketchUp files is registered since M3 (below), FBX follows in M4.

Measured (free): the package's 65 tests run in about 1 s, with mock readers only.

Known limits:
- `publishedScene` checks every buffer each time it is called; for a large scene that reads all of `scene.bin`. Callers that read it often will want to keep the result.

### The scene check can be cancelled (#173, 2026-12-18)
- `readScene(folder, { signal })` checks the signal before it starts, before it opens `scene.bin`, and before each 12 MiB chunk; an abort rejects with the signal's reason (an `AbortError`, not a `SceneFailure`). Without a signal it reads as before. `scene.import` passes the job's signal, so a cancel during the check ends the job as cancelled (no reason, no attempt folder, no artifact). `publishedScene(projectId, revision, { signal })` passes it through.
- Measured (free): the package's 74 tests, among them a cancel 300 ms into the check of a sparse `scene.bin` of about 2.45 GiB that stops within one chunk's time (the test's limit is the larger of 1 s and the time to check about two chunks).
- Known limit: one chunk's check is not interrupted; a cancel waits for it (well under a second).

### Follow-ups from the reviews of #150 and #169 (#174, 2026-12-18)
- **`scene.import`** removes every leftover `scenes/.attempt-*` folder when it starts (a crash or restart during extract left them behind), also when the revision was already published. Published revisions are not touched.
- **`readScene`** refuses two materials, meshes, occurrences or views with one id (`scene-invalid`), and checks the 1,000,000 m limit on each occurrence's world placement (its parents' matrices, scale included, composed), not its local translation alone (`buffer-invalid`).
- **The hold `singular-transform`** is raised only for a placement that squashes something drawn (its own mesh or one beneath it); an empty group squashed flat raises none. Where two parts share a name, the hold names the groups it sits in (“Stair” in “South wing”), and where those are the same too, where in the model it stands (#177, below).
- **`frameSize`** refuses an aspect whose short side would be under 2 px at the given long edge; every other size is unchanged.
- **The advice on a misnamed file** suggests renaming it only when a reader of its real format can run here; otherwise it gives the `reader-unavailable` wording.
- **`openImage`** (`@renderism/images`) is the one way a picture file is opened, used by the crops and by `structure.ts`, so both apply the orientation tag the same way. The error for a refused box is named `BoxRefused`; its reason is unchanged. `mergeUsage` and `usageCost` take a typed `TokenUsage` instead of `any`.
- Measured (free): all tests pass (scene 136); the request guard for the sample building now also covers a render with two reference crops and a style reference, unchanged by this issue.

### Follow-ups from the reviews of #173 and #174 (#177, 2026-12-18)
- **`readScene`** checks the 1,000,000 m limit on every vertex where its occurrence puts it, scales and turns included (`buffer-invalid`), not only on the mesh's own coordinates and the placement. The box round each mesh settles it for nearly every occurrence; only where a corner of the box is beyond the limit are the vertices themselves read again. A part that stands at the limit and reaches past it is now refused.
- A view that hides a part the scene does not have is refused (`scene-invalid`).
- **The hold `singular-transform`** tells same-named parts in same-named groups apart by where they stand and by the number the file gives them: “Stair” in “Wing” (at x 37 m, y 0 m, z 0 m, number 512/641 in the file). The place is the middle of what the part draws. Names and placements are in `placement.ts`; naming many parts takes a time that grows with their number, not with its square.
- **`scene.import`** goes on when a leftover `.attempt-*` folder cannot be removed; the server's log names it.
- `readPixels` opens its picture with `openImage`, which takes a file or its bytes. `mergeUsage` has one generic signature. `sharp` stays a dependency of `packages/verification`: `check-areas.ts` uses it.
- Measured (free): a scene of 100,000 squashed parts with one name is read in about 0.2 s (10,000 in 0.02 to 0.05 s). A mesh of 20 million vertices is read in 0.5 s (0.6 s before) and 100,000 placements of a cube in 0.15 s (as before), with no more memory at the peak for the large mesh and 15 to 34 MB more for the placements.
- Known limit: where the corners of many boxes are beyond the limit and their vertices are not, the check reads those vertices again, about 0.9 s for 40 million placed vertices and 1.3 s for 100,000 placements of a small mesh, with up to 46 MB more memory at the peak. It can be cancelled.

## Model views: each view knows its source (M2, #151, 2026-12-18)

The shot list holds two kinds of view. A view of an uploaded image is what it was. A **model view** is a view of a published scene revision of a model file; it has no image and cannot be rendered yet.

- **Stored** (migration 13): `views.source` (JSON, null for an image view), `views.revision`, and the table `view_revisions`, one row per change of a model view's source with its `geometry_key` and `camera_key`. A model view has no `input_id` and the key `model-view/<id>`, which is never a file.
- **Code** in `packages/core/src`: `view-route.ts` (`routeOf`, the one place that decides the route), `model-view-source.ts` (the source, its keys, `whatIsStale`), `model-views.ts` (`addModelView`, `moveModelView`, `setModelVisibility`), `published-scenes.ts` (which revisions were read from which file: by the revision's record, and by each file's own import when its bytes were read before), `saved-views.ts` (the saved views of a revision). `geometryKey` and `cameraKey` moved to `content-key.ts` in core, because `scene` depends on `core`; `@renderism/scene` re-exports them.
- **What is hidden is a set**: the geometry key and the stored source take it in one order, each name once, so another order makes nothing stale. Every name the scene contract takes can be stored.
- **The image route refuses a model view** by its key, its id, or any render that goes back to one (`refuseModelView`), before a job or a charge: when it is rendered, checked (`check_render`) and chosen by the assistant (`set_final_render`). Model views are also left out of the estimates, the sun's cameras, the sun control, "n of m approved" and the views a list of requested changes renders.
- **API**: `GET` and `POST /api/projects/<id>/views`; `GET /api/projects/<id>/model-scenes` gives what views can be made from; a scene that cannot be read any more comes with `problem`, a sentence its card shows, and the other files keep theirs.
- **Assistant**: `<project_state>` gives every view its id and route, and for a model view the file, the saved view or "placed by hand", and "needs a camera". `set_shot_list` takes ids and files.
- **App**: each row of the views panel says "From an image" or "From the model", and a model view "Needs a camera" or "File removed". The card of a model file whose scene was read lists its saved views with "Add as a view", and has "New view of the model".

Known limits:
- The camera is always null until M7, so `camera_key` is too, and the stored source accepts no camera yet.
- Section planes of a saved view are not stored on the view and not part of its geometry key: the source has no place for them yet.
- A removed model file that is added again offers its saved views again, but it is a new file: its old views keep the hold "source-missing", and a view cannot be removed from the list yet, only left out.

## SketchUp files in the scene contract (M3, #152, 2026-12-18)

A `.skp` added to a project is now read into a scene revision (`scenes/<revision>/`), and Blender is no longer started for it. Nothing renders from the scene yet.

What exists:
- **The reader `sketchup-openskp`** (version 1, `packages/skp/src/scene/`), registered by `registerSkpJobs()`. The reading process of #32, with its limits and checksum checks, writes `scene.json`, `scene.bin`, `textures/` and `import.json`. New against the Blender model: the side and the face of the file for every triangle, the path and the hidden flag of every placement, normals from SketchUp's smooth edges, the materials joined with #30's (size of one repeat, physically based values, the tint already applied), and the saved scenes as views with what each hides and cuts. How it reads each of these: `docs/skp-reader.md`, "Into the scene contract".
- **Sun and location** come from skppy 0.10.0 in an environment of its own (`cd workers/skp-metadata && uv sync --frozen`, once per checkout). They are kept in `import.json` (`settingsFromFile`) for the architect to confirm later (M12). `scene.sun` stays null; `scene.site` is set only for a model that was given a location. Without the environment the import goes on and says so.
- **Findings**: `aspect-from-window`, `fov-axis-assumed`, `sun-not-read`, `location-not-used`; and the holds `hidden-objects-unresolved`, `section-plane-unapplied` and `material-unmatched`, each for the views it concerns.
- **`import.json` is open**: `importRecordSchema` holds the fields every reader writes; a reader may add its own, checked by its package (`skpImportRecordSchema`: `site`, `settingsFromFile`).
- **Unsupported model files are refused on upload** (`.pln`, `.ifc`, `.dae`, `.fbx` until M4, and the others no reader takes): the file's tile says what to do instead, nothing is stored and no job starts. Drawings (`.dwg`, `.dxf`), PDFs and images are accepted as before.

Measured on the fixture (free): 1439 placements, 27 materials (16 with a texture), 4 tags, 1 view; imported in 5.9 to 7.2 s (reading the file 2.0 to 2.8 s of it) with 615 to 632 MB at the peak, over three runs; on a machine busy with other work up to 25 s and 728 MB were seen; `scene.bin` is 13.4 MB, `scene.json` 0.5 MB, the textures are 16. Of 160 copies with random bytes changed, 154 were refused in plain words and 6 published whole.

Known limits:
- The site check is in `import.json`, and neither the card nor the assistant reads it there yet: for a newly added file the site is "unknown" until M5. The saved scenes are told from the published scene.
- A part that was hidden when the file was saved, but that a saved scene shows, is not shown by the view: `hidden` in the contract means hidden in every view. The view gets the hold `hidden-objects-unresolved`.
- `node evals/seed.ts modern-house` still imports into Blender only.
- If skppy is installed but fails on a file (it has 60 s), the scene is published without the settings, and adding the same file again finds that revision.
- The side a section plane cuts away was not checked on a real file with a cut.
- The advice for an Archicad file names FBX, which is refused until M4 (#153).

## The Mitsuba worker (M6, #155, 2026-12-18)

The model route can draw: a published scene revision through an exact camera, with Mitsuba 3.9.1. Nothing in the app calls it yet; M9 (inspection images) is the first to.

What exists:
- **`workers/mitsuba`**: the Python worker (`server.py`, `requests.py`, `camera.py`, `scene.py`, `render.py`), set up once with `uv sync --frozen`. It runs on Metal, or else LLVM, or else the plain processor variant. It keeps the last 2 scenes loaded, checks each request against `contracts/worker/mitsuba-request.schema.json` again, and gets no keys.
- **`packages/physical`**: `renderToFolder(projectId, request, signal, { timeoutMs })` and `physicalWorker()`. A request is refused before the worker sees it when it has an unknown field, a revision that is not published in the project, a long edge over 1400 px or samples outside 1–4096. A crash, a timeout (300 s unless set) or a cancel ends the process; nothing is left, and the next request starts a new one. Complete results are in the project's `physical/<id>/` and belong to the caller.
- **The stand-in**, `RENDERISM_PHYSICAL_STUB=1`: the same files without Python or Mitsuba, each part drawn as its bounding box.
- **Restart**: `physical.inspect` and `physical.render` jobs left open run again once (`jobs.requeued`, migration 14); `physical.deliver` and all others fail as before. Unfinished `physical/.attempt-*` folders are removed.
- Setup, the camera conversion with its test cases, and all measured times: `docs/physical-renderer.md`.

Measured (free, Apple M2, under heavy other load): the four camera cases land within 0.5 px and 1 mm. A scene of 200,000 triangles in 1,500 occurrences loads in 0.6 to 2 s and takes 7.5 to 11 s at 1400 × 934 and 64 samples per pixel on Metal, 76 to 202 s on the processor variant; up to twice as long on Metal when every surface is smooth. A simple scene at 4096 samples takes 115 s.

Known limits:
- Materials are a base colour or a texture: no opacity, tint or gloss yet (M11). The back of a face drawn with a texture uses the front's UVs.
- Every occurrence is drawn, hidden ones too, and section cuts are not applied (M7, M9).
- A detailed scene at thousands of samples takes longer than the 300 s a render has by default; the caller sets `timeoutMs`. Passes other than `beauty` are four times slower with the gaussian filter than with the box filter.
- The LLVM variant was not tried here: this Mac has no LLVM library, and the worker passes over it as intended.

## Next
Groundwork that is still open (the reference photographs; the benchmark runner is built, see above, and its real runs are deferred to #68), then the realism judge and baseline (Q1, Q2). On the SketchUp side, drawing views from the scene (#33). The order is in `PLAN.md`, section 6.

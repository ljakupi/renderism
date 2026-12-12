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
Asked for after the first real test (two screenshots of a finished design plus two style samples), which the Phase 1 agent could not handle: it had no way to look at uploaded images and no render tool.

What exists:
- **Start choice in the upload step:** "I already have a design" or "Start from scratch", changeable later. Separate drop zones for views of the design and for style references, with thumbnails.
- **Decision on 3D:** an existing design is rendered straight from its uploaded views; no 3D model is built. A scene is only needed for new camera angles, real camera motion, the walkable tour or a design that does not exist yet.
- **Agent tools:** `look_at` (see uploads, renders, previews, or an enlarged part), `set_brief`, `render_view` (Nano Banana 3, with style references, material samples and a correction mode), `render_upscale` (4K; removed later the same day, see the next section), `set_final_render` (with caveats).
- **Render brief:** per project, a scene part (materials per element) and a look part (from the style references). Shown in the app and editable there; every render prompt includes it.
- **Correctness:** the agent compares each render with its source and corrects it up to twice; a structure check (edge similarity plus a colour-region test) points it at suspect parts of the frame.
- **Renders gallery:** one card per view, versions kept, original/render compare slider, download, caveats written by the agent, "Create renders" button that starts the whole run.
- **Costs:** each render and upscale is written to the ledger and counted against the budget, at estimated prices ($0.05 per 2K image, $0.11 per 4K) until real billed figures replace them.

Verified in the app on the test project (two views, two style references), 2026-12-12:
- First run ("Create renders"): brief written, both views rendered with the same materials and light. The agent corrected two errors by itself (extra panel joints on a neighbouring wall; a road and a parked car where the model has lawn and an empty car park) and listed what still differs. 3 min 40 s, $0.62 ($0.42 agent, four renders at an estimated $0.05).
- Follow-up asking to move the café tables behind the glass: **not achieved.** Three further renders all kept a row of tables outside. The agent said so, kept the chosen render, did not make the 4K version it had been asked for, and suggested re-exporting the view with visible glass. $0.38 for that turn.
- 4K version of the other view: 5760 × 2852, about 35 s, $0.15 for the turn.
- Gallery, compare slider, version strip, notes, 4K download link, brief editing, switching start mode: all work. Production build passes.

Fixed along the way (a Phase 1 fault): the agent's cost per turn was over-counted on continued conversations, because the SDK's `total_cost_usd` is a running total for the conversation. Cost and the per-turn cap are now worked out from each turn's own token usage (checked against the SDK's figures). Only the two test projects had wrong rows; they were corrected.

Known limits:
- Fully transparent glass in a model view is easy for the image model to misplace (seen: a glazed café front rendered as set back, with tables outside). Correction rounds did not fix it; a view exported with tinted glass or visible frames should.
- Surroundings outside the model (sky, background trees, streets) are invented per render and can differ between views.
- The image model may restyle secondary things it was not told about (in the test: a neighbouring warehouse got metal cladding). The agent is told to report these as caveats.
- Model and CAD files can be stored but not opened yet; HEIC and other formats sharp cannot read are not supported as views.
- Renders run one at a time; a 12 to 20 view project has not been tested.
- Not built for this path yet: video, the gallery-style tour.

## Working size, view map and cross-view consistency — done (2026-12-12)
Asked for after reviewing the first café renders: the neighbour's wall looked different in the two views, the aerial view kept the modelling program's stand-in trees, and renders should be made small while iterating, with 4K only on request. None of this was in the plan; it is described in section 2 of the plan (and in sections 4.8 and 4.9 of the first plan, `archive/PLAN-v1.md`).

What changed:
- **Working size.** Every render is 1K (1426 × 704 for these 2:1 views), about 16 s and an estimated $0.03. The agent has no upscale tool any more.
- **4K on request.** A "Download 4K" button on each render makes the 4K version (5704 × 2816, about half a minute, estimated $0.11), stores it and downloads it; later downloads use the stored file. Two clicks share one job; the budget is checked first.
- **View map.** Before anything is rendered the agent works out where each camera stands and lists every element that more than one view shows, with its place in each frame. Saved with the brief (`brief_views`, migration 3) and shown in the app under "Views and shared elements".
- **Scene brief covers the site.** Neighbours (material, and joints or none), trees (species, size, crown), vehicles and furniture each get one definite appearance. The fixed render rules now forbid invented joints, panels and openings on plain surfaces, and say that trees, cars and furniture in a model view are stand-ins to be replaced by the real thing in the same place.
- **Reference crops.** Other views get crops of each shared element from the accepted hero render: materials and whole objects (the neighbour's wall, a cypress, the car), each named with where it sits in the target frame. Crops under 100 px on a side are refused and small ones are enlarged before they are sent.
- **Cross-view comparison.** After rendering, the agent puts each shared element from the chosen renders side by side, enlarged, and re-renders the view that departs from the hero (up to two rounds). When versions trade faults, the building's own facade wins over neighbours and background.
- Agent effort raised from medium to high, step limit from 40 to 60.

Verified in the app on a fresh copy of the café project (two views, two style references), 2026-12-12:
- **First run:** 5 min 54 s, 6 renders. View map and brief written; neighbour warehouse plain grey render without joints in both views; Italian cypresses in both views (no stand-in trees left); the same white car; the café tables are inside the glass this time. Cost $1.19: agent $1.01, renders $0.18.
- **Not right after the first run:** the café walls were a cooler grey in the aerial view than in the car park view. The agent noticed, tried twice, then kept the first attempt and explained it as shade. A follow-up message ("they are the same walls, make them match") fixed it in two renders (1 min 50 s, $0.66); the rule about hue in shade and the order of priorities were added to the agent's instructions afterwards and have not been re-run from scratch.
- **Still off in the chosen renders,** all reported by the agent as notes: a faint vertical crease on the warehouse wall in the aerial view, the warehouse a lighter grey there than at eye level, an invented background (a pitched-roof house where the model has a flat white roof), slightly over-sharp cypress foliage in the aerial view.
- **Wasted renders:** the first two attempts of the car park view moved the camera closer; the structure score (0.32 against 0.74) flagged them and the third attempt kept the framing. Seen once; cause unknown.
- "Download 4K" in the viewer: file made (5704 × 2816), charged once, button turns into a plain download link. The automatic download after the wait could not be observed in the test browser.
- Type checks clean, 22 tests pass.

Fixed along the way (my earlier fix was incomplete): the agent's cost per turn left out output tokens. The assistant messages the SDK yields while streaming carry only the usage from the start of a reply; the output count arrives in the stream's closing event. The earlier check used two replies of three and four output tokens, so it did not show. Turn cost now merges both reports per reply, and on a new conversation the SDK's own total is used as a floor. The two turns of this test project were recorded as $0.49 and $0.51 and are corrected to $1.01 and $0.60 (from the SDK's running totals). No other project had rows written by the faulty version. The new accounting is covered by a unit test with figures from this run; it has not yet priced a live turn.

Known limits (in addition to those above):
- The agent now costs more than the images: about $1 for a two-view project at high effort, against $0.18 for six renders. Medium effort would roughly halve the thinking, untested with the new flow.
- Consistency is checked by the agent's eyes on crops, not guaranteed by geometry. Two views pass; a 12 to 20 view project has not been tried.
- Background beyond the model is still invented per view.

## Roadmap version 2 and groundwork — done (2026-12-12)
The direction changed: static renders only until they are indistinguishable from photographs; images and SketchUp files as inputs; video, the tour website, floor-plan reading and other formats parked. The plan was rewritten (`PLAN.md`; the first plan is in `archive/PLAN-v1.md`) and split into GitHub issues with acceptance criteria, to be implemented one at a time.

What was added:
- **Fixtures** under `evals/fixtures`: the café views and style references, and a SketchUp file (`modern-house-furnished.skp`). `node evals/seed.ts <fixture>` creates a local project from one, at no cost.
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

## Next
Groundwork that is still open (the benchmark runner, the reference photographs, the live cost check), then the realism judge and baseline (Q1, Q2) and the SketchUp reader decision (S1). The order is in `PLAN.md`, section 6.

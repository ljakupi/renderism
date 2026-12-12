# Renderism — plan for an AI archviz agent (model → photoreal renders → video → interactive tour)

## 1. Context

**Goal.** A single-user tool that lets an architect or designer upload a floor plan, a CAD/BIM export, or snapshots of a 3D model and get back (a) a set of very high quality, photoreal static renders that are consistent with each other, (b) optional short videos per render, and (c) a smooth interactive web tour of the building.

**Why an agent.** The hard parts (reading a plan, building clean geometry, staging rooms, choosing cameras, writing render prompts, judging results) need judgment and iteration. Claude drives these steps with tools; the app owns the pipeline, the state and the approval gates.

**Decisions already made (from our Q&A).**

| Topic | Decision |
|---|---|
| Inputs | 2D floor plan (image/PDF), IFC / 3D file export, DXF/DWG, snapshots of a 3D model |
| Build order of inputs | IFC/3D file first → floor plan → DXF/DWG → snapshots |
| Furnishing | Real 3D furniture placed in the model (same objects in every view) |
| Tour | Hybrid: free real-time 3D walk + dollhouse, with hotspots opening photoreal 360° renders |
| Runtime | Local web app on this Mac, Blender headless, files on disk |
| Harness | Claude Agent SDK (TypeScript), self-hosted loop |
| Model | `claude-opus-5-5` for everything (there is no "Opus 5.2") |
| Stack | TypeScript full-stack; Python only for Blender / geometry scripts |
| Scope | Single user, no auth; multiple projects (title, description, status) |
| API access | Anthropic, Gemini paid tier, Higgsfield: all available |

**Starting point.** `/Users/labinotjakupi/Workspace/renderism` is empty and not a git repo. Node 24, Python 3 and `uv` are installed; Blender is not.

## 2. The core idea: geometry is the source of truth

Image models drift: ask for 16 views of a house and you get 16 slightly different houses. So the image model never invents the scene. Every output is derived from **one Blender scene per project**:

1. Every input type is converted into one canonical **SceneSpec** (JSON: levels, walls, openings, rooms, surfaces with semantic tags, furniture, lights, cameras) and one `.blend` file built from it.
2. For each camera, Blender renders **ground-truth passes**: a base PBR render, depth, normals, material-ID mask and line art.
3. **Nano Banana 3** is used image-to-image as a photoreal *finisher* on the base render, guided by the same **Scene Bible** (materials, lighting, time of day, style) plus material swatches and the approved hero render as reference images.
4. A **QA loop** compares each AI render against the Blender passes (edge/structure match + Claude vision review against a rubric), retries with corrections, and flags what it cannot fix.
5. Videos use Blender-derived start and end frames; the tour uses the same scene exported to glTF plus 360° renders from the same pipeline.

Result: same walls, same sofa, same materials, same sun in every render, video and tour node.

## 3. User workflow (stages in the UI)

Each stage ends in a gate: the agent proposes, you approve or adjust (by clicking or by chatting).

1. **Project**: create with title, description, building type, style notes.
2. **Upload**: first choose how the project starts.
   - *I already have a design*: upload views of it (screenshots or exported images from ArchiCAD, SketchUp, Revit, AutoCAD) and, later, model files. The tool renders that design; it does not redesign it.
   - *Start from scratch*: describe the building or upload a floor plan or sketch; the tool builds the 3D model first.

   In both cases, optional **style references**: renders or photos of other buildings whose look the user likes. Only the look is taken from them.
3. **Model**: agent builds SceneSpec + Blender scene. You see a 3D preview and a top-down overlay on your plan; fix scale, heights, room names.
4. **Materials & staging**: agent lists *material slots* (e.g. "Living room floor", "Bathroom wall tiles", "Roof", "Facade"). You pick from the library or upload a photo of a material. Agent furnishes rooms from the asset library; you move/swap/remove. Pick lighting preset (time of day, weather, interior lights).
5. **Views**: agent proposes cameras (12 / 16 / 20, or matched to uploaded snapshots). You add, delete or nudge cameras in the 3D preview. Clay previews render instantly.
6. **Renders**: hero render first → approve look → batch render the rest → QA → gallery with versions, compare slider (Blender base vs final), per-image "refine" by chat.
7. **Videos** (optional): choose renders + motion preset (push-in, pan, orbit, walk-forward) → Higgsfield clips.
8. **Tour**: build the interactive tour, preview it, export as a self-contained static folder to share.

## 4. Architecture

```
Next.js app (UI + API routes, SSE)
 ├─ Agent harness (Claude Agent SDK, claude-opus-5-5)
 │    ├─ custom tools (in-process MCP server)
 │    ├─ skills (domain playbooks) + subagents (builder, stager, render director, QA critic)
 │    └─ hooks (budget guard, approvals, artifact logging)
 ├─ Pipeline state machine + job queue (SQLite-backed)
 ├─ Blender worker  — persistent headless Blender, JSON-RPC over a local socket
 ├─ Geometry sidecar — uv Python env: ifcopenshell, ezdxf, trimesh (CLI scripts)
 ├─ Providers — Nano Banana 3 (@google/genai), Higgsfield (REST), behind interfaces
 └─ Storage — SQLite (Drizzle) + data/projects/<id>/ on disk
Tour viewer — separate Vite + React Three Fiber app, also embedded in the main UI
```

**Tech choices.** Next.js (App Router) + React + Tailwind + shadcn/ui; Drizzle + better-sqlite3; React Three Fiber + drei + three-mesh-bvh; Blender 4.x LTS or newer (free, `brew install --cask blender`); ODA File Converter (free) for DWG→DXF; pnpm workspace.

### 4.1 Agent harness (the important part)

- **Shape: a workflow with agentic stages.** Code owns the stage machine, persistence, retries and gates. Inside a stage Claude works freely with tools. This keeps runs resumable and costs predictable.
- **Session per project**, resumed across visits; a compact `project_state` summary (stage, approved decisions, Scene Bible, open issues) is injected at the start of every turn so the agent never depends on long chat history.
- **Model settings**: `claude-opus-5-5`, effort set explicitly per stage (`high` for plan reading and QA, `medium` elsewhere; the model's default is `medium`).
- **Custom tools** (`tool()` + `createSdkMcpServer`, zod-validated):
  - Scene: `scene_get`, `scene_patch` (validated SceneSpec edits), `scene_build` (regenerate `.blend`), `scene_validate` (closed rooms, overlaps, openings inside walls, scale sanity)
  - Import: `import_ifc`, `import_mesh`, `import_dxf`, `plan_rasterize` (PDF/image → tiles + scale helpers)
  - Blender: `blender_exec` (run a bpy script inside the project scene, sandboxed to the project folder), `blender_preview` (fast clay/EEVEE image from any camera, top-down, or section: the agent's eyes)
  - Materials & assets: `materials_search`, `material_assign`, `material_from_photo`, `assets_search`, `asset_place`
  - Cameras & lighting: `cameras_propose`, `camera_set`, `lighting_set`
  - Rendering: `render_passes` (Blender ground truth), `render_final` (Nano Banana 3), `render_qa` (structure metrics + diff images), `panorama_render`
  - Video & tour: `video_generate`, `tour_build`
  - Human loop: `request_approval`, `ask_user`, `report_progress`
- **Built-in tools restricted**: Read/Write/Glob limited to the project folder; no general Bash (all execution goes through `blender_exec` and the sidecar tools).
- **Skills** (`.claude/skills/*/SKILL.md`): floor-plan reading conventions, SceneSpec modelling rules, bpy patterns, furnishing rules (clearances, typical layouts per room type), camera composition, lighting presets, archviz prompt writing for Nano Banana, QA rubric, video motion prompts.
- **Subagents**: `scene-builder`, `stager`, `render-director`, and an independent `qa-critic` that only sees the Blender passes + final image + rubric (not the director's reasoning), so the review is not anchored.
- **Hooks**: `PreToolUse` on paid tools → cost estimate, auto-approve under a per-project budget, otherwise ask; `PostToolUse` → register artifacts and write the cost ledger; stop hook → refuse "done" while required QA checks are failing.
- **Verification loops built into tools**: after `scene_build` the agent must look at previews and run `scene_validate`; after `render_final` it must run `render_qa`. Max 2 automatic retries, then surface to the user.
- **Undo**: every approved gate snapshots SceneSpec + `.blend` (versioned), so any stage can be rolled back.

### 4.2 Building the 3D model, per input type

All paths end in the same SceneSpec + `.blend` with semantic tags (wall / floor / ceiling / roof / window / door / stair / terrace / site, plus room membership), which is what makes material slots and furnishing possible.

- **IFC / 3D file (first).** IFC via `ifcopenshell` in the sidecar → geometry + element classes + spaces → SceneSpec. glTF/OBJ/FBX/DAE via Blender importers; the agent tags untyped meshes using previews and names. Note: SketchUp `.skp` and ArchiCAD `.pln` are proprietary; export IFC, glTF or DAE from those apps.
- **2D floor plan (second).** Claude reads the plan at high resolution (tiled), extracts walls as centre-lines with thickness, openings, room labels and the scale (dimension lines, scale bar, or a door-width heuristic confirmed by you) into SceneSpec. A deterministic builder (not free-form scripting) creates the geometry. The agent then overlays the top-down preview on the plan, checks the mismatch, and corrects. You confirm scale, ceiling heights, window sill/head heights and roof type. Multi-storey = one plan per level, aligned by stair/outer walls.
- **DXF / DWG (third).** DWG → DXF with ODA File Converter; `ezdxf` reads layers and entities; Claude maps layers to semantics (walls, doors, windows) and the same builder is used. 3D DXF solids import as meshes like a 3D file.
- **Views of an existing design (built early, see 4.8).** The user's own views are the geometry. No 3D model is built for them.

### 4.3 Materials, furniture, lighting

- **Material library**: CC0 PBR sets from ambientCG and Poly Haven, fetched on demand and cached; curated starter set (~150) grouped by floor / wall / ceiling / roof / tile / stone / wood / metal / glass / fabric / exterior, each with real-world scale, tags and a preview sphere.
- **Custom material from a photo**: crop → make tileable + derive roughness/normal maps → Claude writes the description and tags → available as a slot choice and as a reference swatch for the image model.
- **Material slots**: generated from semantics (per room and surface type), editable; assignment updates Blender, the tour and the Scene Bible together.
- **Furniture**: curated CC0 asset kit (Poly Haven and similar; the free selection is limited, so the kit starts at roughly 80–120 pieces) + import of your own glTF/FBX. The agent places by room type with clearance rules; you adjust in the 3D preview. The AI finishing pass lifts the look of simple assets, but shape and position stay fixed.
- **Lighting**: HDRI sky + sun by time of day and orientation (north arrow from the plan), interior fixtures as real lights; presets: bright day, golden hour, overcast, dusk with interior lights.

### 4.4 Rendering with Nano Banana 3

- Per camera: Blender base render (Cycles, denoised, ~2K) + passes → `render_final` sends base image + Scene Bible prompt + material swatches → working-size result (1K, about 1400 px wide). The 4K version is made only when the user presses "Download 4K" on a render (section 4.9).
- **Hero-first**: one render per space type is approved before the batch. The approved hero feeds the rest as **swatch crops** (floor, fabrics, stone, outside view…), never as a whole image: Phase 0 showed a full-frame reference from another camera makes the model copy that camera.
- **Exterior comes from geometry too**: the scene carries an HDRI backdrop or site model, so the view through windows is in the base render instead of being invented differently per view.
- **QA** (`render_qa`): edge-map similarity against line art, depth-ordering check, material-ID region colour check, then the `qa-critic` rubric (geometry unchanged, materials match selection, lighting consistent with bible, no artefacts/extra objects, photoreal). Fail → targeted re-prompt (max 2) → flag.
- **Fallback knob** per render: "fidelity ↔ creativity"; lowest setting keeps the Cycles render nearly untouched.
- Provider behind an interface so the image model can be swapped without touching the pipeline.

### 4.5 Video (Higgsfield)

- Motion preset → Blender moves the camera along a short path → start frame (existing render) and end frame (new render through the same pipeline) → Higgsfield image-to-video with start/end frame control, 5–8 s.
- Start/end frames from real geometry keep the clip from morphing the architecture. Anything the two frames disagree on (outside view, soft furniture) morphs mid-clip, so both frames must pass the same consistency QA. Claude reviews first/middle/last frames for drift before accepting.
- Frames are uploaded to Higgsfield storage (it only accepts public URLs). The `std` endpoint returns 720p; final clips use `pro` or `4k`.

### 4.6 Interactive tour

- **3D walk + dollhouse**: `.glb` from Blender with meshopt/Draco geometry, KTX2 textures and **baked lightmaps** (Cycles bake) so real-time lighting looks close to the renders. First-person controls with collision (BVH), orbit/dollhouse mode, floor selector, minimap, room labels, measurements off by default.
- **360° nodes**: Blender panorama at each hotspot → photoreal finish → stored as multi-resolution cube tiles; hotspots visible in the walk, crossfade into the panorama and back. Decided in Phase 0: finish the equirect image directly (one image keeps one look; cube faces finished separately do not match at the edges), upscale, then cut tiles from the result; Cycles-only panoramas remain the fallback.
- **Performance budget**: ≤ 5 MB to first interaction, 60 fps on a laptop / 30 fps on a recent phone, ≤ 150 draw calls, progressive texture loading, instanced furniture.
- **Export**: static folder (`index.html` + assets) you can zip or host anywhere.

### 4.7 Data model (SQLite) and files

`projects`, `inputs`, `scene_versions`, `material_slots`, `materials`, `assets`, `placements`, `cameras`, `renders` (+ versions, QA scores), `panoramas`, `videos`, `tours`, `jobs`, `approvals`, `cost_ledger`, `agent_sessions`.

`data/projects/<id>/{inputs,scene,passes,renders,panoramas,videos,tour,logs}/`; shared `data/library/{materials,assets,hdris}/`.

### 4.8 Existing designs: rendering the user's own views (added after Phase 1)

Many users are architects who have already modelled the building elsewhere and only want renders. For them the 3D reconstruction is skipped:

- **When a 3D scene is needed, and when not.** A view exported from the user's modelling program already has exact geometry and camera, which is what the Blender base render provides in the full pipeline. Rebuilding the building from screenshots would be slower and less accurate than the view itself. So: uploaded views are rendered directly. A 3D scene is only needed for what the views do not contain: new camera angles, video with real camera motion, the walkable tour, or a design that does not exist yet. Model files (IFC, FBX, SKP via export) still go through Phase 2 when the user wants those.
- **Consistency without a scene.** Each render is a separate call to an image model that knows nothing about the other views, and it invents whatever nobody pinned down, differently each time (in testing: a neighbour's wall that was plain in one view and panelled in the other; real trees in one view and the modelling program's stand-in trees in the other). So the agent pins everything down before the first render and checks afterwards:
  1. **View map** (first step, saved with the brief and shown to the user): where each camera stands and looks, and every element that more than one view shows (each facade, each neighbouring building and wall, boundary walls, ground surfaces, each tree or tree group, vehicles, furniture) with a fixed name and its position in each frame. The agent enlarges and compares parts of the views to establish this.
  2. **Render brief** with a *scene* part and a *look* part; every render prompt includes both. The scene part gives one definite appearance to every visible element, including the site: neighbours (material, and explicitly joints or no joints, openings or none), trees (species, size, crown, season), vehicles, furniture. Trees, cars and people in a modelling-program view are stand-ins; the brief says what real thing each becomes, and the fixed render rules forbid a stand-in surviving as drawn and forbid invented joints, panels or openings on plain surfaces.
  3. **Hero first**: the view with the most shared elements is rendered and checked. For the other views, **reference crops** of each shared element are cut from the accepted hero and passed along: material crops and whole-object crops (the neighbour's wall, a tree, the car), each named with where that element sits in the target frame. Whole renders of another view are not passed (Phase 0: the model copies their framing).
  4. **Per-view notes** of what is where in the frame, because the image model otherwise generalises from the brief (a use named in the brief, such as "a shop on the ground floor", can become glazing along every facade, and one ground surface can turn into another).
  5. **Cross-view comparison**: for each shared element, the agent puts enlarged crops of it from every chosen render side by side and re-renders the view that departs from the hero, up to two rounds; what remains is reported to the user as a note on that render.
- **Style references** are passed as whole images with an explicit "different building, look only" role, together with the written look. Tested: the model takes light and mood from them and does not copy their architecture (unlike a second view of the same scene, which it does copy).
- **Correctness check per render:** the agent compares source and render element by element (openings, solid versus glazed, ground surfaces, counts) and may run up to two correction rounds, each passing the failed attempt and a list of errors. A deterministic check supports it: edge-map similarity over the built parts of the frame (blank background and planting are left out), plus a per-region test for coloured areas of the source that lost their colour (lawn turned to asphalt). The score is a pointer for the agent, not a gate.
- **Outputs:** working-size renders (the aspect ratio of the source view; see 4.9 for resolution), a "Download 4K" button per render, a gallery with versions and an original/render compare slider. Videos from these renders work as push-ins only; a gallery-style tour (linked stills) replaces the 3D walk unless a model is added.
- **Limits, stated to the user:** sky and distant surroundings beyond the model are invented by the image model; whatever the views do not show cannot be rendered. Cross-view consistency here is checked by eye (the agent's), not guaranteed by geometry as in the scene pipeline: with many views, small differences in invented detail can remain and are reported.

### 4.9 Resolution: work small, deliver large on request (added 2026-12-12)

- **Working size.** Every render the agent makes, in both pipelines, is 1K (about 1400 px on the long side, between 720p and 1080p; 1426 × 704 for a 2:1 view). Iteration is where most images are generated: a working render costs about $0.03 and 16 seconds, against $0.05 and half a minute at 2K. It is enough to judge geometry, materials and consistency.
- **Delivery size.** The 4K version (5704 × 2816 for a 2:1 view) is made by an upscale call that does not change content. It runs only when the user presses "Download 4K" on a render, costs about $0.11 once, and is stored, so later downloads are free. The agent has no tool for it and never makes one on its own.
- The same rule will apply to video (draft at 720p, final on request) and to panoramas for the tour.

## 5. Repository layout (to be created)

```
renderism/
  apps/web/                 Next.js UI + API routes (projects, uploads, jobs, SSE, agent chat)
  apps/tour/                Vite + R3F tour viewer (embedded and exportable)
  packages/agent/           harness: session.ts, stages.ts, tools/*.ts, hooks.ts, subagents.ts, prompts/
  packages/core/            SceneSpec zod schema, db schema (Drizzle), storage, job queue, cost ledger
  packages/providers/       nano-banana.ts, higgsfield.ts (interfaces + clients)
  packages/blender/         worker client (TS) + worker/server.py + bpy/ (builder, passes, bake, export, panorama)
  services/geometry/        uv project: ifc_to_spec.py, dxf_to_spec.py, mesh_tools.py
  .claude/skills/           domain playbooks (plan reading, staging, cameras, prompts, QA…)
  evals/                    golden projects + rubric runner
  docs/PLAN.md              this plan, kept in the repo
  data/                     git-ignored project data and library cache
```

## 6. Phases and exit criteria

**Phase 0 — Setup and risk spikes.** `git init`, workspace scaffold, install Blender, keys in `.env.local`, copy this plan to `docs/PLAN.md`. Four throwaway spikes on one sample house:
1. Nano Banana 3 image-to-image on a Blender base render with reference swatches: does geometry hold, how many references are accepted, real cost per 2K/4K image.
2. Panorama: equirect vs cube faces vs Cycles-only; check seams.
3. Higgsfield start/end-frame call: exact endpoint, model, per-second cost, drift.
4. Agent SDK hello: custom tool → Blender worker → preview image back into Claude's context.
*Exit:* written findings + go/no-go on each technique; adjust this plan where a spike fails.

**Phase 1 — Foundation.** Projects CRUD, uploads, storage, job queue with SSE progress, Blender worker, agent session with chat panel, approvals, budget hook, cost ledger. *Exit:* create a project, chat with the agent, it runs a Blender script and shows a preview.

**Phase 2 — IFC / 3D import → SceneSpec → 3D preview.** *Exit:* a sample IFC and a glTF load with correct semantics; rooms and material slots listed; model gate works.

**Phase 3 — Materials, furniture, lighting.** Library sync, slot assignment UI, custom material from photo, asset kit, agent staging, lighting presets. *Exit:* a furnished, textured scene with clay and base renders that look right.

**Phase 4 — Cameras and renders.** Camera proposal + editor, passes, Nano Banana finishing, hero-first flow, QA loop, gallery with versions and compare. *Exit:* 16 consistent renders of the sample house passing the QA rubric with ≤ 2 manual retries, each downloadable in 4K.

**Phase 5 — Video.** Motion presets, start/end frames, Higgsfield jobs, review. *Exit:* a clip for any render with no visible architectural drift.

**Phase 6 — Interactive tour.** glb export + lightmap bake, walk/dollhouse viewer, panorama nodes, static export. *Exit:* performance budget met; exported folder runs from a plain static server.

**Phase 7 — Floor plan → 3D.** Plan reading, scale detection, builder, overlay self-check, review UI. *Exit:* on 5 test plans, wall positions within 5 cm of the plan after at most one round of user correction.

**Phase 8 — DXF / DWG.** *Exit:* 3 test drawings produce a valid SceneSpec.

**Phase 9 — Existing-design path (views in, renders out).** Brought forward and built right after Phase 1 (section 4.8): start-mode choice in the upload step, style references, render brief, view map, direct rendering with reference crops of shared elements, correction rounds, cross-view comparison, gallery with compare, 4K on request (sections 4.8 and 4.9). *Exit (met on a two-view test project):* uploaded views re-rendered with consistent materials and light and no geometry change the agent did not report. Still open from the original scope: 12-view batch test, gallery tour, upgrade to the full pipeline when a model file is added.

**Phase 10 — Hardening.** Evals on golden projects, error recovery and resume, prompt/skill tuning, UI polish, docs.

Phases 5 and 6 are independent of each other; 7–9 are independent of each other once Phase 4 is done.

## 7. Main risks and how the plan handles them

| Risk | Mitigation |
|---|---|
| Image model alters geometry or materials | Image-to-image on Blender base, reference swatches, QA loop, fidelity knob, Cycles-only fallback |
| 360° seams / pole artefacts | Phase 0 spike picks the method; Cycles-only panoramas as safe fallback |
| Floor-plan misreads (scale, thin walls, symbols) | Structured SceneSpec + deterministic builder, overlay self-check, mandatory user gate; built after the pipeline is proven |
| Free furniture library is small | Curated kit + own-asset import; AI pass improves look without moving objects |
| DWG is proprietary | ODA converter; DXF as the documented path |
| Video morphing | Start + end frames from real geometry, short clips, frame review |
| Cost surprises | Per-project budget, estimates before paid calls, ledger in UI. Rough order of magnitude per project: a few dollars for renders, a few for videos, plus Claude tokens (image/video prices seen so far are from third-party pages and get confirmed in Phase 0) |
| API details unverified (Nano Banana 3 model id and reference limits, Higgsfield schema, Agent SDK signatures) | Checked against official docs in Phase 0 before any dependent code |

## 8. Verification

- **Per phase**: the exit criteria above, run on a fixed sample set in `evals/` (one IFC house, one glTF apartment, five floor plans, three DXFs, one snapshot set).
- **Automated**: unit tests for SceneSpec validation and the builder (plan → geometry round-trip), `scene_validate` in CI, provider clients against recorded fixtures, Playwright smoke test of the stage flow.
- **Agent evals**: rubric runner scoring geometry accuracy, cross-view consistency (same material regions across renders), structure fidelity (edge match vs Blender), and cost per project; tracked over time so prompt/skill changes are measured, not guessed.
- **End-to-end**: run the app locally, create a project from the sample IFC, walk every stage to an exported tour, open the export from a static server, and check the performance budget in the browser (fps, draw calls, load size).

## 9. First steps on approval

1. `git init`, scaffold the workspace, save this plan as `docs/PLAN.md`.
2. Install Blender; set up `.env.local` with the three API keys (you paste them, not me).
3. Run the four Phase 0 spikes and report findings before Phase 1 starts.

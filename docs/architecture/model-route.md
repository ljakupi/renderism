# Model route: shared definitions

The definitions every part of the model route relies on: packages, coordinates, the scene format, keys, passes, findings, jobs and fixtures. The model-route issues (IDs M1–M21 and H1–H10, the first word of their titles) copy the parts they need into their own design notes. Change a definition here first, then in every open issue that copied it.

## 1. The two routes

| Route | Source of geometry | What it promises |
|---|---|---|
| **Image route** (exists) | An uploaded image (screenshot, export, photo) | A photographic image *based on* the picture. It cannot guarantee window counts, door positions, scale or the same material in every view. The app says so in plain words (M18). |
| **Model route** (this set) | A SketchUp `.skp` or an Archicad `.fbx`, read into a 3D scene | The building exactly as modelled, from a confirmed camera; the same material and the same light in every view. The image model may change how things look, never where they are (H3, H4). |

A view belongs to one route for its whole life (M2). A model view is never rendered through the image route by accident; making an image-route copy of it is an explicit action that creates a new view.

## 2. Repository layout

```
renderism/
├── apps/web                Next.js app: pages, API routes, events, browser tests
├── packages/
│   ├── core                database, projects, views, inputs, artifacts, jobs, costs
│   ├── scene               scene contract, adapter registry, camera maths, keys, sizes, findings, projection
│   ├── skp                 SketchUp adapter (OpenSKP in its own Node process)
│   ├── fbx                 Archicad FBX adapter: TypeScript client of workers/fbx
│   ├── physical            Mitsuba client, its jobs and the stand-in worker
│   ├── render              image-route requests, the AI photographic pass and its repairs, delivery
│   ├── verification        view confirmation checks, structural checks, geometry lock, cross-view consistency
│   ├── ai                  clients of the image model and of one-off model calls (M21)
│   ├── images              image files and pixels: sizes, encoding, crops, web copies (M21)
│   └── agent               the agent's instructions, tools, hooks and turn runner
├── workers/                processes in other languages, each with its own pinned environment
│   ├── mitsuba             Python 3.13 + Mitsuba 3 (uv)
│   ├── fbx                 Rust + ufbx (Cargo, member of the root workspace)
│   └── skp-metadata        Python 3.13 + skppy (uv)
├── contracts/              JSON Schema generated from the zod schemas; read by the workers' tests
├── evals/                  fixtures, seeding, benchmark, compatibility harness; evals/local is private
├── docs/                   architecture/, decisions/, PLAN.md, STATUS.md
└── Cargo.toml              Rust workspace
```

| Path | Language | Holds |
|---|---|---|
| `packages/scene` (new, M1) | TypeScript | The scene contract (zod schemas, reader and validator of `scene.json` and `scene.bin`), the adapter registry, camera maths, keys, sizes, findings, the pass file format and the independent projection (M15). Pure functions; no native code. Depends on `core` only. |
| `packages/skp` (exists) | TypeScript | SketchUp adapter: OpenSKP in its own Node process (exists, #32) writing the scene contract (M3); materials from the container (exists, #30). Calls `workers/skp-metadata` for sun and site settings. |
| `packages/fbx` (new, M4) | TypeScript | The FBX adapter: starts `workers/fbx`, applies limits, validates its output with `readScene`. |
| `packages/physical` (new, M6) | TypeScript | The client of `workers/mitsuba`, its jobs (inspection passes, physical renders), the stand-in worker `RENDERISM_PHYSICAL_STUB`. **Tests that start the real Mitsuba worker live in `packages/physical/test` only.** |
| `packages/verification` (new, M21) | TypeScript | Every check that compares images, passes and the scene. M21 moves today's comparisons here unchanged (`checkCamera`, framing, `outlineMaps`, `edgeMap`, `compareStructure`, `compareElement`, the check areas); then confirmation evidence (M10), structural checks (M15), the geometry lock (H4) and cross-view consistency (H5) are added. Pure and free. Depends on `images`, `scene` and `core`, never on `render`, `ai` or `agent`. |
| `packages/ai` (new, M21) | TypeScript | The image-model client (`nano-banana.ts`: `generateImage`, `upscaleImage`, sizes, `SUPPORTED_ASPECTS`) and one-off model calls (`ask-model.ts`: `askModel`, with the model id and `usageCost`), with their stubs. Depends on `images` and `core`. No request text: that stays with its domain (`buildRenderText` in `render`). |
| `packages/images` (new, M21) | TypeScript | Image files and pixels with `sharp`: `Box`, `EncodedImage`, `imageSize`, `encodeImage`, `readPart`, `writeWebCopy`, thumbnails, `pixels.ts`. A leaf: depends on nothing of ours. |
| `packages/render` (exists) | TypeScript | Image-route requests and jobs, the AI photographic pass (H3) and its repairs (H4), finish (H6), delivery (`deliveryVersion`). |
| `packages/core` (exists) | TypeScript | Database, views, inputs, artifacts, jobs, costs. Migrations are appended with the `add-migration` skill. |
| `packages/agent` (exists) | TypeScript | Instructions, tools, hooks, sessions. |
| `packages/blender` (exists) | TypeScript + Python | Removed by M19, after every use is replaced. No new code depends on it. |
| `workers/mitsuba` (new, M6) | Python 3.13 | `mitsuba==3.9.1`, `numpy`, the denoiser and `jsonschema` pinned in `pyproject.toml` with a committed `uv.lock`; installed with `uv sync --frozen`; run as `python -I`. |
| `workers/fbx` (new, M4) | Rust | Crate `fbx-worker` with the `ufbx` crate (0.11.8, pinned exactly, read before it is added). Member of the root `Cargo.toml` workspace with one `Cargo.lock`; built with `cargo build --release --locked -p fbx-worker`. |
| `workers/skp-metadata` (new, M3) | Python 3.13 | skppy 0.10.0 (commit `cdefeb7`), pinned with `uv.lock`; reads sun, shadow and location settings only. |
| `contracts/` (new, M1) | JSON Schema | Generated from the zod schemas by `corepack pnpm contracts` (`scene/`, `worker/`); never edited by hand. A test fails when a committed schema differs from what the zod schema generates. The workers' own tests validate what they read and write against it. |

New native or Python dependencies are pinned to an exact version, read before they are added, and named with their licence in the pull request (CLAUDE.md, "Third-party code"). Each issue that adds a worker adds its setup command to `CLAUDE.md` (`uv sync --frozen` in `workers/mitsuba` and `workers/skp-metadata`; `cargo build --release --locked -p fbx-worker` at the root).

Decisions behind this layout and the route: `docs/decisions/`.

**Platform.** macOS on Apple silicon first. The Mitsuba variant is chosen in this order: `metal_ad_rgb`, `llvm_ad_rgb` (needs the LLVM library; on a machine without it, initialisation fails and the next variant is tried), `scalar_rgb`. `RENDERISM_MITSUBA_VARIANT` overrides the order. The variant used is recorded on every artifact the worker makes. Linux with an NVIDIA GPU (`cuda_ad_rgb`) comes later behind the same setting; nothing may assume Metal.

**Measured on the owner's Apple M2 (2026-12-17, scratch install, Cornell box):** 1400 × 933 at 256 samples per pixel, 16 s on `metal_ad_rgb` and 78 s on `scalar_rgb`; depth, normals, shape index and UV in one pass, 0.5 s; first scene load 2.75 s on Metal. Object IDs from the `aov` integrator are averaged over a pixel's samples: 3.6 % of pixels had non-integer IDs with the default Gaussian filter at 16 spp, 0.53 % with a box filter, 0 with a box filter at 1 spp. Mitsuba's OptiX denoiser does not exist on macOS.

## 3. Coordinates and units (the one convention)

- **World:** right-handed, **Z up**, **metres**. This is SketchUp's frame and the frame of the existing reader output (`packages/skp/src/model/format.ts`) and site check, so the SketchUp adapter converts nothing. Every other source converts once, in its adapter (FBX is usually Y up, in centimetres; the adapter reads the file's axis and unit settings through ufbx and records them).
- **Camera:** `position`, `target`, `up` (world vectors). Perspective: `fovDeg` with `fovAxis` (`"horizontal"` or `"vertical"`), optional `shift` = `[x, y]` as fractions of the frame's width and height, +x right, +y down. Parallel: `heightM` (the frame's height in metres). Frame: `aspect` as an exact ratio `[w, h]` of integers. A saved view of a source may have `aspect: null` (SketchUp frames follow the window): it carries the info finding `aspect-from-window`, and a model view made from it gets an aspect chosen explicitly by the architect or the assistant (M7).
- **Section planes:** `{ point, normal }`; a plane removes the geometry on the side its normal points to, from colour and from shadows alike.
- **Pixels:** origin at the top-left corner of the image, x right, y down; the centre of pixel (i, j) is at (i + 0.5, j + 0.5).
- **Depth:** axial distance along the camera's forward axis, in metres, float32; 0 means background.
- Conversion to Mitsuba's sensor (its own `to_world`, `fov_axis`, principal point offsets) happens in one function in the worker, covered by the analytic camera tests in M6.

## 4. The scene contract

One **scene revision** per (source file bytes, adapter, adapter version, adapter settings). It is immutable once published.

- **Identity:** `sceneRevision` = the first 16 hex characters of SHA-256 over the source file's SHA-256, the adapter id, its version and its settings as canonical JSON. Two imports of the same bytes with the same adapter give the same revision and reuse it.
- **Files:** `data/projects/<project>/scenes/<sceneRevision>/` (new folder `scenes`, distinct from Blender's existing `scene`, which M19 retires) holds `scene.json`, `scene.bin`, `textures/` and `import.json` (the import record: counts, timings, skipped items, findings). `scenes` is added to `PROJECT_SUBDIRS`. Written to a private attempt folder and renamed into place only when complete; a failed or cancelled import leaves nothing in `scenes/`.
- **`scene.json`** (zod schema `sceneSchema`, `version: 1`):
  - `source`: `{ product: "sketchup" | "archicad", format: "skp" | "fbx", fileSha256, filename, formatVersion | null, exporter | null }`
  - `units`: `{ metresPerUnit: 1, upAxis: "z", sourceUnit, sourceUpAxis }` (the source values are recorded; the stored geometry is already metres and Z up)
  - `materials[]`: `{ id, name, sourceId, color: [r,g,b] sRGB 0–255, opacity 0–1, texture: { file, repeatM: [w,h] | null, tint: [r,g,b] | null } | null, pbr: { roughness?, metallic?, normalMap? } | null, provenance }`. `repeatM` is null when the source gives no real size; an FBX adapter derives it from UV density with provenance `derived`.
  - `meshes[]`: buffers in `scene.bin`: positions (float32 xyz), normals (float32 xyz, optional; from smoothing where the source has it), uvs (float32 uv; v = 0 at the bottom of the texture image), indices (uint32, three per triangle), per-triangle `material` (uint32 index into `materials`, or `0xFFFFFFFF` for none) and per-triangle `side` (uint8: 0 front, 1 back; a two-sided SketchUp face is stored twice, once per side, as today), per-triangle `sourceFace` (uint32, index into the source's face list, for lineage)
  - `occurrences[]`: `{ id, sourcePath, name, parent | null, matrix (4×4, row-major), mesh | null, layer, hidden }`. `id` is stable within a revision; `sourcePath` is the chain of source identifiers from the root, so two placements of one component differ.
- **Two-sided faces in the renderer** (M6): the side-1 copy of a face is not added as geometry; its material becomes the back of a `twosided` BSDF paired by `sourceFace`; winding is reversed for mirrored occurrences; one Mitsuba shape is built per (occurrence, front material, back material) and never instanced, and `shapes.json` maps each shape index to `{ occurrence, frontMaterial, backMaterial }`. Otherwise coincident front and back triangles fight for the same pixels and the ID passes cannot tell occurrence or side.
  - `layers[]`: `{ name, hidden }` (SketchUp tags; FBX has none, so `[]` with `capabilities.layers = "not-in-source"`)
  - `views[]`: saved views from the source: `{ id, name, camera, hiddenLayers, hiddenOccurrences, sectionPlanes[] }`
  - `sun`: `{ direction: [x,y,z] towards the sun, provenance } | null` (the SketchUp adapter leaves it null and keeps the file's date, time and place in `import.json`; M12 turns them into a direction once the architect confirms them), `site`: `{ latitude, longitude, northDeg, provenance } | null` (location is private: never sent to any outside service)
  - `lights[]`: lights in the source, if any, with provenance
  - `capabilities`: for each of `layers`, `savedViews`, `sun`, `site`, `sides`, `smoothing`, `sectionPlanes`, `lights`, `textures`: `"read" | "not-in-source" | "unsupported-by-reader"`
  - `findings[]`: see §6
- **Provenance** of a field: `"source"` (read from the file), `"derived"` (computed by Renderism, e.g. the site check), `"manual"` (set by the architect), `"absent"`. Nothing absent is filled with a default that looks like data.
- **Overlays** do not change a revision: the architect's material overrides (M11), lighting (M12, M13), cameras (M7) and entourage (H1) are stored as their own versioned records that point at a `sceneRevision`. A new source revision makes the overlays that point at the old one "to be checked", never silently carried over.

## 5. Views, cameras and locks

- A **model view** (M2) points at `{ sceneRevision, camera, visibility, group }`. Its camera comes from a saved view of the source or is placed by hand (M7, M8).
- **Aspect:** a model view's frame aspect is one of the ratios the image model supports, listed once as `SUPPORTED_ASPECTS` in `packages/ai/src/nano-banana.ts` (added there if missing), so the AI output (H3) lines up with the physical render pixel for pixel after one uniform resize.
- **Working size of a physical render:** long edge **1400 px**, the other edge from the aspect, rounded to an even integer. **Delivery size:** long edge **3840 px**, same rule. Both constants live in `packages/scene/src/sizes.ts`. Delivery-size work starts only from `deliveryVersion` on the user's click (rule 2).
- **Keys** (all SHA-256 over canonical JSON, first 16 hex):
  - `geometryKey` = sceneRevision + visibility + section state
  - `cameraKey` = geometryKey + camera + aspect
  - `lookKey` = material overlay revision + lighting revision + entourage revision
  - `recipeKey` = cameraKey + lookKey + renderer settings (variant, Mitsuba version, spp, seed, denoiser) + size
  - `photoKey` (H3) = recipeKey + the group's look revision + reference crop boxes + `PHOTO_RULES_VERSION`
  - All keys are computed by one module, `packages/scene/src/keys.ts`, created by M1. `geometryKey` and `cameraKey` are defined in `packages/core/src/content-key.ts`, because the views that store them live in `core` and `scene` depends on `core`; `keys.ts` re-exports them.
- **What goes stale.** A change of camera or geometry stales the view's confirmation (M10), drafts, approvals and checks. A change of look stales drafts, approvals and the cross-view checks, but **not** the camera confirmation. A change of the check evidence (the original export PNG) stales only the confirmation.
- **Confirmed view** (M10): the architect has confirmed `cameraKey`; until then no physical draft that counts and no AI request for the view.

## 6. Findings, holds and plain words

Every reader, audit, check and job reports findings in one shape: `{ code, severity: "hold" | "warn" | "info", message, views: [...] | "all", resolve }`.
- `hold` blocks the affected views at the next gate (draft, AI pass, approval, 4K), with the reason and what to do. A note cannot waive a hold; only fixing the cause or new evidence clears it.
- `message` and `resolve` are plain words for an architect (rule 8): no internal names, no scores, no file paths of the machine.
- `code` is a stable identifier for tests and the agent (`texture-missing`, `section-plane-unapplied`, `opening-missing`, …), listed in `packages/scene/src/findings.ts`.

## 7. Passes (the evidence that travels with every image)

Exposure and white balance belong to the lighting record per view (M12) and are applied by the versioned display transform `display-v1`; the linear image never changes with them.


Every physical image (inspection, draft, delivery) is registered with passes of exactly its size and camera (M9):

| Pass | Type | Content |
|---|---|---|
| `beauty` | float32 RGB linear + PNG display copy | The physical image (not for inspection images) |
| `albedo` | float32 RGB | Surface colour without light (also the denoiser's guide) |
| `depth` | float32 | §3 |
| `normal` | float32 xyz, world space | Shading normal at the first hit |
| `occurrence` | uint32 | Occurrence index + 1 at the pixel centre, 0 background; exact, never blended |
| `material` | uint32 | Material index + 1, with the side in the top bit; exact |
| `coverage` | `coverage.u32` (4 ids) + `coverage.f32` (4 fractions) | The four largest shares of occurrences in the pixel, from N jittered 1-spp ID passes (N recorded; default 16) |
| `outline` | uint8 + PNG | Boundaries where occurrence, material or depth (relative jump > 2 %) or normal (> 30°) changes; triangulation edges inside one face never appear |

File format: one folder per image, `passes.json` (`{ width, height, cameraKey, recipeKey | null, variant, mitsubaVersion, spp, seed, timings, shapes, passes: { name: { file, dtype, channels } } }`) and one raw little-endian file per pass (`depth.f32`, `occurrence.u32`, …). Readers check sizes before use. PNG copies are for people, never for checks.

## 8. Jobs, lanes, costs

- Job types: `scene.import` (lane `scene`), `physical.inspect`, `physical.render` (with `purpose`: `"draft"`, `"preview"` for material previews, `"sun-preview"` for the sun slider), `physical.deliver` (lane `physical`, one at a time: one Mitsuba worker per machine), `ai.photo` (lane `render`, paid), `ai.deliver` (paid, only from `deliveryVersion`).
- Restart (M6): `physical.inspect` and `physical.render` left open by a restart are queued again once with the same payload; every other type, `physical.deliver` included, fails as today.
- Stand-in worker: `RENDERISM_PHYSICAL_STUB=1` (M6) answers render requests without Python; browser tests use it.
- Artifact kinds: `scene_revision` (M1), `inspection` (M9), `material_preview` (M11), `sun_preview` (M12), `physical_draft` (M14), and `render` with `meta.route = "photographic"` and `meta.source` = the physical draft for AI output (H3), so versions, Deliver and the zip keep working.
- Project folders (`PROJECT_SUBDIRS`): `scenes` (M1), `physical` (M6: `.attempt-<id>/` while the worker writes, `<id>/` once complete, until the caller moves it), `passes` (exists; M9 writes `passes/<cameraKey>/`), `drafts` (M14).
- Input kinds: `evidence` (an original export linked to one view, M10), `environment` (an HDRI, M12).
- Tables added by migrations (each through `add-migration`, so these issues run one after the other): model views (M2), `camera_proposals` (M8), `view_confirmations` (M10), `material_overlays` (M11), `lighting` (M12, also holding M13's lights and exposure and white balance per view), `light_proposals` (H2), entourage placements (H1), `views.approved_recipe_key` (M16), `projects.image_route_acknowledged_at` (M18).
- Named functions other issues call: `requireConfirmedView` and `confirmView` (M10; only the architect's route calls `confirmView`), `applyLighting` (M12), `pickAt` and `readPasses` (M9), `modelViewState` (M17).
- Physical work costs no money and has no ledger row; its compute time, peak memory and variant are recorded on the artifact. AI work follows the existing rules: estimate first, `checkBudget`, `addCost`, `PAID_TOOLS`.
- Every job is cancellable, writes into a private attempt folder and publishes only if its inputs (scene revision, view, keys) are still current; a late result after deletion or a change is discarded.

## 9. Agent and interface

- The agent drives the route through tools; every tool has a control in the interface so the architect can do the same by hand, and the result is the same record (`agent-first`, not `agent-only`).
- New tools are added to `TOOL_NAMES` with descriptions written as instructions the agent can act on; paid ones to `PAID_TOOLS`.
- Interface work follows `.claude/rules/brand.md` and `.claude/rules/web-ui.md`; criteria about the look are marked "(review)" and are checked in the running app, never by a test (rule 11).
- No 3D software on the user's machine: the interactive 3D view in the browser (M8) is drawn with three.js from a GLB that the app derives from the scene contract; it is a viewer for placing cameras and assets, never a second source of geometry.

## 10. Fixtures

- `evals/fixtures/modern-house/modern-house-furnished.skp` (exists).
- Generated fixtures are built in the tests (small meshes from code; small FBX files written by a generator script committed under `packages/fbx/test/fixtures/`, with the script that made them; the Rust worker's own tests use the same files).
- The owner's real files (Archicad exports with their original PNG and a measured distance, client projects) live in `evals/local/models/<name>/` with a `model.json` describing them (format in M20), never in git.
- A test that needs the real Mitsuba worker or the Rust worker and cannot find it skips itself with a reason (testing rule).

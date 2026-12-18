# The physical renderer

The model route draws with [Mitsuba 3](https://www.mitsuba-renderer.org) 3.9.1, which runs in a Python process of its own (`workers/mitsuba`). `packages/physical` starts it, checks what it is asked for and what comes back. Why Mitsuba: `decisions/0002-mitsuba-not-blender.md`.

## Setup

Once per machine (Python 3.13 and [uv](https://docs.astral.sh/uv/); about 190 MB):

```
cd workers/mitsuba && uv sync --frozen
```

Versions are pinned in `pyproject.toml` and `uv.lock`: `mitsuba` 3.9.1 and its `drjit` 1.5.0 (BSD), `numpy` 2.5.5 (BSD), `jsonschema` 4.26.0 (MIT). Without this environment a render fails and says so, and the tests that need it skip themselves. Those tests are in `packages/physical/test` only; everything else uses the stand-in (below).

The worker's own messages are in `data/run/mitsuba.log`.

## Which variant it runs on

The worker takes the first of these that starts, once per process, and names it in every result:

1. `metal_ad_rgb`: the GPU of a Mac.
2. `llvm_ad_rgb`: the processor, through the LLVM library; skipped where LLVM is not installed.
3. `scalar_rgb`: the processor, always there, many times slower.

`RENDERISM_MITSUBA_VARIANT` set to one of these names uses that one and tries no other. Any other name is refused before a process starts.

## Asking for a render

`renderToFolder(projectId, request, signal, { timeoutMs })` (fields: `packages/physical/src/schema.ts`; what goes over the socket: `contracts/worker/mitsuba-request.schema.json`).

- `integrator: "path"` is lit by the request's environment and makes `beauty`; `"aov"` makes only what each pixel sees first. Both make the passes named in `aovs`.
- The result is in `physical/<id>/`: `passes.json`, one raw little-endian file per pass, and `beauty.png` for people. It belongs to the caller, who moves it where it is kept or removes it. While the worker writes, the folder is `physical/.attempt-<id>/`; a failed or canceled render leaves nothing, and what a crash of the app leaves is removed at its next start.
- The long edge is at most 1400 px. The limit is in the schema, so the worker refuses more too.
- A render has 300 s. Mitsuba cannot be interrupted, so a timeout or a cancel ends the process and the next request starts a new one. Many samples need a longer `timeoutMs` (see the times below).
- The samples are drawn in rounds that fit in memory (64 per pixel at 1400 × 934) and averaged, so memory does not grow with `spp`; in one round, 4096 samples per pixel did not fit in 24 GB. Each round is a power of two: on Metal, 43 samples per pixel take three times as long per sample as 64.

| Pass | Content |
|---|---|
| `beauty` | Linear RGB, float32. The environment is the background |
| `depth` | Metres along the camera's forward axis; 0 on the background |
| `normal` | Shading normal, world space. It points out of the front also on the back of a face, except that a smooth one which points away from the viewer near a silhouette is bent back a little, until it can be seen |
| `albedo` | Base colour without light, linear RGB |
| `shape` | The place in `shapes` + 1; 0 on the background |

All but `beauty` are averaged over a pixel's samples, the background counting as 0, so at an edge they are blends; exact IDs come with M9. `shapes` gives, per shape, the occurrence (its index in `scene.json`) and the materials on the front and the back (null for none).

## The camera

`workers/mitsuba/camera.py` is the only conversion. World: right-handed, Z up, metres. Pixels: origin at the top left, the centre of pixel (i, j) at (i + 0.5, j + 0.5).

- `look_at` from `position`, `target` and `up`.
- Perspective: `fovDeg` across the width (`horizontal`) or the height (`vertical`). `shift` moves the principal point to (W/2 + x·W, H/2 + y·H); Mitsuba's `principal_point_offset_x` and `_y` are the negative of it.
- Parallel: Mitsuba's frame is 2 units wide, so it is scaled by half the frame's width in metres, `heightM` × W / H / 2.
- Depth comes from the mean position of what is hit, not from Mitsuba's own `depth`, which is the distance along the ray.
- Nothing nearer than 1 cm is drawn; the far limit (4,000 km) is beyond any coordinate a scene may have.

Proved by a sphere of 1 cm radius, whose centre has to land within 0.5 px and 1 mm (`packages/physical/test/mitsuba-camera.test.ts`):

| Case | Frame | Camera | Point | Pixel | Depth |
|---|---|---|---|---|---|
| Perspective | 800 × 400 | at (0,0,0) looking at (0,1,0), up (0,0,1), 90° vertical | (1, 2, 1) | (500, 100) | 2 m |
| Shifted | 800 × 400 | the same, shift [0.125, −0.125] | (1, 2, 1) | (600, 50) | 2 m |
| Rolled portrait | 400 × 800 | at (0,0,0) looking at (0,1,0), up (1,0,0), 90° vertical | (0.5, 2, −0.5) | (300, 300) | 2 m |
| Parallel | 800 × 400 | at (0,−10,0) looking at (0,0,0), up (0,0,1), height 4 m | (1, 0, 1) | (500, 100) | 10 m |

## The scene

`workers/mitsuba/scene.py` loads `scenes/<revision>/`, which the client has checked once with `readScene`. The last 2 revisions stay loaded.

- Positions are put in the world per occurrence; nothing is instanced. Each shape is one occurrence with one pair of (front, back) materials.
- The back of a two-sided face is not a second surface: its material is the back of the front's. In a mirrored occurrence the triangles' corners are reversed, so that a front stays the front.
- Smooth normals change the light, never the side that is seen. Mitsuba takes the side from the mesh's normal, and near a silhouette a smooth one points away from a viewer who sees the front. So every mesh is flat, and a part with smooth normals has them in a mesh attribute that Mitsuba's `normalmap` bends the light with. Normals that are the triangles' own are left out.
- A material is its base colour or its texture (v = 0 at the bottom of the picture, repeated, bilinear). A face without a material is light grey.
- Every occurrence is drawn, hidden ones too: what a view hides comes with its visibility (M7, M9). Opacity, tint and the rest of a material come with M11. A back drawn with a texture uses the UVs of the front.
- On Metal and LLVM, Mitsuba numbers the shapes of all loaded scenes together, so its own shape index depends on what was loaded before. `render.py` turns it into the place in this scene.

## The stand-in

`RENDERISM_PHYSICAL_STUB=1` answers `renderToFolder` without Python or Mitsuba, for browser tests and every test that needs no real light. Each occurrence is drawn as its bounding box in flat shades of its first material. It always writes `beauty`, `beauty.png`, `occurrence` and `material` beside the requested passes, its `variant` is `stand-in`, and equal requests give equal bytes. As the other stand-ins, it refuses to run next to a real API key.

## Measured

On the owner's Apple M2 (8 cores, 24 GB), 2026-12-18, with `node packages/physical/scripts/measure.ts`: a generated scene of 200,000 triangles in 1,500 occurrences, 1400 × 934, path tracing to 8 bounces, 64 samples per pixel, gaussian filter. The machine was running other test suites throughout, at one-minute load averages of 6 to 186 on its 8 cores, so these are not the times of an idle one. Four runs on Metal and three on the processor; the last run of both, then the range of all:

| | `metal_ad_rgb` | range | `scalar_rgb` | range |
|---|---|---|---|---|
| Cold start, to the first answer | 0.4 s | 0.4–1.4 s | 0.7 s | 0.7–1.5 s |
| Load of the scene | 0.6 s | 0.6–2.1 s | 0.8 s | 0.8–2.3 s |
| Render, first | 7.5 s | 7.5–10.8 s | 95 s | 95–193 s |
| Render, second (scene still loaded) | 8.0 s | 8.0–11.3 s | 143 s | 76–202 s |
| Load average at the end of the second render | 7 | 7–115 | 89 | |

The processor variant competes with everything else for the cores and suffers most; the GPU variant hardly changes.

- Smooth normals cost time. The same scene with every tower smooth takes about twice as long on Metal (10 s against 5.5 s at 32 samples per pixel) and a fifth longer on the processor variant than with the normals on the mesh, which showed the wrong side near silhouettes. Parts without smooth normals are not slower.
- 4096 samples per pixel at 1400 × 934 of a single box, path tracing to 4 bounces, on Metal: 115 s (load average 153), 291 MB of memory beside what the GPU holds.
- 64 samples per pixel of `depth`, `normal`, `albedo` and `shape` at 1400 × 934 on Metal: 1.8 s with the box filter, 6.4 s with the gaussian one.

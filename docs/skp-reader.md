# Reader for SketchUp files (S1, issue #29)

Decision, 2026-12-12. Tested on `evals/fixtures/modern-house/modern-house-furnished.skp` (SketchUp 2026, format 26.2.0, 4.9 MB) on this Mac (Apple Silicon, Node 24.22, Blender 5.3.1). Every count, Blender figure and overlay here can be repeated for free with `spikes/skp/run.sh`, which prints them and writes the overlays to `spikes/skp/work/out/overlay/` under the names used in `docs/skp-reader/` (`DOCS=1` copies them there; `FIT=1` adds the field-of-view fit). Times and peak memory are printed too, but vary with the machine's load.

## Decision

| | Route |
|---|---|
| **Chosen** | **OpenSKP 1.8.0, its TypeScript package** (npm `openskp`, built from commit `fe47a09`), run by the app in a separate Node process. It writes a textured `.glb` in metres, Y-up, that Blender 5.3's own glTF importer opens; the saved scenes come from its parsed model. |
| **Fallback** | **skppy 0.10.0** (pure Python and NumPy, commit `cdefeb7`), in its own Python 3.13 environment, run with `python -I`. An independent implementation of the format, so a file OpenSKP misreads is unlikely to be misread the same way. It has no glTF writer; `spikes/skp/probe_skppy.py` shows the flattening needed (about 50 lines). |
| Not needed | Trimble's SketchUp C SDK. Both open readers read the fixture's geometry, materials and scene, and OpenSKP gives everything the acceptance criteria ask for, so the SDK route was not described further, and nothing was registered for or downloaded. It stays the last resort named in `PLAN.md`. |

Why OpenSKP: it reads everything skppy reads about geometry, and more of what matters for consistent renders (each face's back material, SketchUp's own "hide" on faces and placements, colorized textures), writes `.glb` itself, keeps instancing when asked, and is faster. Why its TypeScript package rather than its Python one: the two are the same project at the same commit and gave the same counts and the same overlay (table below); the TypeScript one installs with the rest of the app, has three small pure-JavaScript dependencies and no install scripts, writes metres where the Python one writes millimetres, and needs no Python environment on the owner's machine. The Python package stays a drop-in alternative if the TypeScript one shows a fault.

## What each reader read from the fixture

Counts from `spikes/skp/probe_openskp_ts.mjs`, `probe_openskp.py` and `probe_skppy.py`; Blender figures from `blender_view.py`. Times were taken while the machine was heavily loaded by other work (load average up to 130) and vary between runs; the lowest run is given.

| What | OpenSKP 1.8.0, TypeScript (chosen) | OpenSKP 1.8.0, Python | skppy 0.10.0 (fallback) |
|---|---|---|---|
| Format, units | `{26.2.0}`, "Meter" | `{26.2.0}`, "Meter" | `{26.2.0}`, `LengthUnit` 4 (metres). Internal unit is the inch in all three |
| Component definitions | 365 (222 of them groups) | 365 (143 components, 222 groups, 0 images) | 365 |
| Instance records | 630 (97 at the top level) | 630 | 630 (295 groups, 335 components) |
| Placements when expanded, nesting depth | 1439 (1440 nodes with the root), 8 | 1439, 8 | 1439, 8 |
| Transforms | 4x4 per placement; 69 mirrored and 82 scaled placements, all placed right (overlay) | same | same matrices (`w` = 1 everywhere) |
| Faces | 32,683 | 32,683 | 32,683 |
| Triangles placed | 203,385: both sides where they are painted differently, and 11,458 back copies of unpainted faces | 203,556 of the same kinds; the probe also prints 192,098 without the back copies of unpainted faces, and 143,866 front sides only | 144,060, one side per face |
| Materials, textured | 27, 16 | 27, 16 | 27, 16 |
| Tags and visibility | Layer0, 1st floor, 2nd floor, roof; all visible | same | same |
| Tags on faces and placements | 106 placements carry their own tag, 524 inherit; 539 faces in 5 definitions carry their own tag (3 definitions mix tags) | same | 539 faces with their own tag |
| Face materials | front on 20,265 faces, back on 11,407, neither on 11,723 (these take the placement's paint: 172 painted placements) | same | same counts, but a mesh gets one material per face: front first, so the 617 faces painted differently on each side lose their back paint |
| Texture coordinates | computed per face, including 1,826 faces with positioned (pinned) textures | same | same, including the pinned ones |
| Texture size | tile size in inches per material (siding 38.3 in = 0.97 m) and the image itself (pixel size readable: 225 to 2134 px wide) | same | same (`x_scale`, `y_scale`) |
| Colorized textures (3 materials) | tinted only with an image codec passed in; without one, JPEG ones keep their source image and a tint factor (one warning) | baked with Pillow | colour only, no tint |
| Hidden geometry | 1 hidden face, 0 hidden placements; hidden ones left out of the `.glb` unless asked | same | not read for faces or placements (only edges, text, dimensions); the hidden face is drawn |
| Saved scenes | 1, "Scene 1": eye (992.3, -346.3, 169.1) in, target (269.7, 292.5, 112.4) in, up (-0.044, 0.039, 0.998), 35°, perspective, no hidden tags, all "use" flags on | same | same values, plus `fov_is_height` = true and aspect ratio 0 (follows the window) |
| Current view | same camera as Scene 1 | same | same |
| Sun and shadows | **not read** | **not read** | read: latitude 40.018309, longitude -105.242139, time 8 Nov 2016 13:30 (raw 1478611800, taken as local time as SketchUp stores it; SketchUp's default), UTC-7, no daylight saving, north (0, 1, 0), shadows on, light 80, dark 45, city "Boulder (CO)", "USA" |
| Geo-location | `GeoReference` attributes: latitude 40.018309, longitude -105.242139, north angle 0.156°, `UsesGeoReferencing` false | same | from the shadow settings above |
| V-Ray settings | model attributes: render options (26 plug-ins: output 800 x 600, physical camera 40 mm f/8 1/300 s ISO 100, sun and sky) and sun light | same | not found |
| `.glb` | 15.0 MB, one mesh object of 1640 parts; or 8.4 MB with instancing kept (1440 nodes, 280 shared meshes) | 12.9 MB, 1640 objects, **in millimetres** | none; the spike's own writer gives 5.7 MB |
| Opened in Blender 5.3.1 | yes: 203,357 triangles, 39 materials, 20 with an image texture, 15 images (225 x 225 to 2134 x 425), bounds 13.416 x 20.444 x 7.047 m; instanced file: 1111 objects, same triangles and bounds | yes (the spike wraps the file in a node scaled by 0.001): 203,501 triangles, 20 textured materials, same bounds | yes: 144,060 triangles, 15 textured materials, same bounds |
| Overlay on thumbnail (edge correlation) | 0.844 (instanced: 0.844) | 0.846 | 0.825 |
| Time (parse, scene, `.glb`) | 1.6 s, 2.2 s, under 0.1 s; instanced 5 s | 0.7 s, 3.3 s, 3.9 s | 1.0 s parse; the spike's pure-Python flattening 33 s at best, up to 9 minutes when the machine was most loaded |
| Peak memory | 620 to 720 MB | 374 to 397 MB | 286 to 328 MB |

What the fixture's description in the issue predicted, and was found: format 26.2.0; 31 material folders of which four are tag colours, so 27 materials; 16 with a texture; tags "1st floor", "2nd floor", "roof" (plus the default Layer0); one scene, "Scene 1"; V-Ray sun, sky and physical camera.

## Geometry check: the saved camera against the file's own thumbnail

`spikes/skp/blender_view.py` imports the `.glb` with Blender's glTF importer and renders it (Workbench, textures on) from Scene 1's camera as the reader reports it: eye, target and up converted from inches, the 35° taken as the vertical angle. `make_overlay.py` draws the render's edges in red over `meta/model_thumbnail.png` from the container.

![OpenSKP .glb from Scene 1's camera over the thumbnail](skp-reader/overlay-openskp-ts.jpg)

![skppy .glb from Scene 1's camera over the thumbnail](skp-reader/overlay-skppy.jpg)

The edges of the roof slab, the balcony, the window mullions, the terrace and the wood cladding fall on the thumbnail's lines. Differences are style only: the thumbnail has SketchUp's edges, shadows and sky; the render has none.

How tight the match is (`fit_thumbnail.py`, run with `FIT=1`): from a wide render at the same eye and target, the thumbnail was compared with centre crops for every square field of view from 25° to 50° in 0.5° steps and shifts of up to ±6 thumbnail pixels. The best match is exactly 35.0° with no shift (correlation 0.842); 34.5° gives 0.792 and 35.5° 0.748. So the reader's position, direction, up vector and angle are right, and SketchUp draws the 256 x 256 thumbnail as a square view at the saved angle. A square cannot tell a vertical angle from a horizontal one; that the angle is vertical in this file comes from skppy's reading of the flag (`fov_is_height` = true).

## For the chosen reader: scene cameras, texture size, sun

| | Available from OpenSKP? | What will be done |
|---|---|---|
| **Scene cameras** | **Yes.** Every saved scene with name, eye, target, up, field of view, perspective or parallel (with its visible height), hidden tags, hidden entities and which properties the scene stores; also the view the file was saved with. **Not read:** whether the angle is vertical or horizontal, and a fixed aspect ratio. | Take the angle as vertical, SketchUp's default and what skppy reads for this file (the overlay confirms the angle itself to 0.5°, but a square thumbnail cannot show which way it is measured). The frame's shape is Renderism's choice (the file records none), and with the vertical angle fixed a wider frame shows more at the sides, as SketchUp does. If a file ever sets the angle as horizontal, skppy reads that flag (`fov_is_height`); add it then, with that file as the test. |
| **Texture size** | **Yes.** Each material's tile size in inches (real size of one repeat), the image itself, and texture coordinates per face, including pinned textures. The images in this file are small (225 to 2134 px wide). **Approximate:** projected textures (terrain drapes) use the face's own plane. | Use as read: the `.glb` already maps textures at real size. Colorized textures (3 materials here) need an image codec passed to the export, or their tint applied separately; decided in #32: `sharp`, which the app already has, decodes them for OpenSKP (`packages/skp/src/model/tint.ts`). |
| **Sun settings** | **No.** OpenSKP does not read SketchUp's shadow settings (date and time, time zone, shadows on or off). It does give the location (`GeoReference`) and V-Ray's sun and sky through the model's attributes. | The light of a render stays a decision of the brief, per group (exterior, interior), as it is for image views. The fixture's values are SketchUp's defaults (Boulder, Colorado; 8 November, 13:30; not geo-located), so they say nothing about the design. If the owner wants a file's own sun, skppy reads the whole block (shown above); that becomes its own issue, with a file whose sun was set on purpose. |

## What OpenSKP does not give, and what #32 has to handle

- **Tags in the `.glb`.** The flat `.glb` has no tags and no hierarchy (one object). The instanced one has the hierarchy (1440 nodes) but no tag on its nodes. The tags are in the scene tree that `buildInstancedScene` returns (each node's own and effective tag), so #32 has to carry that tree beside the `.glb`, or build the Blender scene from it. Tag visibility is not applied by the export: everything is included, whatever is hidden.
- **Faces with their own tag.** A placement's tag is resolved, but a definition whose faces sit on different tags (3 in the fixture) is one mesh; such faces cannot be hidden per tag without splitting it.
- **Back sides** come as separate triangles with their own material, and unpainted faces get a back copy in the style's back colour. Right for appearance, but triangle counts include them, and a material mask must treat the two sides of a face as one surface.
- **Millimetres** in the Python package's `.glb` (its documented contract); the spike wraps the scene in a node scaled by 0.001. The TypeScript package writes metres.
- **Memory**: 620 to 720 MB peak for a 4.9 MB file in the TypeScript package. A large office model could need several gigabytes; run it in its own process with a memory cap and a timeout, and prefer the instanced export.
- **Texture file names** keep the author's folder paths, which can include their user name. Do not show them in the app.
- **Files saved before SketchUp 2021** (a different container) are claimed by both readers but **untested**: no such file was available.
- Python package only: the export writes `model_metadata.json` and `model_thumbnail.png` next to the `.glb`, so its output folder must be inside the project folder.

## Installation and pinning

For #32 (TypeScript package, chosen):

- Add `openskp` at exactly `1.8.0` to the package that runs the import, with `earcut` 3.2.4, `fflate` 0.8.4 and `flatbuffers` 25.9.23 as the lockfile resolves them. Integrity hashes are in `spikes/skp/node/package-lock.json` (`openskp-1.8.0.tgz`: `sha512-ALBGwRR4D0gxjn8ymAjYsRFjWtBzazhThvUaT19UMSGhtEfq1v7EK7JXRAEovEOVkiEkMWDXtocbVHIgQ+Ysmw==`). None of the four has install scripts; keep them off the `allowBuilds` list.
- Run the reader in a child process (not in the web server, not inside Blender) with a timeout and a memory cap, on a copy of the upload inside the project folder. It reads the bytes it is given; it does not touch the network.
- Upgrades: read the diff between the pinned tag and the new one, rerun `spikes/skp/run.sh`, and compare the counts in this document before changing the pin.

Fallback (skppy), when needed:

- A Python 3.13 environment of its own (`uv venv`), installed with `uv pip install --no-deps --require-hashes --only-binary :all: -r requirements.txt`, from a requirements file like `spikes/skp/requirements.txt` (skppy needs only `numpy`). Run with `python -I`. Never in Blender's Python.

## Versions read, and how

| Package | Version | Source read | What was installed |
|---|---|---|---|
| OpenSKP, TypeScript | 1.8.0 | Tag `v1.8.0`, commit `fe47a09662e7847621a5752e514fe03f1b692d8a` (2026-12-04). npm tarball `gitHead` is the same commit. | `spikes/skp/node/node_modules` via `npm ci --ignore-scripts`; contents identical to the tarball that was scanned |
| OpenSKP, Python | 1.8.0 | Same commit. Wheel `openskp-1.8.0-py3-none-any.whl`, sha256 `33bfb1c4…f034`: its `openskp/` folder is byte-identical to `packages/python/src/openskp` at the tag | `spikes/skp/.venv` |
| skppy | 0.10.0 | Tag `v0.10.0`, commit `cdefeb76fed34d1533444fa30464730ad9da2bf6` (2026-08-23). Wheel sha256 `23c06cd9…e458`: identical to `skppy/` at the tag apart from the generated `_version.py` | `spikes/skp/.venv` |
| Dependencies | earcut 3.2.4, fflate 0.8.4, flatbuffers 25.9.23 (npm); numpy 2.5.5, trimesh 5.2.5, shapely 2.2.0, defusedxml 0.7.1, mapbox-earcut 2.1.0, pillow 13.0.0 (Python) | Pure-code packages scanned (below). The compiled wheels (numpy, shapely, pillow, mapbox-earcut) were pinned by hash, not read; the chosen TypeScript route needs none of them, so #32 brings in only the four pure-JavaScript npm packages (openskp, earcut, fflate, flatbuffers). | as above |

How the code was read: the parts this decision relies on were read (OpenSKP's model types, `buildScene`, `buildInstancedScene`, `toGLB`, its file access in `node-builtins.ts`, the Python package's model, scene and `.glb` export; skppy's loader, model, camera, scene graph, mesh preparation and triangulation). The rest of each package (OpenSKP about 45,000 lines of Python and 1 MB of built JavaScript, skppy 28,000 lines, trimesh 57,000 lines) was searched for network access, process launching, `eval`/`exec`/`new Function`, native calls, deserialisation and import-time side effects. Found, and judged harmless: OpenSKP's `dataset build` command starts copies of itself as worker processes (not used here); its code generator writes Python source but never runs it; trimesh has a deprecated `eval_cached` method and a web resolver that needs `httpx` (not installed), neither called; fflate can use worker threads for its asynchronous functions. Nothing runs at install time (wheels and tarballs only, no `.pth` files, no npm scripts). The fixture was parsed from a copy in `spikes/skp/work/fixture/`, with Python in isolated mode.

## Licences

OpenSKP and skppy: MIT. The npm dependencies: ISC (earcut), MIT (fflate), Apache-2.0 (flatbuffers).

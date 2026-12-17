# Renderism — plan (version 3, 2026-12-17)

## 1. Direction

Renderism turns a building design into photographs of it that an architect can rely on. **Accuracy comes first**: the same geometry, camera, openings and materials in every view. Then photographic realism.

| Decision | What it means |
|---|---|
| **Two routes** | The **model route** reads a SketchUp (`.skp`) or Archicad (`.fbx`) file, rebuilds the 3D scene and renders it physically; it is the accurate path. The **image route** renders from exported views; it stays available and says plainly what it cannot promise (it guesses geometry from pixels, and colour can drift between views). |
| **Headless, light libraries** | No modelling program and no Blender on the model route. Mitsuba 3 renders; OpenSKP and skppy read SketchUp; ufbx reads FBX. Blender is removed once nothing uses it (M19). |
| **Fidelity before any AI request** | The 3D scene is rebuilt from the file and each view is confirmed by the architect against their own export and a measured distance, before anything is sent to an image model. |
| **Physical first, photograph second** | Phase 1 makes accurate physical renders. Phase 2 lets the AI turn a confirmed physical render into a photograph: **geometry locked, looks free**, and the result is checked against the render's passes. |
| **What is missing goes into the scene** | Trees, cars, people and props are placed in the 3D scene, from a CC0 library or the architect's own models, and confirmed by the architect before they are rendered. The AI never invents them. |
| **Small while working, large on request** | Every render is working size (about 1400 px wide). 4K is made only on the user's click: natively for a physical render; for an AI view, the approved image is enlarged and checked against native 4K passes. |
| **Apple silicon first** | Mitsuba's Metal variant on the owner's machine; other platforms later behind the same setting. |
| **Exterior and interior are independent** | A project may be exteriors only, interiors only, or both. Each group has its own look and renders. |
| **The owner signs off quality** | On a fixed benchmark. Automatic checks filter; they do not decide. |
| **Work is done issue by issue, test-first** | `/implement-issue` (see `CLAUDE.md`). Reasons for the main choices are recorded in [decisions/](decisions/). |
| **Parked** | Video, the tour website, floor plans, other formats, the Archicad add-on, modelling buildings for the architect. |

Earlier plans: [archive/PLAN-v1.md](archive/PLAN-v1.md), [archive/PLAN-v2.md](archive/PLAN-v2.md) (the image route as the main path).

## 2. How a render is made on the model route

The shared definitions (scene contract, coordinates, keys, passes, findings) are in [architecture/model-route.md](architecture/model-route.md).

1. **Read.** The file is read into one scene contract (`scene.json` and `scene.bin`, metres, Z up), with an audit of what it holds and lacks.
2. **Frame.** Each view is a saved scene of the file or a camera placed in a 3D view of the model, with the assistant's proposals.
3. **Confirm.** Mitsuba draws an inspection image and passes (depth, normals, which object and material each pixel shows). The architect confirms the view against their own export, landmarks and a measured distance.
4. **Physical draft.** Materials from the file with the architect's overrides; sun, sky and interior light; a physical render at working size, checked against an independent projection of the scene (missing, added or moved elements and openings).
5. **Photographic pass.** The AI turns the confirmed draft into a photograph. The geometry lock compares its output with the passes and repairs what moved; the same material is compared across views; a finish adds grain and tone without moving anything.
6. **Deliver.** Native 4K for a physical render; for an AI view, the approved image enlarged and checked at 4K.

## 3. Milestones

Issue numbers are those in `ljakupi/renderism`; each issue is a specification.

### 5 · Model route: physical (Phase 1)

| ID | Issue | Result |
|---|---|---|
| M1 | #150 | One scene contract for every model file, with schemas the workers check |
| M2 | #151 | Model views know their source and what a change makes stale |
| M3 | #152 | SketchUp files into the scene contract |
| M4 | #153 | Archicad FBX files into the scene contract |
| M5 | #154 | One audit of what the model holds, for both formats |
| M6 | #155 | The Mitsuba worker |
| M7 | #156 | Camera and visibility of a model view |
| M8 | #37 | Place a camera in a 3D view; the assistant proposes cameras |
| M9 | #33 | Inspection image and passes |
| M10 | #157 | Confirm a view against the original export and a measured distance |
| M11 | #34 | Physical materials from the file, with overrides |
| M12 | #116 | Sun, sky and environment light |
| M13 | #158 | Interior light |
| M14 | #159 | A physical draft at working size |
| M15 | #35 | Structural checks against the scene |
| M16 | #160 | Approve a draft and deliver it at native 4K |
| M17 | #161 | The assistant runs the model route |
| M18 | #162 | Two routes in the app; the image route says what it cannot promise |
| M19 | #163 | Remove Blender |
| M20 | #164 | Real files: SketchUp versions and Archicad export settings |
| M21 | #169 | Image helpers, AI clients and image checks in packages of their own |

### 6 · Model route: photographic (Phase 2)

| ID | Issue | Result |
|---|---|---|
| H1 | #18 | Entourage in the scene: a CC0 library and the architect's own models |
| H2 | #13 | A photographic look for each group, from references |
| H3 | #40 | The AI photographic pass, with a look sample per group |
| H4 | #165 | Geometry lock: check AI output against the passes, and repair it |
| H5 | #166 | The same material looks the same in every view |
| H6 | #15 | Photographic finish without moving anything |
| H7 | #17 | Realism critic, each finding sent to the stage that fixes it |
| H8 | #167 | Fit a material to a reference by differentiable rendering |
| H9 | #14 | 4K of a photographic view, checked against native 4K passes |
| H10 | #38 | Benchmark: physical against photographic, on held-out buildings |

### Earlier milestones

Milestones 0 to 4 keep their open issues. The image-route issues (#9, #10, #11, #12, #16, #19, #20, #21, #23, #25, #26, #27) continue at lower priority than the model route; the workflow follow-ups stay in milestone 4. #36 (screenshots plus a file) was closed: the model route reads the file itself.

## 4. Order of work

Computed from each issue's "Depends on". Issues in one wave can run in parallel, except that issues adding a migration, or touching the same files, run one after the other.

1. M1, M21
2. M2, M3, M4, M6
3. M5, M7
4. M9
5. M8, M10, M11, M12, M18
6. M13
7. M14
8. M15, H1, H2
9. M16, M20, H3
10. M17, H4, H8
11. M19, H5, H6
12. H7, H9
13. H10

Phase 1 does not have to run end to end before Phase 2 starts; each issue states what it needs.

## 5. Risks

| Risk | Answer |
|---|---|
| A SketchUp version or Archicad export setting the readers do not handle | Real files from the owner (M20); every gap reported to the architect in plain words; the image route stays available |
| Mitsuba is slow on large interiors | Working size while iterating; renders measured on the owner's machine (M14); jobs run in the background |
| The AI moves geometry | The geometry lock checks every AI render against the passes and repairs it (H4); a view that fails keeps its physical render |
| Materials read from files lack physical detail | Overrides by the architect (M11) and fitting to a reference (H8) |
| The photographic pass does not beat the physical render | Measured on held-out buildings (H10) and signed off by the owner |
| Third-party readers are small projects | Pinned versions, code read before install, our own tests on fixtures |

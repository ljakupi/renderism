# Renderism — plan (version 2, 2026-12-12)

## 1. Direction

Renderism turns a building design into photographs of it. Until that is mastered, nothing else is built.

| Decision | What it means |
|---|---|
| **Static renders first** | Video and the tour website are parked. They return once the stills are signed off. |
| **Photographic, not "a good render"** | A render that reads as computer-made is a failure, whatever its resolution. This is the first priority. |
| **Two kinds of input from the start** | Images of a finished design (screenshots or exports from SketchUp, ArchiCAD, Revit and the like), and SketchUp files (`.skp`), whose materials and saved scenes are read directly. |
| **No SketchUp on the computer that runs Renderism** | The tool opens `.skp` files by itself. |
| **Small while working, large on request** | Every render is made at working size (about 1400 px wide). The 4K version is made only when the user presses "Download 4K". |
| **The owner signs off quality** | On a fixed benchmark set. An automatic judge filters first; it does not decide. |
| **Exterior and interior are independent** | A project may be exteriors only, interiors only (one apartment in a building), or both. Each group has its own brief, look approval and renders; neither waits for the other. |
| **Work is done issue by issue, test-first** | Each GitHub issue is a specification with acceptance criteria. One agent writes failing tests from them, a different agent implements against those tests without changing them, and independent reviewers check acceptance, security and code quality, each issue in its own branch and pull request (`/implement-issue`, see `CLAUDE.md`). |
| **One look, set once** | Blueprint blue, canary yellow and neutral grey; one typeface; thin-line icons; a project screen laid out like a design tool (phases across the top, tools on the left, floating panels). Written down in `.claude/rules/brand.md` and shown on the page `/brand`. Agents build inside it; changing it is the owner's decision. |
| **No checks on GitHub for now** | One developer. The gate is the type check and the unit tests run locally before each pull request. |

The first plan (model building from floor plans, materials library, video, tour) is kept in [archive/PLAN-v1.md](archive/PLAN-v1.md). Its sections on parked work stay valid as a starting point for later.

## 2. How a render is made today

The user uploads views of the design and, optionally, style references. No 3D model is built: an exported view already has exact geometry and camera.

1. **View map.** The agent works out where each camera stands and lists every element that more than one view shows (facades, neighbouring buildings, boundary walls, ground surfaces, trees, vehicles), with its position in each frame.
2. **Render brief.** A *scene* part gives one definite appearance to every visible element, including the site. A *look* part describes the photograph. Every render request includes both, plus fixed rules: the source view is the only source of geometry, plain surfaces stay plain, and trees, cars and furniture drawn by the modelling program are stand-ins that become the real thing in the same place.
3. **Hero first.** The view with the most shared elements is rendered and checked against its source, with up to two correction rounds. A structure check (edge similarity and a colour-region test) points the agent at suspect parts of the frame.
4. **Reference crops.** The other views get crops of each shared element cut from the accepted hero: materials and whole objects. Whole renders of another view are never passed, because the image model copies their camera.
5. **Cross-view comparison.** The agent puts each shared element from the chosen renders side by side and re-renders the view that departs, up to two rounds. What remains is reported as a note on the render.
6. **Delivery.** "Download 4K" upscales the chosen render once, stores it and downloads it.

The time and cost of a run are to be measured again from scratch (C1). Open faults: renders read as renders, the surroundings beyond the plot are invented per view, colour can drift between views, and the camera occasionally moves, and a render that goes through several correction rounds starts to look over-processed.

## 3. What has to become true

**Photographic.** The render request describes a building. It has to describe a *photograph*: camera, lens, exposure, one light source, weather on the materials, reflections that show something, air between near and far. What makes an image read as computer-made is mostly absence: no wear, no dirt, no grain, light from nowhere, glass reflecting nothing.

**Correct and consistent.** Nothing moves, nothing is invented, and the same wall is the same wall from every side. Today this rests on the agent's eyes; it needs deterministic checks beside them.

**True to the file.** With a SketchUp file the tool knows what each surface is made of, where the saved cameras stand and which pixels belong to which material. Renders then follow the file, and consistency can be measured per material.

## 4. What the research found

### 4.1 A walkthrough workflow we take ideas from

The video "I create an Interactive Architecture Walkthrough using AI" (The Architecture Grind) connects an agent to a Revit model and to image and video generators. Consistency comes from the model, not from wording.

| Idea | In Renderism |
|---|---|
| A detailed model with materials, assets and site is the base of consistency | SketchUp milestone: views, materials and masks come from the file |
| The agent reads the model first and confirms it has what it needs | Model audit before rendering (S3) |
| Views are set in the modelling program; a shot list in walkthrough order | Saved scenes become the shot list (W1); where a file has too few, the agent proposes cameras (S9) |
| A small sample first, to settle accuracy, materials and style | Look lock on two to four views before the batch (W2) |
| Exterior look first, interiors after | Not taken over as an order. That example was a whole house; here exterior and interior are independent, each with its own look approval (W2, Q8) |
| Low quality while iterating, highest quality only after approval | Already the rule; the final pass itself gets tested (Q6) |
| Approve each still, redo single images | Per-view review state (W3) |
| Draw on a screenshot to show what is wrong | Markup on a render (W4) |

### 4.2 SketchUp files

Measured on `evals/fixtures/modern-house/modern-house-furnished.skp` (SketchUp 2026, format 26.2.0):

- The file is a zip container behind a 65-byte header. It holds `materials/<name>/material.xml` for each of its 31 materials (name, colour, transparency, texture scale, physically based fields), the texture images of 16 of them, styles, thumbnails, and one binary `model.dat` with geometry, components, tags and scenes.
- Materials and textures can therefore be read without any SketchUp software. Geometry and scene cameras need a reader for `model.dat`.
- The fixture appears to hold a single saved scene ("Scene 1") and settings from the V-Ray renderer (sun, sky, camera). A file with one scene cannot supply a set of views, so the tool also has to propose cameras in the model (S9).

Readers, from web research (none has been run here yet; issue S1 does that):

| Route | Notes |
|---|---|
| **OpenSKP** (`iamahsanmehmood/openskp`), first choice | MIT licence, Python and TypeScript packages, reads 2021+ and older files: geometry, UVs, nested components, tags, materials with textures. Converts `.skp` to `.glb`. Scene camera fields are not documented. |
| **skppy** (`dantedex/skppy`), cross-check | MIT licence, pure Python, runs in Blender 5.3's Python 3.13. Documents scenes, cameras and sun data. Self-described beta. |
| **Trimble's SketchUp C SDK**, fallback | The official reader. Needs a developer registration; licence terms and the Apple Silicon build of the current version are unconfirmed. |
| Importers compiled against the SDK | No trustworthy build for Blender 5.3 on Apple Silicon found. Not pursued. |

If no reader handles a file, the user can still upload screenshots together with the `.skp`: views from the images, materials from the file (S8).

### 4.3 What makes an image read as a photograph

Guidance from the image model's maker, render-engine makers and architectural photographers. None of it is measured, so each point is tested on the benchmark before it is adopted.

- Describe the capture: camera and lens (24 mm shift lens or 35 mm, f/8, verticals straight), film or sensor, exposure, white balance, one dominant light source. End on "architectural photograph".
- Leave out quality words ("8K", "hyper-detailed", engine names). They push towards the computer-made look.
- Wear: water streaks under sills, dirt at wall bases, uneven paving, an irregular lawn, leaves; slightly rounded edges; contact shadows.
- Reflections that show sky, trees and neighbours; slight haze; cooler, lower-contrast distance.
- Raking side light for textured facades, overcast for materials, blue hour for warm interiors. Interiors hold detail in the windows and keep one colour temperature.
- Each reference image gets one stated job. Real photographs are likely better look references than renders.
- At most two generative passes; a third drifts the geometry. Grain, vignette and tone are added afterwards by ordinary image processing, which cannot move anything.
- Few, specific signs of life; never invented signage.
- Judging: a forced choice between our image and a real photograph (real photographs win about half the time), a rubric per dimension, more than one judge model, calibrated against the owner's verdicts.

## 5. Milestones and issues

Issue numbers are those in `ljakupi/renderism`. The issue is the specification; the tables here are an index.

**Definition of "mastered"** (closes milestones 1 to 3): on the benchmark set (two exterior views supplied by the owner and kept out of git, Modern House exterior × 2 and interior × 2) the owner signs off every image at 4K as indistinguishable from a photograph, with no geometry change that the app did not report and no mismatch between views.

### Milestone 0 — Groundwork

| ID | Issue | Result |
|---|---|---|
| G1 | #1 Test fixtures in the repo | A drawn sample building and the SketchUp file under `evals/fixtures`, one command to make a project from them; the owner's own views stay in `evals/local`, out of git |
| G2 | #2 `CLAUDE.md` and working rules | A new session can run, test and follow the rules without being told |
| G3 | #3 Issue and pull request templates, labels, milestones | Every issue has the same sections |
| G4 | #4 Checks on every pull request | Dropped: no checks on GitHub for now; tests run locally |
| G5 | #5 Benchmark runner | One command renders the benchmark views and writes a contact sheet and scores |
| G6 | #6 Real-photograph reference set | 20 to 30 licensed architectural photographs for judging and look presets |
| G7 | #7 Verify agent cost accounting on live turns | Recorded cost matches the SDK's figures |
| G8 | #8 Plan and status documents, version 2 | This document |
| G9 | #54 Agentic development setup in `.claude` | Coding standards, `/implement-issue`, reviewers, and the interface design skills |

### Milestone 1 — Photographic realism

| ID | Issue | Result |
|---|---|---|
| Q1 | #9 Realism judge | A photo-or-render score and a list of tells per image |
| Q2 | #10 Baseline | Today's scores and tells, recorded |
| Q3 | #11 Photographer's brief | The look becomes a structured description of a capture |
| Q4 | #12 Wear and imperfection | Materials age; nothing is flawless |
| Q5 | #13 Reference handling and look presets | One job per reference; a photographic look without any reference |
| Q6 | #14 Final-quality pass for the 4K delivery | The best route from approved render to 4K, chosen by test |
| Q7 | #15 Photographic finish | Grain, vignette and tone added without touching geometry |
| Q8 | #16 Interiors as a path of their own | Interior views reach the same standard, with or without any exterior in the project |
| Q9 | #17 Realism critic in the agent loop | An independent reviewer names what still looks computer-made |
| Q10 | #18 Entourage policy | People, cars and props by setting, the same in every view |
| Q11 | #19 Other image models | A measured comparison behind a provider interface |
| Q12 | #20 Sign-off page | The owner approves or rejects each benchmark image in the app |

### Milestone 2 — Correct and consistent from images

| ID | Issue | Result |
|---|---|---|
| C1 | #21 Clean first run on the owner's views | The consistency rules are verified from scratch |
| C2 | #22 Automatic retry when the camera moved | A reframed render is retried before the agent sees it |
| C3 | #23 Fixed surroundings | What lies beyond the plot is decided once |
| C4 | #24 Cross-view colour check | Colour differences of a shared element are measured, not eyeballed |
| C5 | #25 Transparent glass warning | The user is told before the first render |
| C6 | #26 Twelve-view project | The flow holds on a realistic number of views |
| C7 | #27 Lower the agent's cost | Same result for half the agent cost |
| C8 | #28 Corrections restart from the source | A render never degrades through a chain of corrections |

### Milestone 3 — SketchUp files

| ID | Issue | Result |
|---|---|---|
| S1 | #29 Choose the reader for geometry and scenes | A tested decision with a fallback |
| S2 | #30 Materials from the file | Names, colours, textures and scale extracted on upload |
| S3 | #31 Model audit and "what's in your file" | The user sees what the file contains and what it lacks |
| S4 | #32 Geometry and scenes into a Blender scene | The model with its saved cameras, ready to draw |
| S5 | #33 Base images and passes from scenes | A source view, material mask, depth and outlines per view |
| S6 | #34 Material-true rendering | Renders follow the file's materials |
| S7 | #35 Mask-based checks | Consistency and outlines measured per material |
| S8 | #36 Screenshots plus file | Views from images, materials from the file |
| S9 | #37 Views beyond the saved scenes | The agent proposes cameras in the model; the user picks |
| S10 | #38 End to end on Modern House | Four views through the whole flow, signed off |

### Milestone 4 — Workflow for stills

| ID | Issue | Result |
|---|---|---|
| W1 | #39 Shot list | Named, ordered views; exterior and interior as two independent groups |
| W2 | #40 Look lock on samples | The look is approved on a few views before the batch, per group, in any order |
| W3 | #41 Per-view review state | Approved or needs changes, per view |
| W4 | #42 Refine with markup | Draw a box on a render and say what is wrong |
| W5 | #43 Parallel renders | The batch runs three at a time |
| W6 | #44 Download all | One zip; all 4K versions with the price shown first |
| W7 | #45 Browser test of the flow | The whole flow tested locally at no cost |
| W8 | #46 Real image prices | Billed figures replace estimates |
| W9 | #47 Focus the start screen | No dead ends for parked features |
| W10 | #55 Keep the app fast with many renders | A performance budget on a heavy project, with a local check |
| W11 | #56 App shell | Phases across the top, the tool rail and the views panel on the left, the assistant alone on the right; the render brief and the activity list leave the page |
| W12 | #57 Model | Views as a contact sheet, drop anywhere, each file reports on its own tile; the model file as a card |
| W13 | #58 Look | Reference photos, the look in one line, renders to judge it on; the brief behind "Read the brief" |
| W14 | #59 Render, all views | One tile per view with its state and its progress in place |
| W15 | #60 Render, one view | The image on the canvas, compare with the original, versions strip; the assistant knows which view and version |
| W16 | #61 Deliver | Each view's chosen render, what size exists, and the 4K price before the click |

### Parked

One tracking issue each, labelled `parked`: #48 video clips, #49 interactive tour website, #50 IFC and other 3D formats, #51 floor plan to 3D, #52 DXF and DWG, #53 designing from scratch. No work until the stills are signed off.

## 6. Order of work

1. Groundwork: G5, G6, G7 (G1, G2, G3, G8, G9 are done; G4 is dropped), and W7, the browser test of the flow, moved forward: all code is written test-first, and interface criteria can only be tested first once that harness exists.
2. Measure, then the look: Q1, Q2, then Q3, Q4, Q5. In parallel: S1, S2.
3. Q6, Q7; S3, S4, S5.
4. S6 to S10; Q8 to Q10; C1 to C5, C8.
5. The redesign first, in this order: W11 (the shell), W12, W13, W14, W15, W16; the pictures agreed with the owner are in `docs/design/redesign/index.html`. Then W1 to W10, which add their controls to those pages; C6, C7; Q11; then the sign-off, Q12.

Milestones 1 and 3 do not depend on each other; S10 uses the interior rules from Q8. Q8 itself needs only interior views of any design, not the SketchUp work.

## 7. Risks

| Risk | Answer |
|---|---|
| The image model cannot reach "indistinguishable from a photograph" on some views | Measured from the start (Q1, Q2); other models compared (Q11); the finishing pass and the photographic finish are separate levers (Q6, Q7) |
| More realism costs correctness: weathering and atmosphere invite invented detail | Every realism issue also has to hold the structure score |
| The automatic judge disagrees with the owner | It is calibrated against the owner's ranking and only filters; the owner signs off |
| No open-source reader handles a given SketchUp file | Materials are read from the container regardless; screenshots plus file as the fallback; the official SDK as a last resort |
| Third-party parsers are small projects | Pinned versions, code read before install, our own tests on the fixture |
| Agent cost exceeds image cost | C7; cost is recorded per turn and capped |

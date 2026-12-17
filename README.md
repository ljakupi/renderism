# Renderism

**Photographs of buildings that do not exist yet, true to the architect's model.**

Renderism is a local, agent-first tool for architects. It reads a building design and produces still images that look like architectural photographs. It keeps the design exact: the same geometry, camera, materials and light in every view. An AI agent does the work through the app's own tools. The architect confirms each step and keeps every decision.

> **Status:** the image route works today. The model route described below is being built. It reads SketchUp and Archicad files into a 3D scene, renders it physically, and turns that render into a photograph.

## Two routes

| | Model route (professional) | Image route |
|---|---|---|
| **Input** | A SketchUp `.skp` or an Archicad `.fbx` export | Screenshots or exports of a finished design |
| **Geometry and camera** | Rebuilt from the file; each view confirmed by the architect against the original export | Taken from the picture |
| **Promise** | Exact window counts, positions, scale and camera; the same material and the same light in every view | A photographic image based on the picture, with no guarantee on details or consistency across views |

## How the model route works

```mermaid
flowchart LR
  A[SketchUp .skp<br/>Archicad .fbx] --> B[Readers]
  B --> C[Versioned 3D scene]
  C --> D[View confirmed<br/>by the architect]
  D --> E[Physical render<br/>+ passes]
  E --> F[AI photographic pass]
  F --> G[Geometry lock<br/>check and repair]
  G --> H[Approval]
  H --> I[4K on request]
```

1. **Read.** Each file is read into one renderer-neutral scene, in metres with Z up: meshes, both sides of every face, materials with real texture scale, saved views, layers and the sun. What the file could not tell is recorded, never invented.
2. **Confirm the view.** A camera comes from a saved view, or is placed by hand in a 3D viewer. The architect checks it against an inspection image. The check uses the original export, landmarks and a measured distance. Missing geometry holds the view until a corrected export is supplied.
3. **Render physically.** Mitsuba 3 renders the confirmed view with the file's materials, a real sun and sky or interior lights. Each image comes with pixel-exact passes: depth, normals, occurrence and material IDs, coverage and outlines.
4. **Make it a photograph.** The image model turns the physical render into a photograph: surfaces, sky, plants and entourage. Entourage (trees, cars, people) is first placed in the 3D scene and confirmed, so it stands in the same place in every view.
5. **Lock the geometry.** Every AI image is checked against the passes: camera, outlines, openings, thin elements and silhouette. A lost element is repaired locally or the image is blocked. The same material is compared across views by its material ID.
6. **Deliver.** Work happens at a working size of 1400 px on the long edge. The 4K image is made only when the architect asks for it, and is checked again against native 4K passes.

Shared definitions (scene format, coordinates, keys, passes, findings): [docs/architecture/model-route.md](docs/architecture/model-route.md).

## Principles

- **Accuracy before beauty.** Geometry comes from the model file, never from the image model.
- **Consistent across views.** One scene, one sun, one material table for every camera.
- **Agent-first, architect in control.** Every tool of the agent has a control in the app. Confirmation and approval are the architect's clicks.
- **Small while working, large on request.** No 4K image without an explicit request.
- **Costs are visible.** Every paid call is estimated, checked against the project budget and recorded. Physical rendering is local and free.
- **Exterior and interior are independent.** A project can be either or both, each with its own look and approvals.

## Technology

| Area | Choice |
|---|---|
| App | Next.js, TypeScript on Node 24, SQLite (Drizzle), server-sent events |
| Agent | Claude Agent SDK with `claude-opus-5-5`, through the app's own tools, with budget and audit hooks |
| SketchUp reader | OpenSKP in an isolated Node process; skppy for sun and site settings |
| FBX reader | ufbx in an isolated Rust worker |
| Physical renderer | Mitsuba 3 in a persistent headless Python worker; Metal on Apple silicon, CPU fallback |
| Denoiser | Intel Open Image Denoise |
| Image model | Nano Banana 3 (Gemini), for the photographic pass |
| 3D viewer | three.js, for placing cameras and entourage in the browser |

Everything runs headless on one machine. No desktop 3D software is needed. Model files and site locations stay on the machine.

## Getting started

Requirements: Node 24+, an Anthropic API key and a Gemini API key (paid tier). Until the model route replaces it, Blender 5.x is still used to import SketchUp files.

```sh
corepack pnpm install
cp .env.example .env.local   # then add your keys
corepack pnpm dev            # http://localhost:3100
```

The app listens on localhost only and has no login. Projects (database, uploads, scenes, renders) live in `data/`, which is not in git.

To try it without a design of your own, seed a project from a fixture:

```sh
node evals/seed.ts modern-house
```

## Development

| Task | Command |
|---|---|
| Type check | `corepack pnpm typecheck` |
| Unit tests | `corepack pnpm test` |
| Browser test of the whole flow (free, stubbed) | `corepack pnpm --filter @renderism/web test:e2e` |
| One package | `corepack pnpm --filter @renderism/render test` |

Tests run locally; nothing is checked on GitHub. Work is done issue by issue and test-first. One agent writes failing tests from the acceptance criteria, and a different agent implements against them. [CLAUDE.md](CLAUDE.md) has the working rules.

## Project layout

| Path | Holds |
|---|---|
| `apps/web` | The web app: pages, API routes, events, browser tests |
| `packages/core` | Database, projects, views, inputs, artifacts, job queue, costs |
| `packages/render` | Image handling, the image-model client, request text, checks, delivery |
| `packages/agent` | The agent's instructions, tools, hooks and turn runner |
| `packages/skp` | SketchUp file reading: container, materials, geometry, audit |
| `packages/blender` | Headless Blender worker, being replaced by the model route |
| `evals` | Fixtures, seeding, the benchmark runner |
| `docs` | Plan, status, architecture, decisions |

The model route adds `packages/scene` (the 3D scene format), `packages/fbx` and `packages/physical` (clients of the FBX and Mitsuba workers), `packages/verification` (every check), `packages/ai` (model clients) and `packages/images` (image files and pixels); `workers/` for the Python and Rust processes, with a root Cargo workspace; and `contracts/`, JSON Schema generated from the scene format. The full layout is in [docs/architecture/model-route.md](docs/architecture/model-route.md).

## Documentation

- [docs/architecture/model-route.md](docs/architecture/model-route.md): layout and shared definitions of the model route
- [docs/decisions/](docs/decisions/): why the main choices were made
- [docs/PLAN.md](docs/PLAN.md): direction and plan
- [docs/STATUS.md](docs/STATUS.md): what exists, what was measured, known limits
- [CLAUDE.md](CLAUDE.md): rules for agents working in this repository

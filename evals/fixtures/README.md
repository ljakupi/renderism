# Test fixtures

Fixed inputs that every free check and issue refers to. Do not edit or replace these files: results are only comparable while the inputs stay the same. Add a new fixture folder instead.

| Fixture | Files | What it is | Where it came from |
|---|---|---|---|
| `sample-building` | `views/street-side.jpg`, `views/from-above.jpg` (1480 × 740) | Two flat-shaded views of one generic two-storey building with a single-storey wing: eye level from the street, and from above. Both show the same boundary wall, neighbouring wall and trees, so they exercise what two views share | Drawn by a script for this repository. Not a real design |
| `sample-building` | `references/board-warm.jpg`, `references/board-cool.jpg` | Two drawn colour boards that stand in for style photographs | Drawn for this repository |
| `modern-house` | `modern-house-furnished.skp` (4.9 MB) | A furnished modern house, SketchUp 2026 format (26.2.0), 31 materials of which 16 have a texture image | Supplied by the project owner; original author unknown |

The sample building is for checks that cost nothing: seeding a project, the interface, tests with the image model stubbed. It says nothing about how photographic a render is. Anything that judges quality runs on real views.

## The owner's own views

Real designs are not kept in git. Put them in `evals/local/<name>/` (ignored by git) with the same layout as a fixture: a `fixture.json` that names the files and their kinds, and the files beside it. `node evals/seed.ts <name>` finds them there. Issues call these "the owner's views".

To put them in the benchmark, list them in `evals/local/benchmark.json` in the format of `evals/benchmark.json`, with their briefs in `evals/local/briefs/`. `node evals/run.ts` reads both lists, and a run that includes any of them writes to `evals/local/results/`, never to `evals/results/`. Give a local fixture a name of its own: a name that also exists here is refused, and `evals/benchmark.json` may not name a local fixture.

## Creating a project from a fixture

```bash
node evals/seed.ts sample-building
```

```bash
node evals/seed.ts modern-house
```

Each prints a project id and its address in the app. Seeding costs nothing: it only copies the files into `data/` and creates the project row.

To keep a trial run out of your real project list, point the app's data folder elsewhere for that command: `RENDERISM_DATA_DIR=/some/empty/folder node evals/seed.ts sample-building`.

The SketchUp file is here for testing Renderism only and must not be published or redistributed.

# Test fixtures

Fixed inputs that every check, benchmark run and issue refers to. Do not edit or replace these files: results are only comparable while the inputs stay the same. Add a new fixture folder instead.

The repository is private. These files are here for testing Renderify only and must not be published or redistributed.

| Fixture | Files | What it is | Where it came from |
|---|---|---|---|
| `cafe` | `views/car-park.jpg` (1477 × 729), `views/aerial.jpg` (1478 × 732) | Two SketchUp screenshots of a finished two-storey café design: eye level from the car park, and from above | The architect who designed it, for testing |
| `cafe` | `references/style1.webp`, `references/style2.jpg` | Two images of other buildings whose look the architect likes | Supplied with the views; original source unknown |
| `modern-house` | `modern-house-furnished.skp` (4.9 MB) | A furnished modern house, SketchUp 2026 format (26.2.0), 31 materials of which 16 have a texture image | Supplied by the project owner; original author unknown |

What is known about the café views, from earlier runs:
- Both views show the same neighbouring warehouse wall, the same row of cypress trees and the same white car, so they test cross-view consistency.
- The café's ground-floor glazing is fully transparent in the screenshots, which the image model tends to misplace.
- The background beyond the plot is blank white.

## Creating a project from a fixture

```bash
node evals/seed.ts cafe
```

```bash
node evals/seed.ts modern-house
```

Each prints a project id and its address in the app. Seeding costs nothing: it only copies the files into `data/` and creates the project row. Each fixture folder has a `fixture.json` that names its files and their kinds.

To keep a trial run out of your real project list, point the app's data folder elsewhere for that command: `RENDERIFY_DATA_DIR=/some/empty/folder node evals/seed.ts cafe`.

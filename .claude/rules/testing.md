---
paths:
  - "**/test/**"
  - "**/*.test.ts"
  - "evals/**"
---

# Tests

## Tests come first, from a different hand
Every change to code is made test-first (`/implement-issue` runs it this way, and the same holds when working by hand):

1. **RED.** The tests are written from the issue's acceptance criteria before the feature exists, run, and seen to fail because the behaviour is missing, not because of a typo or a broken import. They are committed on their own, with no implementation in that commit.
2. **GREEN.** The implementation is written against those tests by someone who did not write them (a different agent in a new session). **Tests are not changed to make them pass.** A test believed to be wrong is reported and corrected by the test writer, judged against the issue, never against the implementation.
3. All tests and the type check pass, and the test files are identical to what they were at RED. `.claude/skills/implement-issue/scripts/tdd-gate.mjs` checks both steps from git.
4. The change is then reviewed for acceptance, security and code quality by reviewers who did not write it.

What counts as a test file is defined once, in `.claude/hooks/test-paths.mjs`: anything under a `test/` or `e2e/` folder, and `*.test.ts`.

## Writing them
- Runner: `node --test` with `node:assert/strict`. Tests for a new feature go in a new file named for the feature, `test/<feature>.test.ts`, in the package that owns it. Load the code under test with `await import(...)`, so a missing export gives a failing test rather than a file that cannot load.
- A good test would fail for a wrong implementation. Ask what wrong implementation would still pass it; if many would, tighten it. Test behaviour through the package's public surface and observable results, not internals; stub only at the boundary (image model, agent).
- Cover the boundaries, the refused cases and their messages, and that what must not change did not (a regression guard, named as one).
- Every test file points the data folder at a temporary directory **before** importing `@renderism/core`: `process.env.RENDERISM_DATA_DIR = mkdtempSync(...)`, then `await import(...)`. A test must never touch the real `data/`.
- **No paid call in any test.** The image model and the agent are stubbed. A test that needs a key is a script under `scripts/` or `evals/`, prints its cost first, and is not part of `corepack pnpm test`.
- Images for tests are generated in the test (`sharp` from an SVG, as in `packages/render/test/render.test.ts`) or are small committed fixtures under `test/fixtures/`. Known-good and known-bad real examples live in `evals/calibration/`; copy what a test needs, do not read from there at test time.
- Test the acceptance criterion, not the implementation: a criterion like "a third correction in a chain is refused" becomes one test with that name.
- A threshold or tolerance in the code has a test on each side of it, built from a real example where one exists.
- Tests that start Blender live in `packages/blender/test` only.
- A test that cannot run in some environment skips itself with a reason; it is not deleted.
- Seeds for anything random are fixed, so a failure can be repeated.
